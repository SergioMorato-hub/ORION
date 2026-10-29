import { useMemo, useState } from 'react';
import { Plus, Target } from 'lucide-react';
import { useDb } from '../hooks/useDb';
import { HabitCard } from '../components/habits/HabitCard';
import { HabitForm } from '../components/habits/HabitForm';
import { EmptyState } from '../components/common/EmptyState';
import { todayISO } from '../lib/date';
import type { Habit } from '../types';

const EMPTY = new Set<string>();

export function HabitsPage() {
  const { habits, habitLogs } = useDb();
  const [editing, setEditing] = useState<Habit | 'new' | null>(null);
  const today = todayISO();

  const datesById = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const log of habitLogs) {
      let set = map.get(log.habitId);
      if (!set) {
        set = new Set();
        map.set(log.habitId, set);
      }
      set.add(log.date);
    }
    return map;
  }, [habitLogs]);

  const doneToday = habits.filter((h) => datesById.get(h.id)?.has(today)).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Hábitos</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {doneToday} de {habits.length} completados hoy
          </p>
        </div>
        <button type="button" onClick={() => setEditing('new')} className="btn-primary">
          <Plus size={16} />
          Nuevo hábito
        </button>
      </header>

      {habits.length === 0 ? (
        <EmptyState icon={Target} title="Sin hábitos" description="Crea tu primer hábito para empezar a construir rachas." />
      ) : (
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          {habits.map((h) => (
            <HabitCard key={h.id} habit={h} dates={datesById.get(h.id) ?? EMPTY} onEdit={() => setEditing(h)} />
          ))}
        </div>
      )}

      {editing && <HabitForm habit={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}