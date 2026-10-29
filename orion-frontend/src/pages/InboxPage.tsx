import { useState } from 'react';
import { Archive, Inbox, Pencil, Trash2 } from 'lucide-react';
import { useDb } from '../hooks/useDb';
import { taskService } from '../services/taskService';
import { observeMutation } from '../store/uiStore';
import { TaskForm } from '../components/tasks/TaskForm';
import { EmptyState } from '../components/common/EmptyState';
import type { Priority, Task } from '../types';

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'low', label: 'Baja' },
  { value: 'medium', label: 'Media' },
  { value: 'high', label: 'Alta' },
  { value: 'urgent', label: 'Urgente' },
];

export function InboxPage() {
  const { tasks, projects } = useDb();
  const [editing, setEditing] = useState<Task | null>(null);
  const items = tasks.filter(
    (t) => t.projectId === null && (t.status === 'todo' || t.status === 'in_progress'),
  );

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Bandeja de entrada</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {items.length} {items.length === 1 ? 'elemento por procesar' : 'elementos por procesar'}
        </p>
      </header>

      {items.length === 0 ? (
        <EmptyState icon={Inbox} title="Bandeja vacía" description="Todo está procesado. Buen trabajo." />
      ) : (
        <ul className="card divide-y divide-zinc-200/80 p-0 dark:divide-zinc-800">
          {items.map((task) => (
            <li key={task.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <p className="min-w-0 flex-1 break-words text-sm font-medium">{task.title}</p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Asignar proyecto"
                  value={task.projectId ?? ''}
                  onChange={(e) => observeMutation(taskService.patch(task.id, { projectId: e.target.value || null }))}
                  className="input !w-auto !py-1.5"
                >
                  <option value="">Sin proyecto</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <input
                  type="date"
                  aria-label="Asignar fecha"
                  value={task.dueDate ?? ''}
                  onChange={(e) => observeMutation(taskService.patch(task.id, { dueDate: e.target.value || null }))}
                  className="input !w-auto !py-1.5"
                />
                <select
                  aria-label="Asignar prioridad"
                  value={task.priority}
                  onChange={(e) => observeMutation(taskService.patch(task.id, { priority: e.target.value as Priority }))}
                  className="input !w-auto !py-1.5"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
                <button type="button" onClick={() => setEditing(task)} aria-label="Editar" className="btn-icon">
                  <Pencil size={15} />
                </button>
                <button type="button" onClick={() => observeMutation(taskService.archive(task.id))} aria-label="Archivar" className="btn-icon">
                  <Archive size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`¿Eliminar la tarea «${task.title}»? Esta acción no se puede deshacer.`)) {
                      observeMutation(taskService.remove(task.id));
                    }
                  }}
                  aria-label={`Eliminar ${task.title}`}
                  className="btn-icon text-[var(--text-dim)] hover:text-[var(--err)]"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && <TaskForm task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}