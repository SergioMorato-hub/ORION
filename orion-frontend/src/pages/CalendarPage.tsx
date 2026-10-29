import { useState } from 'react';
import { useAuth } from '../app/AuthProvider';
import { Modal } from '../components/common/Modal';
import { CalendarView } from '../components/calendar/CalendarView';
import { TaskForm } from '../components/tasks/TaskForm';
import { useDb } from '../hooks/useDb';
import { compareTasks } from '../lib/tasks';
import type { Task } from '../types';

export function CalendarPage() {
  const { tasks, projects } = useDb();
  const { user } = useAuth();
  const timezone = user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const [month, setMonth] = useState(() => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: 'numeric',
    }).formatToParts(new Date()).reduce<Record<string, string>>((result, part) => {
      if (part.type !== 'literal') result[part.type] = part.value;
      return result;
    }, {});
    return new Date(Number(parts.year), Number(parts.month) - 1, 1);
  });
  const [editing, setEditing] = useState<{ task?: Task; date?: string } | null>(null);
  const [inspectingDate, setInspectingDate] = useState<string | null>(null);
  const inspectedTasks = tasks
    .filter((task) => task.dueDate === inspectingDate && task.status !== 'archived')
    .sort(compareTasks);
  const inspectedDateLabel = inspectingDate
    ? new Intl.DateTimeFormat('es-ES', { timeZone: timezone, dateStyle: 'full' })
      .format(new Date(`${inspectingDate}T12:00:00`))
    : '';

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Agenda</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Selecciona un día para programar una tarea o una tarea para editarla.</p>
      </header>

      <CalendarView
        month={month}
        tasks={tasks}
        timezone={timezone}
        onMonthChange={setMonth}
        onDayClick={(date) => setEditing({ date })}
        onOverflowClick={setInspectingDate}
        onTaskClick={(task) => setEditing({ task })}
      />

      {inspectingDate && (
        <Modal title={inspectedDateLabel} onClose={() => setInspectingDate(null)}>
          <ul className="space-y-2">
            {inspectedTasks.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  onClick={() => {
                    setInspectingDate(null);
                    setEditing({ task });
                  }}
                  className="w-full rounded-xl border border-zinc-200 p-3 text-left transition hover:border-indigo-400 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60"
                >
                  <span className="flex items-start justify-between gap-3">
                    <span>
                      <span className={`block font-medium ${task.status === 'completed' ? 'text-zinc-500 line-through' : ''}`}>
                        {task.title}
                      </span>
                      <span className="mt-1 block text-xs text-zinc-500">
                        {task.dueTime ? `${task.dueTime}${task.dueEndTime ? `–${task.dueEndTime}` : ''}` : 'Todo el día'}
                        {task.projectId && projects.find((project) => project.id === task.projectId)
                          ? ` · ${projects.find((project) => project.id === task.projectId)?.name}`
                          : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-zinc-500">
                      {task.status === 'completed' ? 'Completada' : task.priority === 'urgent' ? 'Urgente' : task.priority === 'high' ? 'Prioritaria' : 'Pendiente'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {editing && (
        <TaskForm task={editing.task} initialDate={editing.date} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}