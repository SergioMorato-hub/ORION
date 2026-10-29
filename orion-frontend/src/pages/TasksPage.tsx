import { useState } from 'react';
import { CheckCircle2, Plus, Search } from 'lucide-react';
import { useTasks } from '../hooks/useTasks';
import { useOpenNewTask } from '../components/layout/AppShell';
import { taskService } from '../services/taskService';
import { observeMutation } from '../store/uiStore';
import { TaskItem } from '../components/tasks/TaskItem';
import { TaskForm } from '../components/tasks/TaskForm';
import { EmptyState } from '../components/common/EmptyState';
import { todayISO } from '../lib/date';
import { compareTasks, matchesFilter, matchesQuery, type FilterId } from '../lib/tasks';
import type { Task } from '../types';

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'hoy', label: 'Hoy' },
  { id: 'proximas', label: 'Próximas' },
  { id: 'vencidas', label: 'Vencidas' },
  { id: 'completadas', label: 'Completadas' },
  { id: 'todas', label: 'Todas' },
];

export function TasksPage() {
  const tasks = useTasks();
  const openNewTask = useOpenNewTask();
  const [filter, setFilter] = useState<FilterId>('hoy');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Task | null>(null);

  const projects = taskService.projects();
  const today = todayISO();
  const visible = tasks
    .filter((t) => matchesFilter(t, filter, today) && matchesQuery(t, query))
    .sort(compareTasks);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tareas</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {visible.length} {visible.length === 1 ? 'tarea' : 'tareas'}
          </p>
        </div>
        <button type="button" onClick={openNewTask} className="btn-primary">
          <Plus size={16} />
          Nueva tarea
        </button>
      </header>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Filtros" className="flex gap-1 overflow-x-auto rounded-xl bg-zinc-200/60 p-1 dark:bg-zinc-900">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                filter === f.id
                  ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative sm:w-64">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar tareas"
            aria-label="Buscar tareas"
            className="w-full rounded-lg border border-zinc-200 bg-white py-2 pl-9 pr-3 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-800 dark:bg-zinc-900"
          />
        </div>
      </div>

      <section className="card p-2">
        {visible.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="No hay tareas aquí"
            description="Cambia el filtro o crea una nueva tarea."
          />
        ) : (
          <ul className="space-y-0.5">
            {visible.map((task) => (
              <TaskItem
                key={task.id}
                task={task}
                project={projects.find((p) => p.id === task.projectId)}
                onToggle={() => observeMutation(taskService.toggleComplete(task.id))}
                onEdit={() => setEditing(task)}
                onDelete={() => observeMutation(taskService.remove(task.id))}
              />
            ))}
          </ul>
        )}
      </section>

      {editing && <TaskForm task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}