import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../app/AuthProvider';
import { authApi, type WorkspaceSnapshot } from '../../services/authApi';
import { commit, getDb, setWorkspaceSyncState, workspaceSyncStore } from '../../services/db';
import { localDateTimeToIso, mapWorkspace } from '../../services/workspaceMapping';
import { accentOf } from '../../lib/accents';
import type { Goal, Habit, HabitLog, Project, Task } from '../../types';

type SyncedEntity = 'tasks' | 'projects' | 'habits' | 'goals';

function markSynced(entity: SyncedEntity, id: string) {
  const db = getDb();
  const syncedIds = db.syncedIds ?? { tasks: [], projects: [], habits: [], goals: [] };
  commit({
    ...db,
    syncedIds: { ...syncedIds, [entity]: [...new Set([...syncedIds[entity], id])] },
  });
}

function projectStatus(status: Project['status']): 'active' | 'paused' | 'archived' {
  return status === 'done' ? 'archived' : status;
}

function taskStatus(status: Task['status']): 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'ARCHIVED' {
  return status.toLocaleUpperCase() as 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'ARCHIVED';
}

async function migrateLocalData(
  timezone: string,
  remote: WorkspaceSnapshot,
  deletedTaskIds: Set<string>,
  deletedHabitIds: Set<string>,
) {
  const remoteTaskIds = new Set(remote.tasks.map((task) => task.id));
  const remoteProjectIds = new Set(remote.projects.map((project) => project.id));
  const remoteHabitIds = new Set(remote.habits.map((habit) => habit.id));
  const remoteGoalIds = new Set(remote.goals.map((goal) => goal.id));
  const initial = getDb();

  for (const project of initial.projects) {
    if (remoteProjectIds.has(project.id)) {
      markSynced('projects', project.id);
      continue;
    }
    const created = await authApi.createProject({
      id: project.id,
      name: project.name,
      description: project.description,
      color: accentOf(project.color).hex,
      status: projectStatus(project.status),
    });
    if (!created?.id) throw new Error(`No se confirmó la migración del proyecto «${project.name}».`);
    markSynced('projects', project.id);
  }

  for (const task of initial.tasks) {
    if (deletedTaskIds.has(task.id)) continue;
    if (remoteTaskIds.has(task.id)) {
      markSynced('tasks', task.id);
      continue;
    }
    const dueAt = task.dueDate
      ? localDateTimeToIso(task.dueDate, task.dueTime ?? '00:00', timezone)
      : null;
    const endAt = task.dueDate && task.dueEndTime
      ? localDateTimeToIso(task.dueDate, task.dueEndTime, timezone)
      : null;
    const created = await authApi.createTask({
      id: task.id,
      title: task.title,
      description: task.description,
      projectId: task.projectId,
      status: taskStatus(task.status),
      priority: task.priority.toLocaleUpperCase() as 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT',
      dueAt,
      endAt,
      estimatedDuration: task.estimateMin,
      completedAt: task.completedAt,
      tags: task.tags,
      subtasks: task.subtasks,
    });
    if (!created?.id) throw new Error(`No se confirmó la migración de la tarea «${task.title}».`);
    markSynced('tasks', task.id);
  }

  for (const habit of initial.habits) {
    if (deletedHabitIds.has(habit.id)) continue;
    if (remoteHabitIds.has(habit.id)) {
      markSynced('habits', habit.id);
      continue;
    }
    const created = await authApi.createHabit({
      id: habit.id,
      name: habit.name,
      description: habit.description,
      frequency: habit.frequency === 'weekly' ? `${habit.target}x/week` : 'daily',
      target: habit.target,
      startDate: new Date(`${habit.startDate}T00:00:00.000Z`).toISOString(),
      preferredTime: habit.reminderTime,
      icon: habit.icon,
      color: accentOf(habit.color).hex,
    });
    if (!created?.id) throw new Error(`No se confirmó la migración del hábito «${habit.name}».`);
    markSynced('habits', habit.id);
  }

  await migrateHabitLogs(initial.habitLogs, initial.habits, remote.habits);

  for (const goal of initial.goals) {
    if (!remoteGoalIds.has(goal.id)) {
      const created = await authApi.createGoal({
        id: goal.id,
        title: goal.title,
        unit: goal.unit,
        targetValue: goal.target,
        currentValue: goal.current,
        deadline: goal.deadline ? new Date(`${goal.deadline}T00:00:00.000Z`).toISOString() : null,
        habitId: goal.linkedHabitId,
        color: accentOf(goal.color).hex,
      });
      if (!created?.id) throw new Error(`No se confirmó la migración del objetivo «${goal.title}».`);
    }
    markSynced('goals', goal.id);
  }
}

async function migrateHabitLogs(
  logs: HabitLog[],
  habits: Habit[],
  remoteHabits: WorkspaceSnapshot['habits'],
) {
  const localHabitIds = new Set(habits.map((habit) => habit.id));
  const syncedLogs = new Set(
    remoteHabits.flatMap((habit) =>
      habit.logs.map((log) => `${habit.id}:${log.date.slice(0, 10)}`),
    ),
  );

  for (const log of logs) {
    if (!localHabitIds.has(log.habitId)) continue;
    const key = `${log.habitId}:${log.date.slice(0, 10)}`;
    if (syncedLogs.has(key)) continue;
    await authApi.logHabit(log.habitId, log.date);
    syncedLogs.add(key);
  }
}

export function WorkspaceSync() {
  const { user } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const refreshInProgress = useRef(false);

  const refresh = useCallback(async () => {
    if (!user || refreshInProgress.current) return;
    refreshInProgress.current = true;
    if (workspaceSyncStore.getSnapshot() !== 'ready') setWorkspaceSyncState('loading');
    try {
      const snapshot = await authApi.workspace();
      const initialDb = getDb();
      const deletedTaskIds = new Set(initialDb.deletedTaskIds ?? []);
      const deletedHabitIds = new Set(initialDb.deletedHabitIds ?? []);
      await Promise.all([
        ...snapshot.tasks
          .filter((task) => deletedTaskIds.has(task.id))
          .map((task) => authApi.deleteTask(task.id)),
        ...snapshot.habits
          .filter((habit) => deletedHabitIds.has(habit.id))
          .map((habit) => authApi.deleteHabit(habit.id)),
      ]);
      await migrateLocalData(user.timezone || 'UTC', snapshot, deletedTaskIds, deletedHabitIds);
      const confirmedSnapshot = await authApi.workspace();
      const imported = mapWorkspace(confirmedSnapshot, user.timezone || 'UTC');
      const db = getDb();
      const previous = db.syncedIds ?? { tasks: [], projects: [], habits: [], goals: [] };
      const remoteHabitIds = new Set(imported.habits.map((habit) => habit.id));
      const syncedTasks = imported.tasks.filter((task) => !deletedTaskIds.has(task.id));
      const syncedHabits = imported.habits.filter((habit) => !deletedHabitIds.has(habit.id));
      const syncedHabitLogs = imported.habitLogs.filter((log) => !deletedHabitIds.has(log.habitId));
      const importedIds = {
        tasks: syncedTasks.map((item) => item.id),
        projects: imported.projects.map((item) => item.id),
        habits: syncedHabits.map((item) => item.id),
        goals: imported.goals.map((item) => item.id),
      };
      const merge = <T extends { id: string }>(remoteItems: T[], localItems: T[], oldIds: string[]) => {
        const remoteIds = new Set(remoteItems.map((item) => item.id));
        return [...remoteItems, ...localItems.filter((item) =>
          !oldIds.includes(item.id) && !remoteIds.has(item.id),
        )];
      };
      commit({
        ...db,
        tasks: merge(syncedTasks, db.tasks.filter((task) => !deletedTaskIds.has(task.id)), previous.tasks),
        projects: merge(imported.projects, db.projects, previous.projects),
        habits: merge(syncedHabits, db.habits.filter((habit) => !deletedHabitIds.has(habit.id)), previous.habits),
        habitLogs: [
          ...syncedHabitLogs,
          ...db.habitLogs.filter((log) => !previous.habits.includes(log.habitId) && !remoteHabitIds.has(log.habitId)),
        ],
        goals: merge(imported.goals, db.goals, previous.goals),
        syncedIds: importedIds,
        deletedHabitIds: [...deletedHabitIds].filter((id) => remoteHabitIds.has(id)),
      });
      setError(null);
      setWorkspaceSyncState('ready');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo sincronizar tu espacio.');
      setWorkspaceSyncState('error');
    } finally {
      refreshInProgress.current = false;
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 12_000);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh, user]);

  if (!error) return null;
  return createPortal(
    <p role="status" className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-[var(--warn)]/30 bg-[var(--surface-elev)] px-4 py-3 text-sm text-[var(--text)] shadow-lg">
      La sincronización está temporalmente interrumpida. Se reintentará automáticamente. {error}
    </p>,
    document.body,
  );
}
