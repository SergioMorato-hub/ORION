import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Task } from '../../types';
import { toISODate } from '../../lib/date';
import { cn } from '../../lib/utils';

const WEEKDAYS = [
  { short: 'L', full: 'Lunes' },
  { short: 'M', full: 'Martes' },
  { short: 'X', full: 'Miércoles' },
  { short: 'J', full: 'Jueves' },
  { short: 'V', full: 'Viernes' },
  { short: 'S', full: 'Sábado' },
  { short: 'D', full: 'Domingo' },
];

interface Props {
  month: Date;
  tasks: Task[];
  timezone: string;
  onMonthChange: (month: Date) => void;
  onDayClick: (date: string) => void;
  onOverflowClick: (date: string) => void;
  onTaskClick: (task: Task) => void;
}

function taskStyle(task: Task) {
  return task.status === 'completed'
    ? 'border border-[var(--border)] text-[var(--text-faint)]'
    : 'border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-dim)]';
}

export function CalendarView({ month, tasks, timezone, onMonthChange, onDayClick, onOverflowClick, onTaskClick }: Props) {
  const y = month.getFullYear();
  const m = month.getMonth();
  const todayParts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date()).reduce<Record<string, string>>((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;

  const offset = (new Date(y, m, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array<null>(offset).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => toISODate(new Date(y, m, i + 1))),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const byDate = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!t.dueDate || t.status === 'archived') continue;
    const list = byDate.get(t.dueDate) ?? [];
    list.push(t);
    byDate.set(t.dueDate, list);
  }

  const label = new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', month: 'long', year: 'numeric' })
    .format(new Date(Date.UTC(y, m, 15, 12)));
  const now = new Date();

  return (
    <section className="surface p-3 sm:p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-semibold capitalize">{label}</h2>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => onMonthChange(new Date(y, m - 1, 1))} aria-label="Mes anterior" className="btn-icon">
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              const parts = new Intl.DateTimeFormat('en-US', {
                timeZone: timezone,
                year: 'numeric',
                month: 'numeric',
              }).formatToParts(now).reduce<Record<string, string>>((result, part) => {
                if (part.type !== 'literal') result[part.type] = part.value;
                return result;
              }, {});
              onMonthChange(new Date(Number(parts.year), Number(parts.month) - 1, 1));
            }}
            className="btn-ghost !px-2.5 !py-1.5"
          >
            Hoy
          </button>
          <button type="button" onClick={() => onMonthChange(new Date(y, m + 1, 1))} aria-label="Mes siguiente" className="btn-icon">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <ul aria-label="Leyenda del calendario" className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px]">
        <li className="telemetry">[TAREA]</li>
        <li className="telemetry">[!] PRIORITARIA</li>
        <li className="telemetry">[HECHA] tachada</li>
      </ul>

      <div role="rowgroup">
        <div role="row" className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-zinc-500">
          {WEEKDAYS.map((day) => (
            <div role="columnheader" key={day.full} aria-label={day.full} className="py-1.5">{day.short}</div>
          ))}
        </div>
      </div>

      <div role="grid" aria-label={label} className="space-y-1">
        <div role="rowgroup" className="space-y-1">
          {Array.from({ length: cells.length / 7 }, (_, weekIndex) => (
            <div role="row" key={`week-${weekIndex}`} className="grid grid-cols-7 gap-1">
              {cells.slice(weekIndex * 7, weekIndex * 7 + 7).map((date, dayIndex) => {
          const cellIndex = weekIndex * 7 + dayIndex;
          if (!date) return <div role="gridcell" aria-hidden="true" key={`empty-${cellIndex}`} className="min-h-16 sm:min-h-24" />;
          const items = byDate.get(date) ?? [];
          const isToday = date === today;
          const localizedDate = new Intl.DateTimeFormat('es-ES', {
            timeZone: 'UTC',
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }).format(new Date(`${date}T12:00:00Z`));
          return (
            <div
              role="gridcell"
              aria-label={`${localizedDate}${items.length ? `, ${items.length} ${items.length === 1 ? 'tarea' : 'tareas'}` : ', sin tareas'}`}
              key={date}
              className={cn(
                'min-h-16 rounded-lg border p-1 transition sm:min-h-24 sm:p-1.5',
                isToday
                  ? 'border-[var(--accent)]/50 bg-[var(--accent-dim)]'
                  : 'border-[var(--border)] hover:border-[var(--border-strong)]',
              )}
            >
              <button
                type="button"
                onClick={() => onDayClick(date)}
                aria-label={`Crear tarea el ${localizedDate}`}
                aria-current={isToday ? 'date' : undefined}
                className={cn(
                  'mb-1 grid h-6 w-6 place-items-center rounded-full text-xs tabular-nums transition',
                  isToday ? 'bg-[var(--accent-dim)] font-semibold text-[var(--accent)]' : 'hover:bg-[var(--surface-hover)]',
                )}
              >
                {Number(date.slice(8))}
              </button>
              <div className="space-y-0.5">
                {items.slice(0, 2).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onTaskClick(t)}
                    title={`${t.dueTime ? `${t.dueTime}${t.dueEndTime ? `–${t.dueEndTime}` : ''} · ` : 'Todo el día · '}${t.title}${t.status === 'completed' ? ' · Completada' : ''}${t.priority === 'urgent' ? ' · Urgente' : t.priority === 'high' ? ' · Prioridad alta' : ''}`}
                    className={cn(
                      'block w-full truncate rounded px-1 text-left text-[10px] sm:text-[11px]',
                      taskStyle(t),
                      t.status === 'completed' && 'line-through',
                    )}
                  >
                    {t.dueTime && <span className="mr-1 font-semibold">{t.dueTime}{t.dueEndTime ? `–${t.dueEndTime}` : ''}</span>}
                    {!t.dueTime && <span className="mr-1 font-medium">Día</span>}
                    {t.priority === 'urgent' && <span aria-label="Urgente" className="mr-1 font-bold">!</span>}
                    {t.title}
                  </button>
                ))}
                {items.length > 2 && (
                  <button
                    type="button"
                    onClick={() => onOverflowClick(date)}
                    className="px-1 text-[10px] font-medium text-[var(--accent)] underline-offset-2 hover:underline"
                    aria-label={`Ver las ${items.length} tareas del ${localizedDate}`}
                  >
                    +{items.length - 2} más
                  </button>
                )}
              </div>
            </div>
          );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}