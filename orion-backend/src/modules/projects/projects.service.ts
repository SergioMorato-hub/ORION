import { prisma } from "@/shared/database/prisma.js";
import { NotFoundError, ForbiddenError, ConfirmationRequiredError, ConflictError } from "@/shared/errors/app-error.js";
import type { CreateProjectInput, UpdateProjectInput, ListProjectsQuery } from "./projects.schemas.js";

/**
 * SECURITY.md: toda query debe ir scoped por userId. Este helper centraliza
 * la comprobación de propiedad para no repetirla en cada método — y para
 * no distinguir "no existe" de "no es tuyo" (evita filtrar existencia de
 * recursos de otros usuarios).
 */
async function getOwnedProjectOrThrow(userId: string, projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project || project.userId !== userId) {
    throw new NotFoundError("Project");
  }
  return project;
}

export async function listProjects(userId: string, query: ListProjectsQuery) {
  return prisma.project.findMany({
    where: { userId, status: query.status },
    orderBy: { createdAt: "desc" },
  });
}

export async function getProject(userId: string, projectId: string) {
  return getOwnedProjectOrThrow(userId, projectId);
}

export async function createProject(userId: string, input: CreateProjectInput) {
  if (input.id) {
    const existing = await prisma.project.findUnique({ where: { id: input.id } });
    if (existing) {
      if (existing.userId !== userId) throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador de proyecto ya está en uso.");
      return existing;
    }
  }
  return prisma.project.create({ data: { userId, ...input } });
}

export async function updateProject(userId: string, projectId: string, input: UpdateProjectInput) {
  await getOwnedProjectOrThrow(userId, projectId);
  return prisma.project.update({ where: { id: projectId }, data: input });
}

/**
 * ASSISTANT.md §Confirmaciones / API.md §Confirmaciones: borrar un proyecto
 * con tareas asociadas es una acción destructiva — si el cliente no pasa
 * confirm=true, se devuelve el impacto para que confirme explícitamente.
 */
export async function deleteProject(userId: string, projectId: string, confirm: boolean) {
  await getOwnedProjectOrThrow(userId, projectId);

  const affectedTasks = await prisma.task.count({ where: { projectId } });
  if (affectedTasks > 0 && !confirm) {
    throw new ConfirmationRequiredError(
      `This project has ${affectedTasks} task(s) that will be unlinked (not deleted). Pass confirm=true to proceed.`,
      { affectedTasks },
    );
  }

  await prisma.project.delete({ where: { id: projectId } });
}

export function assertProjectOwnership(userId: string, project: { userId: string } | null, resource = "Project") {
  if (!project || project.userId !== userId) {
    throw new ForbiddenError(`You do not have access to this ${resource.toLowerCase()}`);
  }
}
