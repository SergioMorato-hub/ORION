import { commit, getDb, makeId } from './db';
import { toast } from '../store/uiStore';
import { authApi } from './authApi';
import { accentOf } from '../lib/accents';
import type { Project, Task } from '../types';

type ProjectInput = Omit<Project, 'id' | 'createdAt'>;

export function projectProgress(projectId: string, tasks: Task[]) {
  const list = tasks.filter((task) => task.projectId === projectId && task.status !== 'archived');
  const done = list.filter((task) => task.status === 'completed').length;
  return { total: list.length, done, pct: list.length ? (done / list.length) * 100 : 0 };
}

function localProjectStatus(status?: Project['status'] | 'archived' | null): Project['status'] {
  return status === 'archived' ? 'done' : (status ?? 'active');
}

function remoteProjectStatus(status: Project['status']): 'active' | 'paused' | 'archived' {
  return status === 'done' ? 'archived' : status;
}

function projectPayload(project: Pick<Project, 'name' | 'description' | 'color' | 'status'>) {
  return {
    name: project.name,
    description: project.description,
    color: accentOf(project.color).hex,
    status: remoteProjectStatus(project.status),
  };
}

function markSynced(id: string) {
  const db = getDb();
  const syncedIds = db.syncedIds ?? { tasks: [], projects: [], habits: [], goals: [] };
  commit({ ...db, syncedIds: { ...syncedIds, projects: [...new Set([...syncedIds.projects, id])] } });
}

async function mutate<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    toast(error instanceof Error ? error.message : 'No se pudo sincronizar el proyecto con el servidor.', 'error');
    throw error;
  }
}

async function ensureRemote(project: Project) {
  if (!authApi.hasTokens()) return;
  if (!(getDb().syncedIds?.projects.includes(project.id) ?? false)) {
    await authApi.createProject({ id: project.id, ...projectPayload(project) });
    markSynced(project.id);
  }
}

export const projectService = {
  create(input: ProjectInput, id = makeId()): Promise<Project> {
    return mutate(async () => {
      const project: Project = { ...input, id, createdAt: new Date().toISOString() };
      if (authApi.hasTokens()) {
        const remote = await authApi.createProject({ id: project.id, ...projectPayload(project) });
        project.createdAt = remote.createdAt ?? project.createdAt;
        markSynced(project.id);
      }
      const db = getDb();
      commit({ ...db, projects: [...db.projects.filter((current) => current.id !== id), project] });
      toast('Proyecto creado');
      return project;
    });
  },

  update(id: string, input: ProjectInput) {
    return mutate(async () => {
      const current = getDb().projects.find((project) => project.id === id);
      if (!current) return;
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        const remote = await authApi.updateProject(id, projectPayload(input));
        const nextInput: ProjectInput = {
          ...input,
          description: remote.description ?? input.description ?? '',
          status: localProjectStatus(remote.status),
        };
        const db = getDb();
        commit({
          ...db,
          projects: db.projects.map((project) => (project.id === id ? { ...project, ...nextInput } : project)),
        });
        toast('Proyecto actualizado');
        return;
      }
      const db = getDb();
      commit({ ...db, projects: db.projects.map((project) => (project.id === id ? { ...project, ...input } : project)) });
      toast('Proyecto actualizado');
    });
  },

  remove(id: string) {
    return mutate(async () => {
      const project = getDb().projects.find((item) => item.id === id);
      if (!project) return;
      if (authApi.hasTokens()) {
        await ensureRemote(project);
        await authApi.deleteProject(id);
      }
      const db = getDb();
      commit({
        ...db,
        projects: db.projects.filter((item) => item.id !== id),
        tasks: db.tasks.map((task) => (task.projectId === id ? { ...task, projectId: null } : task)),
      });
      toast('Proyecto eliminado', 'info');
    });
  },
};
