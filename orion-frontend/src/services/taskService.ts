import { commit, getDb, makeId } from './db';
import { toast } from '../store/uiStore';
import { authApi, type RecurringTaskInput } from './authApi';
import type { NewTaskInput, Task } from '../types';
import { localDateTimeToIso, mapRemoteTask } from './workspaceMapping';

const now = () => new Date().toISOString();
const apiPriority = (priority: Task['priority']) => priority.toLocaleUpperCase() as 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

function dateOffset(date: string, days: number) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10);
}

function mapTask(id: string, fn: (task: Task) => Task) {
  const db = getDb();
  commit({ ...db, tasks: db.tasks.map((task) => (task.id === id ? fn(task) : task)) });
}

function taskPayload(task: NewTaskInput, timezone: string) {
  const dueAt = localDateTimeToIso(task.dueDate, task.dueTime ?? (task.dueDate ? '00:00' : null), timezone);
  const endDate = task.dueDate && task.dueTime && task.dueEndTime && task.dueEndTime <= task.dueTime
    ? dateOffset(task.dueDate, 1)
    : task.dueDate;
  const endAt = task.dueEndTime
    ? localDateTimeToIso(endDate, task.dueEndTime, timezone)
    : task.dueTime && dueAt && task.estimateMin
      ? new Date(new Date(dueAt).getTime() + task.estimateMin * 60_000).toISOString()
      : null;
  return {
    title: task.title,
    description: task.description,
    projectId: task.projectId,
    priority: apiPriority(task.priority),
    dueAt,
    endAt,
    estimatedDuration: task.estimateMin,
    tags: task.tags,
    subtasks: task.subtasks,
  };
}

function updateLocalFromRemote(remote: Awaited<ReturnType<typeof authApi.createTask>>, local: Task) {
  return mapRemoteTask(remote, authApi.timezone(), local);
}

function markSynced(id: string) {
  const db = getDb();
  const syncedIds = db.syncedIds ?? { tasks: [], projects: [], habits: [], goals: [] };
  commit({ ...db, syncedIds: { ...syncedIds, tasks: [...new Set([...syncedIds.tasks, id])] } });
}

async function ensureRemote(task: Task) {
  if (!authApi.hasTokens() || (getDb().syncedIds?.tasks.includes(task.id) ?? false)) return;
  await authApi.createTask({
    id: task.id,
    ...taskPayload(task, authApi.timezone()),
    status: task.status.toLocaleUpperCase() as 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'ARCHIVED',
    completedAt: task.completedAt,
  });
  markSynced(task.id);
}

async function mutate<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    toast(error instanceof Error ? error.message : 'No se pudo sincronizar el cambio con el servidor.', 'error');
    throw error;
  }
}

export const taskService = {
  userName: () => getDb().user.name,
  projects: () => getDb().projects,

  create(input: NewTaskInput, id = makeId()): Promise<Task> {
    return mutate(async () => {
      const timestamp = now();
      const task: Task = { ...input, id, status: 'todo', createdAt: timestamp, updatedAt: timestamp, completedAt: null };
      if (authApi.hasTokens()) {
        const remote = await authApi.createTask({ id, ...taskPayload(input, authApi.timezone()) });
        const confirmed = updateLocalFromRemote(remote, task);
        markSynced(id);
        const db = getDb();
        commit({ ...db, tasks: [confirmed, ...db.tasks.filter((current) => current.id !== id)] });
        toast('Tarea creada');
        return confirmed;
      } else {
        const db = getDb();
        commit({ ...db, tasks: [task, ...db.tasks.filter((current) => current.id !== id)] });
      }
      toast('Tarea creada');
      return task;
    });
  },

  async createRecurring(input: RecurringTaskInput, timezone: string) {
    return mutate(async () => {
      const result = await authApi.createRecurringTasks(input);
      const tasks: Task[] = result.tasks.map((task) => mapRemoteTask(task, timezone));
      const db = getDb();
      const existingIds = new Set(db.tasks.map((task) => task.id));
      const syncedIds = db.syncedIds ?? { tasks: [], projects: [], habits: [], goals: [] };
      commit({
        ...db,
        tasks: [...tasks.filter((task) => !existingIds.has(task.id)), ...db.tasks],
        syncedIds: { ...syncedIds, tasks: [...new Set([...syncedIds.tasks, ...tasks.map((task) => task.id)])] },
      });
      toast(`${tasks.length} ${tasks.length === 1 ? 'tarea recurrente creada' : 'tareas recurrentes creadas'}`);
      return tasks.length;
    });
  },

  update(id: string, input: NewTaskInput) {
    return mutate(async () => {
      const current = getDb().tasks.find((task) => task.id === id);
      if (!current) return;
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        const remote = await authApi.updateTask(id, taskPayload(input, authApi.timezone()));
        const confirmed = updateLocalFromRemote(remote, current);
        mapTask(id, () => confirmed);
      } else {
        mapTask(id, (task) => ({ ...task, ...input, updatedAt: now() }));
      }
      toast('Cambios guardados');
    });
  },

  patch(id: string, partial: Partial<NewTaskInput>) {
    return mutate(async () => {
      const current = getDb().tasks.find((task) => task.id === id);
      if (!current) return;
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        const merged = { ...current, ...partial };
        const remote = await authApi.updateTask(id, taskPayload(merged, authApi.timezone()));
        mapTask(id, () => updateLocalFromRemote(remote, current));
      } else {
        mapTask(id, (task) => ({ ...task, ...partial, updatedAt: now() }));
      }
    });
  },

  reschedule(id: string, schedule: Pick<NewTaskInput, 'dueDate' | 'dueTime' | 'dueEndTime' | 'estimateMin'>) {
    return mutate(async () => {
      const original = getDb().tasks.find((task) => task.id === id);
      if (!original) return;
      const optimistic: Task = {
        ...original,
        ...schedule,
        updatedAt: new Date(Math.max(Date.now(), Date.parse(original.updatedAt) + 1)).toISOString(),
      };
      const replaceIfCurrent = (expected: Task, next: Task) => {
        const db = getDb();
        if (!db.tasks.some((task) => task === expected)) return false;
        commit({
          ...db,
          tasks: db.tasks.map((task) => task === expected ? next : task),
        });
        return true;
      };

      if (!replaceIfCurrent(original, optimistic)) return;
      try {
        if (authApi.hasTokens()) {
          await ensureRemote(original);
          if (!getDb().tasks.includes(optimistic)) return;
          const remote = await authApi.updateTask(id, taskPayload(optimistic, authApi.timezone()));
          replaceIfCurrent(optimistic, updateLocalFromRemote(remote, optimistic));
        }
      } catch (error) {
        replaceIfCurrent(optimistic, original);
        throw error;
      }
    });
  },

  toggleComplete(id: string) {
    return mutate(async () => {
      const current = getDb().tasks.find((task) => task.id === id);
      if (!current) return;
      const done = current.status === 'completed';
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        const remote = done
          ? await authApi.updateTask(id, { status: 'TODO', completedAt: null })
          : await authApi.completeTask(id);
        mapTask(id, () => updateLocalFromRemote(remote, current));
      } else {
        mapTask(id, (task) => ({
          ...task,
          status: done ? 'todo' : 'completed',
          completedAt: done ? null : now(),
          updatedAt: now(),
        }));
      }
      if (!done) toast('Tarea completada');
    });
  },

  toggleSubtask(taskId: string, subtaskId: string) {
    return mutate(async () => {
      const task = getDb().tasks.find((item) => item.id === taskId);
      if (!task) return;
      const subtasks = task.subtasks.map((subtask) =>
        subtask.id === subtaskId ? { ...subtask, done: !subtask.done } : subtask,
      );
      if (authApi.hasTokens()) {
        await ensureRemote(task);
        const remote = await authApi.updateTask(taskId, { subtasks });
        mapTask(taskId, () => updateLocalFromRemote(remote, task));
      } else {
        mapTask(taskId, (current) => ({ ...current, subtasks, updatedAt: now() }));
      }
    });
  },

  archive(id: string) {
    return mutate(async () => {
      const current = getDb().tasks.find((task) => task.id === id);
      if (!current) return;
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        const remote = await authApi.updateTask(id, { status: 'ARCHIVED' });
        mapTask(id, () => updateLocalFromRemote(remote, current));
      } else {
        mapTask(id, (task) => ({ ...task, status: 'archived', updatedAt: now() }));
      }
      toast('Tarea archivada', 'info');
    });
  },

  remove(id: string) {
    return mutate(async () => {
      const db = getDb();
      const task = db.tasks.find((item) => item.id === id);
      if (!task) return;
      const wasSynced = db.syncedIds?.tasks.includes(id) ?? false;
      if (authApi.hasTokens()) await ensureRemote(task);
      if (authApi.hasTokens()) await authApi.deleteTask(id);
      const currentDb = getDb();
      commit({
        ...currentDb,
        tasks: currentDb.tasks.filter((task) => task.id !== id),
        ...(authApi.hasTokens() || wasSynced
          ? { deletedTaskIds: [...new Set([...(currentDb.deletedTaskIds ?? []), id])] }
          : {}),
      });
      toast('Tarea eliminada', 'info');
    });
  },
};
