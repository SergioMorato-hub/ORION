import { ACCENT_KEYS, accentOf } from '../lib/accents';
import type { Goal, Habit, HabitLog, Project, Task } from '../types';
import type { RemoteTask, WorkspaceSnapshot } from './authApi';

function localParts(value: string | null, timezone: string) {
  if (!value) return { dueDate: null, dueTime: null };
  const date = new Date(value);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return { dueDate: `${parts.year}-${parts.month}-${parts.day}`, dueTime: time };
}

export function mapRemoteTask(task: RemoteTask, timezone: string, existing?: Task): Task {
  const start = localParts(task.dueAt, timezone);
  const end = localParts(task.endAt, timezone);
  const dueTime = start.dueTime === '00:00' && !end.dueTime ? null : start.dueTime;
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    dueDate: start.dueDate,
    dueTime: existing?.dueTime === null && dueTime === '00:00' ? null : dueTime,
    dueEndTime: end.dueTime,
    priority: task.priority.toLocaleLowerCase() as Task['priority'],
    projectId: task.projectId,
    tags: task.tags ?? existing?.tags ?? [],
    estimateMin: task.estimatedDuration,
    subtasks: task.subtasks ?? existing?.subtasks ?? [],
    status: task.status.toLocaleLowerCase() as Task['status'],
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt,
  };
}

export function mapWorkspace(snapshot: WorkspaceSnapshot, timezone: string) {
  const tasks: Task[] = snapshot.tasks.map((task) => mapRemoteTask(task, timezone));
  const projects: Project[] = snapshot.projects.map((project, index) => ({
    id: project.id,
    name: project.name,
    description: project.description ?? '',
    color: project.color
      ? ACCENT_KEYS.find((key) => accentOf(key).hex.toLowerCase() === project.color?.toLowerCase()) ?? 'indigo'
      : ACCENT_KEYS[index % ACCENT_KEYS.length]!,
    status: project.status === 'archived' ? 'done' : project.status,
    createdAt: project.createdAt,
  }));
  const habits: Habit[] = snapshot.habits.map((habit) => ({
    id: habit.id,
    name: habit.name,
    description: habit.description ?? '',
    icon: habit.icon,
    color: ACCENT_KEYS.find((key) => accentOf(key).hex.toLowerCase() === habit.color.toLowerCase()) ?? 'indigo',
    frequency: /week/i.test(habit.frequency) ? 'weekly' : 'daily',
    target: habit.target ?? 1,
    reminderTime: habit.preferredTime,
    startDate: habit.startDate.slice(0, 10),
    createdAt: habit.createdAt,
  }));
  const habitLogs: HabitLog[] = snapshot.habits.flatMap((habit) =>
    habit.logs.map((log) => ({ habitId: habit.id, date: log.date.slice(0, 10) })),
  );
  const goals: Goal[] = snapshot.goals.map((goal) => ({
    id: goal.id,
    title: goal.title,
    unit: goal.unit ?? '',
    target: goal.targetValue ?? 1,
    current: goal.currentValue ?? 0,
    linkedHabitId: goal.links.find((link) => link.habitId)?.habitId ?? null,
    deadline: goal.deadline?.slice(0, 10) ?? null,
    color: ACCENT_KEYS.find((key) => accentOf(key).hex.toLowerCase() === goal.color.toLowerCase()) ?? 'amber',
    createdAt: goal.createdAt,
  }));
  return { tasks, projects, habits, habitLogs, goals };
}

export function localDateTimeToIso(date: string | null, time: string | null, timezone: string) {
  if (!date || !time) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  let candidate = target;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = formatter.formatToParts(new Date(candidate)).reduce<Record<string, number>>((result, part) => {
      if (part.type !== 'literal') result[part.type] = Number(part.value);
      return result;
    }, {});
    const rendered = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!);
    const difference = target - rendered;
    candidate += difference;
    if (difference === 0) return new Date(candidate).toISOString();
  }
  throw new Error(`La hora local ${date} ${time} no existe en ${timezone}.`);
}
