import { Check, Flame } from 'lucide-react';
import type { Habit } from '../../types';
import { iconOf } from '../../lib/icons';
import { calcStreaks, completionRate } from '../../lib/streaks';
import { todayISO } from '../../lib/date';
import { habitService } from '../../services/habitService';
import { observeMutation } from '../../store/uiStore';
import { HabitHeatmap } from './HabitHeatmap';
import { cn } from '../../lib/utils';
import { accentOf } from '../../lib/accents';

interface Props {
  habit: Habit;
  dates: Set<string>;
  onEdit: () => void;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-zinc-100/70 px-2 py-2.5 text-center dark:bg-zinc-800/50">
      <p className="text-base font-semibold tabular-nums">{value}</p>
      <p className="text-[11px] text-zinc-500">{label}</p>
    </div>
  );
}

export function HabitCard({ habit, dates, onEdit }: Props) {
  const today = todayISO();
  const Icon = iconOf(habit.icon);
  const doneToday = dates.has(today);
  const { current, best } = calcStreaks(dates, today);
  const rate = Math.round(completionRate(habit, dates, today));
  const accent = accentOf(habit.color);

  return (
    <article className="card min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ backgroundColor: `${accent.hex}22`, color: accent.hex }}>
          <Icon size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{habit.name}</h3>
          <p className="truncate text-xs text-zinc-500">
            {habit.description || (habit.frequency === 'weekly' ? `${habit.target} veces por semana` : 'Diario')}
          </p>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          Editar
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Metric label="Racha actual" value={`${current} d`} />
        <Metric label="Mejor racha" value={`${best} d`} />
        <Metric label="Cumplimiento" value={`${rate}%`} />
      </div>

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => observeMutation(habitService.toggleLog(habit.id, today))}
          aria-pressed={doneToday}
          className={cn(
            'inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition active:scale-[0.97]',
            doneToday ? 'bg-emerald-600 text-white hover:bg-emerald-500' : 'btn-ghost',
          )}
        >
          <Check size={15} />
          {doneToday ? 'Hecho hoy' : 'Marcar hoy'}
        </button>
        <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
          {current > 0 && <Flame size={13} className="text-[var(--accent)]" />}
          {current > 0 ? `${current} días seguidos` : 'Empieza hoy'}
        </span>
      </div>

      <details>
        <summary className="cursor-pointer text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
          Historial de 12 semanas
        </summary>
        <div className="mt-3">
          <HabitHeatmap
            dates={dates}
            onToggle={(date) => observeMutation(habitService.toggleLog(habit.id, date))}
          />
        </div>
      </details>
    </article>
  );
}