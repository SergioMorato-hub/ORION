import { Link } from 'react-router-dom';
import { Check, Flame } from 'lucide-react';
import { useDb } from '../../hooks/useDb';
import { habitService } from '../../services/habitService';
import { observeMutation } from '../../store/uiStore';
import { todayISO } from '../../lib/date';
import { calcStreaks } from '../../lib/streaks';
import { iconOf } from '../../lib/icons';
import { cn } from '../../lib/utils';

export function HabitsToday() {
  const { habits, habitLogs } = useDb();
  const today = todayISO();
  const doneIds = new Set(habitLogs.filter((l) => l.date === today).map((l) => l.habitId));
  const doneCount = habits.filter((habit) => doneIds.has(habit.id)).length;
  const progress = habits.length ? doneCount / habits.length * 100 : 0;
  const bestCurrent = Math.max(
    0,
    ...habits.map((h) => calcStreaks(new Set(habitLogs.filter((l) => l.habitId === h.id).map((l) => l.date)), today).current),
  );

  return (
    <section className="card dashboard-widget__panel flex min-h-[288px] flex-col p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Hábitos de hoy</h2>
        <div className="flex items-center gap-3">
          <div
            role="img"
            aria-label={`${doneCount} de ${habits.length} hábitos completados`}
            className="habit-progress-ring"
            style={{ background: `conic-gradient(var(--ok) ${progress}%, rgb(var(--text-rgb) / 0.1) ${progress}% 100%)` }}
          >
            <span>{doneCount}<span className="text-[var(--text-dim)]">/{habits.length}</span></span>
          </div>
          <Link to="/habitos" className="text-sm text-[var(--accent)] hover:underline">
            Ver todos
          </Link>
        </div>
      </div>

      {habits.length === 0 ? (
        <div className="dashboard-widget__empty">
          <p className="text-sm text-[var(--text-dim)]">Aún no tienes hábitos.</p>
        </div>
      ) : (
        <ul className="flex-1 space-y-1">
          {habits.slice(0, 5).map((h) => {
            const Icon = iconOf(h.icon);
            const done = doneIds.has(h.id);
            return (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => observeMutation(habitService.toggleLog(h.id, today))}
                  aria-pressed={done}
                  aria-label={`${done ? 'Desmarcar' : 'Marcar'} ${h.name} como hecho`}
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition hover:bg-[rgb(var(--text-rgb)/0.04)]"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--accent-dim)] text-[var(--accent)]">
                    <Icon size={15} />
                  </span>
                  <span className={cn('flex-1 text-sm font-medium', done && 'text-[var(--text-dim)]')}>{h.name}</span>
                  <span
                    className={cn(
                      'habit-check grid h-7 w-7 place-items-center rounded-full border transition',
                      done ? 'border-[var(--ok)] bg-[var(--ok)] text-[var(--bg)]' : 'border-[var(--border-strong)]',
                    )}
                  >
                    {done && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {bestCurrent > 0 && (
        <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-[var(--text-dim)]">
          <Flame size={13} className="text-[var(--warn)]" />
          Racha actual: {bestCurrent} días
        </p>
      )}
    </section>
  );
}