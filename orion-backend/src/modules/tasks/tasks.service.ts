import { prisma } from "@/shared/database/prisma.js";
import type { Prisma } from "@prisma/client";
import { NotFoundError, ConfirmationRequiredError, ConflictError, ValidationError } from "@/shared/errors/app-error.js";
import { eventBus } from "@/shared/events/event-bus.js";
import { startOfDayInTimezone, startOfNextDayInTimezone } from "@/shared/datetime/timezone.js";
import type { CreateTaskInput, UpdateTaskInput, ListTasksQuery } from "./tasks.schemas.js";

async function getOwnedTaskOrThrow(
  database: Pick<Prisma.TransactionClient, "task">,
  userId: string,
  taskId: string,
) {
  const task = await database.task.findUnique({ where: { id: taskId } });
  if (!task || task.userId !== userId) {
    throw new NotFoundError("Task");
  }
  return task;
}

async function assertProjectBelongsToUser(
  database: Pick<Prisma.TransactionClient, "project">,
  userId: string,
  projectId: string | null | undefined,
) {
  if (!projectId) return;
  const project = await database.project.findUnique({ where: { id: projectId } });
  if (!project || project.userId !== userId) {
    throw new NotFoundError("Project");
  }
}

export async function listTasks(userId: string, query: ListTasksQuery) {
  return prisma.task.findMany({
    where: {
      userId,
      status: query.status,
      projectId: query.projectId,
      dueAt: {
        lte: query.dueBefore,
        gte: query.dueAfter,
      },
    },
    orderBy: [{ dueAt: "asc" }, { priority: "desc" }],
  });
}

async function resolveUserTimezone(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!user) throw new NotFoundError("User");
  return user.timezone;
}

/**
 * GET /api/tasks/today: usa el timezone del propio usuario, nunca el del
 * servidor (ARCHITECTURE.md §18). "Hoy" es distinto para cada usuario.
 */
export async function listTodayTasks(userId: string) {
  const timezone = await resolveUserTimezone(userId);
  const now = new Date();
  const start = startOfDayInTimezone(now, timezone);
  const end = startOfNextDayInTimezone(now, timezone);

  return prisma.task.findMany({
    where: {
      userId,
      status: { in: ["TODO", "IN_PROGRESS"] },
      dueAt: { gte: start, lt: end },
    },
    orderBy: [{ dueAt: "asc" }, { priority: "desc" }],
  });
}

export async function listOverdueTasks(userId: string) {
  const timezone = await resolveUserTimezone(userId);
  const now = new Date();
  const start = startOfDayInTimezone(now, timezone);

  return prisma.task.findMany({
    where: {
      userId,
      status: { in: ["TODO", "IN_PROGRESS"] },
      dueAt: { lt: start },
    },
    orderBy: [{ dueAt: "asc" }, { priority: "desc" }],
  });
}

export async function getTask(userId: string, taskId: string) {
  return getOwnedTaskOrThrow(prisma, userId, taskId);
}

export async function createTaskInTransaction(
  tx: Pick<Prisma.TransactionClient, "project" | "task">,
  userId: string,
  input: CreateTaskInput,
) {
  if (input.endAt && (!input.dueAt || input.endAt <= input.dueAt)) {
    throw new ValidationError("La hora de finalización debe ser posterior a la de inicio.");
  }
  await assertProjectBelongsToUser(tx, userId, input.projectId);
  if (input.id) {
    const existing = await tx.task.findUnique({ where: { id: input.id } });
    if (existing) {
      if (existing.userId !== userId) throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador de tarea ya está en uso.");
      return existing;
    }
  }
  return tx.task.create({ data: { userId, ...input } });
}

export async function createTask(userId: string, input: CreateTaskInput) {
  const task = await createTaskInTransaction(prisma, userId, input);
  eventBus.emit("task.created", userId, { taskId: task.id, title: task.title });
  return task;
}

export async function updateTaskInTransaction(
  tx: Pick<Prisma.TransactionClient, "project" | "task">,
  userId: string,
  taskId: string,
  input: UpdateTaskInput,
) {
  const existing = await getOwnedTaskOrThrow(tx, userId, taskId);
  const dueAt = input.dueAt === undefined ? existing.dueAt : input.dueAt;
  const endAt = input.endAt === undefined ? existing.endAt : input.endAt;
  if (endAt && (!dueAt || endAt <= dueAt)) {
    throw new ValidationError("La hora de finalización debe ser posterior a la de inicio.");
  }
  if (input.projectId !== undefined) await assertProjectBelongsToUser(tx, userId, input.projectId);
  return tx.task.update({ where: { id: taskId }, data: input });
}

export async function updateTask(userId: string, taskId: string, input: UpdateTaskInput) {
  const task = await updateTaskInTransaction(prisma, userId, taskId, input);
  eventBus.emit("task.updated", userId, { taskId: task.id });
  return task;
}

export async function completeTaskInTransaction(
  tx: Pick<Prisma.TransactionClient, "task">,
  userId: string,
  taskId: string,
  completedAt = new Date(),
) {
  await getOwnedTaskOrThrow(tx, userId, taskId);
  return tx.task.update({
    where: { id: taskId },
    data: { status: "COMPLETED", completedAt },
  });
}

export async function completeTask(userId: string, taskId: string) {
  const task = await completeTaskInTransaction(prisma, userId, taskId);
  eventBus.emit("task.completed", userId, { taskId: task.id, title: task.title });
  return task;
}

export async function deleteTaskInTransaction(
  tx: Pick<Prisma.TransactionClient, "task">,
  userId: string,
  taskId: string,
) {
  await getOwnedTaskOrThrow(tx, userId, taskId);
  return tx.task.delete({ where: { id: taskId } });
}

export async function deleteTask(userId: string, taskId: string) {
  await deleteTaskInTransaction(prisma, userId, taskId);
  eventBus.emit("task.deleted", userId, { taskId });
}

/**
 * ASSISTANT.md §33 Confirmaciones: borrado masivo es una acción destructiva
 * que requiere confirm=true explícito. Usado tanto por la API REST como,
 * en Fase 5, por el tool `delete_task` cuando el asistente detecta un
 * borrado en bulk.
 */
export async function bulkDeleteTasks(userId: string, ids: string[], confirm: boolean) {
  const tasks = await prisma.task.findMany({ where: { id: { in: ids }, userId } });

  if (!confirm) {
    throw new ConfirmationRequiredError(
      `This will delete ${tasks.length} task(s). Pass confirm=true to proceed.`,
      { affectedTasks: tasks.length, taskIds: tasks.map((t: { id: string }) => t.id) },
    );
  }

  await prisma.task.deleteMany({ where: { id: { in: tasks.map((t: { id: string }) => t.id) } } });
  for (const task of tasks) {
    eventBus.emit("task.deleted", userId, { taskId: task.id });
  }
  return { deletedCount: tasks.length };
}
