import { useState } from 'react';
import { FolderKanban, Plus } from 'lucide-react';
import { useDb } from '../hooks/useDb';
import { ProjectCard } from '../components/projects/ProjectCard';
import { ProjectForm } from '../components/projects/ProjectForm';
import { TaskItem } from '../components/tasks/TaskItem';
import { TaskForm } from '../components/tasks/TaskForm';
import { EmptyState } from '../components/common/EmptyState';
import { taskService } from '../services/taskService';
import { observeMutation } from '../store/uiStore';
import { compareTasks } from '../lib/tasks';
import type { Project, Task } from '../types';

export function ProjectsPage() {
  const { projects, tasks } = useDb();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const selected = projects.find((p) => p.id === selectedId) ?? null;
  const selectedTasks: Task[] = selected
    ? tasks.filter((t) => t.projectId === selected.id && t.status !== 'archived').sort(compareTasks)
    : [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Proyectos</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">{projects.length} proyectos</p>
        </div>
        <button type="button" onClick={() => setEditing('new')} className="btn-primary">
          <Plus size={16} />
          Nuevo proyecto
        </button>
      </header>

      {projects.length === 0 ? (
        <EmptyState icon={FolderKanban} title="Sin proyectos" description="Agrupa tareas en proyectos para ver su progreso." />
      ) : (
        <div className="project-grid gap-4">
          {projects.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              tasks={tasks}
              selected={p.id === selectedId}
              onSelect={() => setSelectedId(p.id === selectedId ? null : p.id)}
              onEdit={() => setEditing(p)}
            />
          ))}
        </div>
      )}

      {selected && (
        <section className="card p-2">
          <h2 className="px-3 pb-2 pt-2 font-semibold">{selected.name}</h2>
          {selectedTasks.length === 0 ? (
            <p className="px-3 pb-3 text-sm text-zinc-500">Este proyecto no tiene tareas todavía.</p>
          ) : (
            <ul className="space-y-0.5">
              {selectedTasks.map((task) => (
                <TaskItem
                  key={task.id}
                  task={task}
                  project={selected}
                  onToggle={() => observeMutation(taskService.toggleComplete(task.id))}
                  onEdit={() => setEditingTask(task)}
                  onDelete={() => observeMutation(taskService.remove(task.id))}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {editing && (
        <ProjectForm project={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
      )}
      {editingTask && <TaskForm task={editingTask} onClose={() => setEditingTask(null)} />}
    </div>
  );
}