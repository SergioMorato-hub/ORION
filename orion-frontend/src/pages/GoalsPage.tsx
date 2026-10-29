import { useState } from 'react';
import { Plus, Target } from 'lucide-react';
import { useDb } from '../hooks/useDb';
import { GoalCard } from '../components/goals/GoalCard';
import { GoalForm } from '../components/goals/GoalForm';
import { EmptyState } from '../components/common/EmptyState';
import type { Goal } from '../types';

export function GoalsPage() {
  const { goals, habits, habitLogs } = useDb();
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Objetivos</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Metas medibles para este periodo.</p>
        </div>
        <button type="button" onClick={() => setEditing('new')} className="btn-primary">
          <Plus size={16} />
          Nuevo objetivo
        </button>
      </header>

      {goals.length === 0 ? (
        <EmptyState icon={Target} title="Sin objetivos" description="Define algo medible, como leer 20 libros este año." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {goals.map((g) => (
            <GoalCard
              key={g.id}
              goal={g}
              logs={habitLogs}
              linkedHabitName={habits.find((h) => h.id === g.linkedHabitId)?.name}
              onEdit={() => setEditing(g)}
            />
          ))}
        </div>
      )}

      {editing && <GoalForm goal={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}