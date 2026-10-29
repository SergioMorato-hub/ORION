import { Check, Clock, Folder, Trash2 } from 'lucide-react';
import type { Project, Task } from '../../types';
import { PriorityBadge } from '../common/PriorityBadge';
import { ProgressBar } from '../common/ProgressBar';
import { formatShortDate, todayISO } from '../../lib/date';
import { cn } from '../../lib/utils';

interface Props {
  task: Task;
  project?: Project;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

export function TaskItem({ task, project, onToggle, onEdit, onDelete }: Props) {
  const done = task.status === 'completed';
  const today = todayISO();
  const subDone = task.subtasks.filter((s) => s.done).length;
  const subPct = task.subtasks.length ? (subDone / task.subtasks.length) * 100 : 0;

  return (
    <li className="group flex items-start gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-900/70">
      <button
        type="button"
        onClick={onToggle}
        aria-label={done ? 'Marcar como pendiente' : 'Marcar como completada'}
        aria-pressed={done}
        className={cn(
          'mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-all duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500',
          done
            ? 'border-indigo-600 bg-indigo-600 text-white'
            : 'border-zinc-300 hover:border-indigo-500 dark:border-zinc-700',
        )}
      >
        {done && <Check size={12} strokeWidth={3} />}
      </button>

      <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
        <p
          className={cn(
            'truncate text-sm font-medium transition-colors',
            done && 'text-zinc-400 line-through dark:text-zinc-600',
          )}
        >
          {task.title}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
          {task.dueDate && (
            <>
              <span>{formatShortDate(task.dueDate)}</span>
              {!done && <span className="telemetry">{task.dueDate < today ? '[VENCIDA]' : task.dueDate === today ? '[HOY]' : '[PENDIENTE]'}</span>}
            </>
          )}
          {task.dueTime && (
            <span className="inline-flex items-center gap-1">
              <Clock size={12} />
              {task.dueTime}{task.dueEndTime ? `–${task.dueEndTime}` : ''}
            </span>
          )}
          {project && (
            <span className="inline-flex items-center gap-1">
              <Folder size={12} />
              {project.name}
            </span>
          )}
          {task.estimateMin && <span>{task.estimateMin} min</span>}
          {task.tags.map((tag) => (
            <span key={tag}>#{tag}</span>
          ))}
          <PriorityBadge priority={task.priority} />
        </div>
        {task.subtasks.length > 0 && (
          <div className="mt-2 flex items-center gap-2.5 text-xs text-zinc-500">
            <span className="tabular-nums">
              {subDone}/{task.subtasks.length} subtareas
            </span>
            <ProgressBar value={subPct} className="max-w-[120px]" />
          </div>
        )}
      </button>

      <button
        type="button"
        onClick={() => {
          if (window.confirm(`¿Eliminar la tarea «${task.title}»? Esta acción no se puede deshacer.`)) onDelete();
        }}
        aria-label="Eliminar tarea"
        className="rounded-md p-1.5 text-zinc-400 transition hover:bg-rose-950/40 hover:text-rose-500 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
      >
        <Trash2 size={15} />
      </button>
    </li>
  );
}