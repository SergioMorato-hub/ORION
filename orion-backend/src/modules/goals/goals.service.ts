import { prisma } from "@/shared/database/prisma.js";
import { ConflictError, NotFoundError } from "@/shared/errors/app-error.js";
import { eventBus } from "@/shared/events/event-bus.js";
import type { CreateGoalInput, UpdateGoalInput, LinkGoalInput } from "./goals.schemas.js";

async function getOwnedGoalOrThrow(userId: string, goalId: string) {
  const goal = await prisma.goal.findUnique({ where: { id: goalId } });
  if (!goal || goal.userId !== userId) {
    throw new NotFoundError("Goal");
  }
  return goal;
}

export async function listGoals(userId: string, status?: "active" | "completed" | "abandoned") {
  return prisma.goal.findMany({ where: { userId, status }, orderBy: { createdAt: "desc" } });
}

export async function getGoal(userId: string, goalId: string) {
  const goal = await getOwnedGoalOrThrow(userId, goalId);
  const links = await prisma.goalLink.findMany({
    where: { goalId },
    include: { task: true, habit: true },
  });
  return { ...goal, links };
}

export async function createGoal(userId: string, input: CreateGoalInput) {
  if (input.id) {
    const existing = await prisma.goal.findUnique({ where: { id: input.id } });
    if (existing) {
      if (existing.userId !== userId) throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador de objetivo ya está en uso.");
      return existing;
    }
  }
  const { habitId, ...goalInput } = input;
  return prisma.$transaction(async (tx) => {
    if (habitId) {
      const habit = await tx.habit.findUnique({ where: { id: habitId } });
      if (!habit || habit.userId !== userId) throw new NotFoundError("Habit");
    }
    const goal = await tx.goal.create({ data: { userId, ...goalInput } });
    if (habitId) await tx.goalLink.create({ data: { goalId: goal.id, habitId } });
    return goal;
  });
}

export async function updateGoal(userId: string, goalId: string, input: UpdateGoalInput) {
  const { habitId, ...goalInput } = input;
  const goal = await prisma.$transaction(async (tx) => {
    const existing = await tx.goal.findUnique({ where: { id: goalId } });
    if (!existing || existing.userId !== userId) throw new NotFoundError("Goal");
    if (habitId !== undefined) {
      if (habitId) {
        const habit = await tx.habit.findUnique({ where: { id: habitId } });
        if (!habit || habit.userId !== userId) throw new NotFoundError("Habit");
      }
      await tx.goalLink.deleteMany({ where: { goalId, habitId: { not: null } } });
      if (habitId) await tx.goalLink.create({ data: { goalId, habitId } });
    }
    return tx.goal.update({ where: { id: goalId }, data: goalInput });
  });
  eventBus.emit("goal.updated", userId, { goalId: goal.id });
  return goal;
}

export async function deleteGoal(userId: string, goalId: string) {
  await getOwnedGoalOrThrow(userId, goalId);
  await prisma.goal.delete({ where: { id: goalId } });
}

/**
 * Relaciona un Goal con una Task o un Habit concretos (DATABASE.md
 * GoalLink). Valida que el recurso enlazado también pertenezca al usuario,
 * para no poder enlazar recursos ajenos.
 */
export async function linkGoal(userId: string, goalId: string, input: LinkGoalInput) {
  await getOwnedGoalOrThrow(userId, goalId);

  if (input.taskId) {
    const task = await prisma.task.findUnique({ where: { id: input.taskId } });
    if (!task || task.userId !== userId) throw new NotFoundError("Task");
  }
  if (input.habitId) {
    const habit = await prisma.habit.findUnique({ where: { id: input.habitId } });
    if (!habit || habit.userId !== userId) throw new NotFoundError("Habit");
  }

  const existing = await prisma.goalLink.findFirst({
    where: { goalId, taskId: input.taskId ?? null, habitId: input.habitId ?? null },
  });
  if (existing) return existing;
  return prisma.goalLink.create({ data: { goalId, taskId: input.taskId, habitId: input.habitId } });
}

export async function unlinkGoal(userId: string, goalId: string, linkId: string) {
  await getOwnedGoalOrThrow(userId, goalId);
  const link = await prisma.goalLink.findUnique({ where: { id: linkId } });
  if (!link || link.goalId !== goalId) throw new NotFoundError("GoalLink");
  await prisma.goalLink.delete({ where: { id: linkId } });
}
