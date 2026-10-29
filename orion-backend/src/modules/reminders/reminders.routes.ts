import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  createReminderSchema,
  updateReminderSchema,
  listRemindersQuerySchema,
  reminderIdParamsSchema,
} from "./reminders.schemas.js";
import * as remindersService from "./reminders.service.js";
import { ok } from "@/shared/validation/response.js";
import { authenticate } from "@/shared/middleware/authenticate.js";

export const remindersRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", { schema: { querystring: listRemindersQuerySchema } }, async (request) => {
    const reminders = await remindersService.listReminders(request.userId!, request.query.status);
    return ok(reminders);
  });

  app.post("/", { schema: { body: createReminderSchema } }, async (request, reply) => {
    const reminder = await remindersService.createReminder(request.userId!, request.body);
    return reply.status(201).send(ok(reminder));
  });

  app.get("/:id", { schema: { params: reminderIdParamsSchema } }, async (request) => {
    const reminder = await remindersService.getReminder(request.userId!, request.params.id);
    return ok(reminder);
  });

  app.patch(
    "/:id",
    { schema: { params: reminderIdParamsSchema, body: updateReminderSchema } },
    async (request) => {
      const reminder = await remindersService.updateReminder(request.userId!, request.params.id, request.body);
      return ok(reminder);
    },
  );

  app.post("/:id/cancel", { schema: { params: reminderIdParamsSchema } }, async (request) => {
    const reminder = await remindersService.cancelReminder(request.userId!, request.params.id);
    return ok(reminder);
  });

  app.delete("/:id", { schema: { params: reminderIdParamsSchema } }, async (request, reply) => {
    await remindersService.deleteReminder(request.userId!, request.params.id);
    return reply.status(204).send();
  });
};
