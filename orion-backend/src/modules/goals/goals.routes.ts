import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod/v4";
import {
  createGoalSchema,
  updateGoalSchema,
  listGoalsQuerySchema,
  goalIdParamsSchema,
  linkGoalSchema,
} from "./goals.schemas.js";
import * as goalsService from "./goals.service.js";
import { ok } from "@/shared/validation/response.js";
import { authenticate } from "@/shared/middleware/authenticate.js";

const linkIdParamsSchema = z.object({ id: z.string().min(1).max(64), linkId: z.string().min(1).max(64) });

export const goalsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", { schema: { querystring: listGoalsQuerySchema } }, async (request) => {
    const goals = await goalsService.listGoals(request.userId!, request.query.status);
    return ok(goals);
  });

  app.post("/", { schema: { body: createGoalSchema } }, async (request, reply) => {
    const goal = await goalsService.createGoal(request.userId!, request.body);
    return reply.status(201).send(ok(goal));
  });

  app.get("/:id", { schema: { params: goalIdParamsSchema } }, async (request) => {
    const goal = await goalsService.getGoal(request.userId!, request.params.id);
    return ok(goal);
  });

  app.patch("/:id", { schema: { params: goalIdParamsSchema, body: updateGoalSchema } }, async (request) => {
    const goal = await goalsService.updateGoal(request.userId!, request.params.id, request.body);
    return ok(goal);
  });

  app.delete("/:id", { schema: { params: goalIdParamsSchema } }, async (request, reply) => {
    await goalsService.deleteGoal(request.userId!, request.params.id);
    return reply.status(204).send();
  });

  app.post("/:id/links", { schema: { params: goalIdParamsSchema, body: linkGoalSchema } }, async (request, reply) => {
    const link = await goalsService.linkGoal(request.userId!, request.params.id, request.body);
    return reply.status(201).send(ok(link));
  });

  app.delete("/:id/links/:linkId", { schema: { params: linkIdParamsSchema } }, async (request, reply) => {
    await goalsService.unlinkGoal(request.userId!, request.params.id, request.params.linkId);
    return reply.status(204).send();
  });
};
