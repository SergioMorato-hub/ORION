import type { Goal, Habit, HabitLog, Project, Task } from '../types';

const STORAGE_KEY = 'momentum:v1';

export interface Database {
  user: { name: string };
  projects: Project[];
  tasks: Task[];
  habits: Habit[];
  habitLogs: HabitLog[];
  goals: Goal[];
  syncedIds?: {
    tasks: string[];
    projects: string[];
    habits: string[];
    goals: string[];
  };
  deletedTaskIds?: string[];
  deletedHabitIds?: string[];
}

function emptyDatabase(userName = ''): Database {
  return { user: { name: userName }, projects: [], tasks: [], habits: [], habitLogs: [], goals: [] };
}

export function loadDb(storageKey = STORAGE_KEY, userName = ''): Database {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Database>;
      const defaults = emptyDatabase(userName);
      return {
        user: { name: userName || parsed.user?.name || defaults.user.name },
        projects: parsed.projects ?? defaults.projects,
        tasks: (parsed.tasks ?? defaults.tasks).map(
          (t): Task => ({
            ...t,
            estimateMin: t.estimateMin ?? null,
            dueEndTime: t.dueEndTime ?? null,
            subtasks: t.subtasks ?? [],
          }),
        ),
        habits: parsed.habits ?? defaults.habits,
        habitLogs: parsed.habitLogs ?? defaults.habitLogs,
        goals: parsed.goals ?? defaults.goals,
        syncedIds: parsed.syncedIds,
        deletedTaskIds: parsed.deletedTaskIds ?? [],
        deletedHabitIds: parsed.deletedHabitIds ?? [],
      };
    }
  } catch {
    // Datos corruptos: se inicia un espacio vacío.
  }
  const db = emptyDatabase(userName);
  saveDb(db, storageKey);
  return db;
}

export function saveDb(db: Database, storageKey = STORAGE_KEY): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(db));
  } catch {
    // Cuota llena o modo privado: la app sigue funcionando en memoria.
  }
}