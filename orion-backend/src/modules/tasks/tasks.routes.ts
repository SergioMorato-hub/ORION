import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  createTaskSchema,
  updateTaskSchema,
  listTasksQuerySchema,
  taskIdParamsSchema,
  bulkDeleteTasksSchema,
  createRecurringTaskSchema,
} from "./tasks.schemas.js";
import * as tasksService from "./tasks.service.js";
import { createRecurringTaskInTransaction } from "./recurring-tasks.service.js";
import { prisma } from "@/shared/database/prisma.js";
import { NotFoundError } from "@/shared/errors/app-error.js";
import { eventBus } from "@/shared/events/event-bus.js";
import { ok } from "@/shared/validation/response.js";
import { authenticate } from "@/shared/middleware/authenticate.js";

export const tasksRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", { schema: { querystring: listTasksQuerySchema } }, async (request) => {
    const tasks = await tasksService.listTasks(request.userId!, request.query);
    return ok(tasks);
  });

  // Rutas estáticas antes de "/:id" para que Fastify no las confunda con un id.
  app.get("/today", async (request) => {
    const tasks = await tasksService.listTodayTasks(request.userId!);
    return ok(tasks);
  });

  app.get("/overdue", async (request) => {
    const tasks = await tasksService.listOverdueTasks(request.userId!);
    return ok(tasks);
  });

  app.post("/bulk-delete", { schema: { body: bulkDeleteTasksSchema } }, async (request) => {
    const result = await tasksService.bulkDeleteTasks(request.userId!, request.body.ids, request.body.confirm);
    return ok(result);
  });

  app.post("/recurring", { schema: { body: createRecurringTaskSchema } }, async (request, reply) => {
    const user = await prisma.user.findUnique({
      where: { id: request.userId! },
      select: { timezone: true },
    });
    if (!user) throw new NotFoundError("User");
    const result = await prisma.$transaction((tx) =>
      createRecurringTaskInTransaction(tx, request.userId!, {
        ...request.body,
        timezone: user.timezone,
      }),
    );
    for (const task of result.tasks) {
      eventBus.emit("task.created", request.userId!, { taskId: task.id, title: task.title });
    }
    return reply.status(201).send(ok(result));
  });

  app.post("/", { schema: { body: createTaskSchema } }, async (request, reply) => {
    const task = await tasksService.createTask(request.userId!, request.body);
    return reply.status(201).send(ok(task));
  });

  app.get("/:id", { schema: { params: taskIdParamsSchema } }, async (request) => {
    const task = await tasksService.getTask(request.userId!, request.params.id);
    return ok(task);
  });

  app.patch("/:id", { schema: { params: taskIdParamsSchema, body: updateTaskSchema } }, async (request) => {
    const task = await tasksService.updateTask(request.userId!, request.params.id, request.body);
    return ok(task);
  });

  app.post("/:id/complete", { schema: { params: taskIdParamsSchema } }, async (request) => {
    const task = await tasksService.completeTask(request.userId!, request.params.id);
    return ok(task);
  });

  app.delete("/:id", { schema: { params: taskIdParamsSchema } }, async (request, reply) => {
    await tasksService.deleteTask(request.userId!, request.params.id);
    return reply.status(204).send();
  });
};
