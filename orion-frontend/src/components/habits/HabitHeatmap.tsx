import { addDays, todayISO } from '../../lib/date';
import { cn } from '../../lib/utils';

const WEEKS = 12;
const DAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

interface Props {
  dates: Set<string>;
  onToggle?: (date: string) => void;
}

export function HabitHeatmap({ dates, onToggle }: Props) {
  const today = todayISO();
  const [y, m, d] = today.split('-').map(Number);
  const mondayOffset = (new Date(y, m - 1, d).getDay() + 6) % 7;
  const start = addDays(today, -(mondayOffset + (WEEKS - 1) * 7));
  const weeks = Array.from({ length: WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, dIdx) => addDays(start, w * 7 + dIdx)),
  );

  return (
    <div className="flex gap-1.5 overflow-x-auto pb-1">
      <div className="flex flex-col gap-1 pr-0.5 text-[10px] text-zinc-400">
        {DAYS.map((label) => (
          <span key={label} className="flex h-4 items-center">
            {label}
          </span>
        ))}
      </div>
      {weeks.map((week, wi) => (
        <div key={wi} className="flex flex-col gap-1">
          {week.map((date) => {
            const future = date > today;
            const done = dates.has(date);
            return (
              <button
                key={date}
                type="button"
                disabled={future || !onToggle}
                onClick={() => onToggle?.(date)}
                title={date}
                aria-label={`${date}, ${done ? 'completado' : 'no completado'}`}
                aria-pressed={done}
                className={cn(
                  'h-4 w-4 rounded-[4px] transition-colors',
                  future && 'opacity-0',
                  done ? 'bg-[var(--accent)]' : 'bg-zinc-200/80 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700',
                  date === today && 'ring-1 ring-zinc-900/40 dark:ring-white/50',
                )}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}