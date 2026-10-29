import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  createHabitSchema,
  updateHabitSchema,
  listHabitsQuerySchema,
  habitIdParamsSchema,
  logHabitSchema,
  listHabitLogsQuerySchema,
} from "./habits.schemas.js";
import * as habitsService from "./habits.service.js";
import { ok } from "@/shared/validation/response.js";
import { authenticate } from "@/shared/middleware/authenticate.js";
import { z } from "zod/v4";

const deleteHabitLogQuerySchema = z.object({ date: z.coerce.date() });

export const habitsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", { schema: { querystring: listHabitsQuerySchema } }, async (request) => {
    const habits = await habitsService.listHabits(request.userId!, request.query.active);
    return ok(habits);
  });

  app.post("/", { schema: { body: createHabitSchema } }, async (request, reply) => {
    const habit = await habitsService.createHabit(request.userId!, request.body);
    return reply.status(201).send(ok(habit));
  });

  app.get("/:id", { schema: { params: habitIdParamsSchema } }, async (request) => {
    const habit = await habitsService.getHabit(request.userId!, request.params.id);
    return ok(habit);
  });

  app.patch("/:id", { schema: { params: habitIdParamsSchema, body: updateHabitSchema } }, async (request) => {
    const habit = await habitsService.updateHabit(request.userId!, request.params.id, request.body);
    return ok(habit);
  });

  app.delete("/:id", { schema: { params: habitIdParamsSchema } }, async (request, reply) => {
    await habitsService.deleteHabit(request.userId!, request.params.id);
    return reply.status(204).send();
  });

  app.post("/:id/log", { schema: { params: habitIdParamsSchema, body: logHabitSchema } }, async (request, reply) => {
    const log = await habitsService.logHabit(request.userId!, request.params.id, request.body);
    return reply.status(201).send(ok(log));
  });

  app.delete(
    "/:id/log",
    { schema: { params: habitIdParamsSchema, querystring: deleteHabitLogQuerySchema } },
    async (request, reply) => {
      await habitsService.deleteHabitLog(request.userId!, request.params.id, request.query.date);
      return reply.status(204).send();
    },
  );

  app.get(
    "/:id/logs",
    { schema: { params: habitIdParamsSchema, querystring: listHabitLogsQuerySchema } },
    async (request) => {
      const logs = await habitsService.listHabitLogs(request.userId!, request.params.id, request.query.from, request.query.to);
      return ok(logs);
    },
  );

  app.get("/:id/streak", { schema: { params: habitIdParamsSchema } }, async (request) => {
    const streak = await habitsService.getHabitStreak(request.userId!, request.params.id);
    return ok({ streak });
  });
};