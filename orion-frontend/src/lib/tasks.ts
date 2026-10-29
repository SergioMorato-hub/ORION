import type { Priority, Task } from '../types';

export type FilterId = 'hoy' | 'proximas' | 'vencidas' | 'completadas' | 'todas';

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export function compareTasks(a: Task, b: Task): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  if (a.dueTime !== b.dueTime) {
    if (!a.dueTime) return 1;
    if (!b.dueTime) return -1;
    return a.dueTime < b.dueTime ? -1 : 1;
  }
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
}

export function matchesFilter(task: Task, filter: FilterId, today: string): boolean {
  if (task.status === 'archived') return false;
  const done = task.status === 'completed';
  switch (filter) {
    case 'hoy':
      return !done && task.dueDate === today;
    case 'proximas':
      return !done && task.dueDate !== null && task.dueDate > today;
    case 'vencidas':
      return !done && task.dueDate !== null && task.dueDate < today;
    case 'completadas':
      return done;
    case 'todas':
      return true;
  }
}

export function matchesQuery(task: Task, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    task.title.toLowerCase().includes(q) ||
    task.tags.some((tag) => tag.includes(q)) ||
    (task.description ?? '').toLowerCase().includes(q)
  );
}