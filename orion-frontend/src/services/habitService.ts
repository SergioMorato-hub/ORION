import { commit, getDb, makeId } from './db';
import { toast } from '../store/uiStore';
import { calcStreaks } from '../lib/streaks';
import { todayISO } from '../lib/date';
import { authApi } from './authApi';
import type { Habit } from '../types';
import { accentOf } from '../lib/accents';

type HabitInput = Omit<Habit, 'id' | 'createdAt'>;
const MILESTONES = [3, 7, 14, 30, 60, 100];

function markSynced(id: string) {
  const db = getDb();
  const syncedIds = db.syncedIds ?? { tasks: [], projects: [], habits: [], goals: [] };
  commit({ ...db, syncedIds: { ...syncedIds, habits: [...new Set([...syncedIds.habits, id])] } });
}

function habitPayload(habit: Habit) {
  return {
    id: habit.id,
    name: habit.name,
    description: habit.description,
    frequency: habit.frequency === 'weekly' ? `${habit.target}x/week` : 'daily',
    target: habit.target,
    startDate: new Date(`${habit.startDate}T00:00:00.000Z`).toISOString(),
    preferredTime: habit.reminderTime,
    icon: habit.icon,
    color: accentOf(habit.color).hex,
  };
}

async function mutate<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    toast(error instanceof Error ? error.message : 'No se pudo sincronizar el hábito con el servidor.', 'error');
    throw error;
  }
}

async function ensureRemote(habit: Habit) {
  if (!authApi.hasTokens() || (getDb().syncedIds?.habits.includes(habit.id) ?? false)) return;
  await authApi.createHabit(habitPayload(habit));
  markSynced(habit.id);
}

export const habitService = {
  create(input: HabitInput, id = makeId()): Promise<Habit> {
    return mutate(async () => {
      const habit: Habit = { ...input, id, createdAt: new Date().toISOString() };
      if (authApi.hasTokens()) {
        const remote = await authApi.createHabit(habitPayload(habit));
        habit.createdAt = remote.createdAt;
        markSynced(habit.id);
      }
      const db = getDb();
      commit({ ...db, habits: [...db.habits.filter((current) => current.id !== id), habit] });
      toast('Hábito creado');
      return habit;
    });
  },

  update(id: string, input: HabitInput) {
    return mutate(async () => {
      const current = getDb().habits.find((habit) => habit.id === id);
      if (!current) return;
      if (authApi.hasTokens()) {
        await ensureRemote(current);
        await authApi.updateHabit(id, {
          name: input.name,
          description: input.description,
          frequency: input.frequency === 'weekly' ? `${input.target}x/week` : 'daily',
          target: input.target,
          preferredTime: input.reminderTime,
          icon: input.icon,
          color: accentOf(input.color).hex,
        });
      }
      const db = getDb();
      commit({ ...db, habits: db.habits.map((habit) => (habit.id === id ? { ...habit, ...input } : habit)) });
      toast('Hábito actualizado');
    });
  },

  async remove(id: string) {
    await mutate(async () => {
      const db = getDb();
      const habit = db.habits.find((item) => item.id === id);
      if (!habit) return;
      const wasSynced = db.syncedIds?.habits.includes(id) ?? false;
      if (authApi.hasTokens()) {
        await ensureRemote(habit);
        await authApi.deleteHabit(id);
      }

      const currentDb = getDb();
      commit({
        ...currentDb,
        habits: currentDb.habits.filter((habit) => habit.id !== id),
        habitLogs: currentDb.habitLogs.filter((log) => log.habitId !== id),
        ...(authApi.hasTokens() || wasSynced
          ? { deletedHabitIds: [...new Set([...(currentDb.deletedHabitIds ?? []), id])] }
          : {}),
      });
      toast('Hábito eliminado', 'info');
    });
  },

  toggleLog(habitId: string, date = todayISO()) {
    return mutate(async () => {
      const db = getDb();
      const exists = db.habitLogs.some((log) => log.habitId === habitId && log.date === date);
      const habit = db.habits.find((item) => item.id === habitId);
      if (!habit) return;
      if (authApi.hasTokens()) {
        await ensureRemote(habit);
        if (exists) await authApi.deleteHabitLog(habitId, date);
        else await authApi.logHabit(habitId, date);
      }

      const currentDb = getDb();
      const habitLogs = exists
        ? currentDb.habitLogs.filter((log) => !(log.habitId === habitId && log.date === date))
        : [...currentDb.habitLogs, { habitId, date }];
      commit({ ...currentDb, habitLogs });
      if (!exists) {
        const dates = new Set(habitLogs.filter((log) => log.habitId === habitId).map((log) => log.date));
        const { current } = calcStreaks(dates);
        toast(MILESTONES.includes(current) ? `¡Racha de ${current} días!` : 'Hábito completado');
      }
    });
  },
};
