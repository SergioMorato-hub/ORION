import { addDays, todayISO } from './date';
import type { Habit } from '../types';

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export function calcStreaks(dates: Set<string>, today = todayISO()) {
  // Racha actual: días seguidos hasta hoy; si hoy aún no está marcado, cuenta desde ayer
  let current = 0;
  let cursor = dates.has(today) ? today : addDays(today, -1);
  while (dates.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }

  // Mejor racha histórica
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of [...dates].sort()) {
    run = prev !== null && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { current, best };
}

// Cumplimiento sobre los últimos 30 días
export function completionRate(
  habit: Pick<Habit, 'frequency' | 'target' | 'startDate'>,
  dates: Set<string>,
  today = todayISO(),
): number {
  const windowDays = 30;
  const from = addDays(today, -(windowDays - 1));
  const count = [...dates].filter((d) => d >= from && d <= today).length;

  if (habit.frequency === 'weekly') {
    return Math.min(100, (count / (habit.target * 4.3)) * 100);
  }
  const span = Math.min(windowDays, daysBetween(habit.startDate, today) + 1);
  return span > 0 ? Math.min(100, (count / span) * 100) : 0;
}