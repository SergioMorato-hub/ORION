import { commit, getDb, makeId } from './db';
import { toast } from '../store/uiStore';
import { authApi } from './authApi';
import type { Goal, HabitLog } from '../types';
import { accentOf } from '../lib/accents';

type GoalInput = Omit<Goal, 'id' | 'createdAt'>;

export function goalProgress(goal: Goal, logs: HabitLog[]): number {
  if (goal.linkedHabitId) return logs.filter((log) => log.habitId === goal.linkedHabitId).length;
  return goal.current;
}

function goalPayload(goal: Goal) {
  return {
    id: goal.id,
    title: goal.title,
    unit: goal.unit,
    targetValue: goal.target,
    currentValue: goal.current,
    deadline: goal.deadline ? new Date(`${goal.deadline}T00:00:00.000Z`).toISOString() : null,
    habitId: goal.linkedHabitId,
    color: accentOf(goal.color).hex,
  };
}

function markSynced(id: string) {
  const db = getDb();
  const syncedIds = db.syncedIds ?? { tasks: [], projects: [], habits: [], goals: [] };
  commit({ ...db, syncedIds: { ...syncedIds, goals: [...new Set([...syncedIds.goals, id])] } });
}

async function mutate<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    toast(error instanceof Error ? error.message : 'No se pudo sincronizar el objetivo con el servidor.', 'error');
    throw error;
  }
}

async function ensureRemote(goal: Goal) {
  if (!authApi.hasTokens() || (getDb().syncedIds?.goals.includes(goal.id) ?? false)) return;
  await authApi.createGoal(goalPayload(goal));
  markSynced(goal.id);
}

export const goalService = {
  create(input: GoalInput, id = makeId()): Promise<Goal> {
    return mutate(async () => {
      const goal: Goal = { ...input, id, createdAt: new Date().toISOString() };
      if (authApi.hasTokens()) {
        const remote = await authApi.createGoal(goalPayload(goal));
        goal.createdAt = remote.createdAt;
        markSynced(goal.id);
      }
      const db = getDb();
      commit({ ...db, goals: [...db.goals.filter((current) => current.id !== id), goal] });
      toast('Objetivo creado');
      return goal;
    });
  },

  update(id: string, input: GoalInput) {
    return mutate(async () => {
      const current = getDb().goals.find((goal) => goal.id === id);
      if (!current) return;
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        await authApi.updateGoal(id, {
          title: input.title,
          unit: input.unit,
          targetValue: input.target,
          currentValue: input.current,
          deadline: input.deadline ? new Date(`${input.deadline}T00:00:00.000Z`).toISOString() : null,
          habitId: input.linkedHabitId,
          color: accentOf(input.color).hex,
        });
      }
      const db = getDb();
      commit({ ...db, goals: db.goals.map((goal) => (goal.id === id ? { ...goal, ...input } : goal)) });
      toast('Objetivo actualizado');
    });
  },

  addProgress(id: string, delta: number) {
    return mutate(async () => {
      const current = getDb().goals.find((goal) => goal.id === id);
      if (!current) return;
      const next = Math.max(0, current.current + delta);
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        await authApi.updateGoal(id, { currentValue: next });
      }
      const db = getDb();
      commit({ ...db, goals: db.goals.map((goal) => (goal.id === id ? { ...goal, current: next } : goal)) });
      if (delta > 0) toast('Progreso registrado');
    });
  },

  remove(id: string) {
    return mutate(async () => {
      const goal = getDb().goals.find((item) => item.id === id);
      if (!goal) return;
      if (authApi.hasTokens()) {
        await ensureRemote(goal);
        await authApi.deleteGoal(id);
      }
      const db = getDb();
      commit({ ...db, goals: db.goals.filter((item) => item.id !== id) });
      toast('Objetivo eliminado', 'info');
    });
  },
};
