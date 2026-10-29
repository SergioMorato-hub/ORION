import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  createProjectSchema,
  updateProjectSchema,
  listProjectsQuerySchema,
  projectIdParamsSchema,
  deleteProjectQuerySchema,
} from "./projects.schemas.js";
import * as projectsService from "./projects.service.js";
import { ok } from "@/shared/validation/response.js";
import { authenticate } from "@/shared/middleware/authenticate.js";

export const projectsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", { schema: { querystring: listProjectsQuerySchema } }, async (request) => {
    const projects = await projectsService.listProjects(request.userId!, request.query);
    return ok(projects);
  });

  app.post("/", { schema: { body: createProjectSchema } }, async (request, reply) => {
    const project = await projectsService.createProject(request.userId!, request.body);
    return reply.status(201).send(ok(project));
  });

  app.get("/:id", { schema: { params: projectIdParamsSchema } }, async (request) => {
    const project = await projectsService.getProject(request.userId!, request.params.id);
    return ok(project);
  });

  app.patch(
    "/:id",
    { schema: { params: projectIdParamsSchema, body: updateProjectSchema } },
    async (request) => {
      const project = await projectsService.updateProject(request.userId!, request.params.id, request.body);
      return ok(project);
    },
  );

  app.delete(
    "/:id",
    { schema: { params: projectIdParamsSchema, querystring: deleteProjectQuerySchema } },
    async (request, reply) => {
      await projectsService.deleteProject(request.userId!, request.params.id, request.query.confirm);
      return reply.status(204).send();
    },
  );
};
