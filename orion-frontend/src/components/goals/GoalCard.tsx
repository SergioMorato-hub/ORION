import { Pencil } from 'lucide-react';
import type { Goal, HabitLog } from '../../types';
import { formatShortDate } from '../../lib/date';
import { goalProgress, goalService } from '../../services/goalService';
import { observeMutation } from '../../store/uiStore';
import { ProgressBar } from '../common/ProgressBar';

interface Props {
  goal: Goal;
  logs: HabitLog[];
  linkedHabitName?: string;
  onEdit: () => void;
}

export function GoalCard({ goal, logs, linkedHabitName, onEdit }: Props) {
  const current = goalProgress(goal, logs);
  const pct = Math.min(100, (current / goal.target) * 100);
  const linked = goal.linkedHabitId !== null;

  return (
    <article className="card min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold">{goal.title}</h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            {linked ? `Vinculado al hábito ${linkedHabitName ?? ''}`.trim() : 'Progreso manual'}
            {goal.deadline && ` · Fecha límite ${formatShortDate(goal.deadline)}`}
          </p>
        </div>
        <button type="button" onClick={onEdit} aria-label="Editar objetivo" className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800">
          <Pencil size={14} />
        </button>
      </div>

      <div>
        <p className="text-2xl font-semibold tabular-nums">
          {current}
          <span className="text-base font-normal text-zinc-500">
            {' '}/ {goal.target} {goal.unit}
          </span>
        </p>
        <ProgressBar value={pct} className="mt-3" />
      </div>

      <div className="flex items-center justify-between">
        <span className="text-sm font-medium tabular-nums text-[var(--accent)]">{Math.round(pct)}%</span>
        {!linked && (
          <div className="flex gap-1.5">
            <button type="button" onClick={() => observeMutation(goalService.addProgress(goal.id, -1))} className="btn-ghost" aria-label="Restar uno">
              −1
            </button>
            <button type="button" onClick={() => observeMutation(goalService.addProgress(goal.id, 1))} className="btn-primary" aria-label="Sumar uno">
              +1
            </button>
          </div>
        )}
      </div>
    </article>
  );
}