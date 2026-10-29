import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { dashboardLayoutSchema, updateProfileSchema, sessionIdParamsSchema } from "./users.schemas.js";
import * as usersService from "./users.service.js";
import { ok } from "@/shared/validation/response.js";
import { authenticate } from "@/shared/middleware/authenticate.js";

export const usersRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/me", async (request) => {
    const profile = await usersService.getProfile(request.userId!);
    return ok(profile);
  });

  app.get("/me/workspace", async (request) => {
    const workspace = await usersService.getWorkspace(request.userId!);
    return ok(workspace);
  });

  app.get("/me/dashboard-layout", async (request) => {
    return ok(await usersService.getDashboardLayout(request.userId!));
  });

  app.put("/me/dashboard-layout", { schema: { body: dashboardLayoutSchema } }, async (request) => {
    return ok(await usersService.setDashboardLayout(request.userId!, request.body));
  });

  app.patch("/me", { schema: { body: updateProfileSchema } }, async (request) => {
    const profile = await usersService.updateProfile(request.userId!, request.body);
    return ok(profile);
  });

  app.get("/me/sessions", async (request) => {
    const sessions = await usersService.listSessions(request.userId!);
    return ok(sessions);
  });

  app.delete("/me/sessions/:id", { schema: { params: sessionIdParamsSchema } }, async (request, reply) => {
    await usersService.revokeSession(request.userId!, request.params.id);
    return reply.status(204).send();
  });

  app.get("/me/external-accounts", async (request) => {
    const accounts = await usersService.listExternalAccounts(request.userId!);
    return ok(accounts);
  });
};
