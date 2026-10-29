import { Pencil } from 'lucide-react';
import type { Project, Task } from '../../types';
import { projectProgress } from '../../services/projectService';
import { ProgressBar } from '../common/ProgressBar';
import { cn } from '../../lib/utils';

interface Props {
  project: Project;
  tasks: Task[];
  selected: boolean;
  onSelect: () => void;
  onEdit: () => void;
}

export function ProjectCard({ project, tasks, selected, onSelect, onEdit }: Props) {
  const { total, done, pct } = projectProgress(project.id, tasks);

  return (
    <article className={cn('card relative min-w-0 transition hover:border-zinc-300 dark:hover:border-zinc-700', selected && 'ring-2 ring-indigo-500/40')}>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="block w-full min-w-0 p-4 pr-12 text-left sm:p-5 sm:pr-14"
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
          <h3 className="min-w-0 flex-1 break-words font-semibold">{project.name}</h3>
        </div>
        {project.description && <p className="mt-1.5 line-clamp-2 break-words text-sm text-zinc-500">{project.description}</p>}
        <div className="mt-4 flex items-center justify-between gap-2 text-xs text-zinc-500">
          <span className="tabular-nums">{done}/{total} tareas</span>
          <span className="tabular-nums">{Math.round(pct)}%</span>
        </div>
        <ProgressBar value={pct} className="mt-2" />
      </button>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Editar proyecto ${project.name}`}
        className="absolute right-3 top-3 rounded-md p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
      >
        <Pencil size={14} />
      </button>
    </article>
  );
}