import { useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { useAuth } from '../app/AuthProvider';
import { CalendarWorkspace } from '../components/calendar/CalendarWorkspace';
import { CalendarIcsImportDialog } from '../components/calendar/CalendarIcsImportDialog';
import { TaskForm } from '../components/tasks/TaskForm';
import { useDb } from '../hooks/useDb';
import { authApi } from '../services/authApi';
import { localDateTimeToIso } from '../services/workspaceMapping';
import { toast } from '../store/uiStore';
import type { Task } from '../types';

function dateOffset(date: string, days: number) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10);
}

async function warnAboutTaskConflict(task: Task, timezone: string) {
  if (!task.dueDate || !task.dueTime) return;
  try {
    const startAt = localDateTimeToIso(task.dueDate, task.dueTime, timezone);
    if (!startAt) return;
    let endAt = task.dueEndTime
      ? localDateTimeToIso(
        task.dueEndTime <= task.dueTime ? dateOffset(task.dueDate, 1) : task.dueDate,
        task.dueEndTime,
        timezone,
      )
      : null;
    if (!endAt && task.estimateMin) {
      endAt = new Date(new Date(startAt).getTime() + task.estimateMin * 60_000).toISOString();
    }
    if (!endAt) return;
    const from = localDateTimeToIso(dateOffset(task.dueDate, -1), '00:00', timezone);
    const to = localDateTimeToIso(dateOffset(task.dueDate, 2), '00:00', timezone);
    if (!from || !to) return;
    const result = await authApi.listCalendarConflicts(from, to);
    const conflict = result.conflicts.find((item) =>
      (item.first.kind === 'task' && item.first.id === task.id) ||
      (item.second.kind === 'task' && item.second.id === task.id),
    );
    if (conflict) {
      const taskIsFirst = conflict.first.kind === 'task' && conflict.first.id === task.id;
      const partner = taskIsFirst ? conflict.second.title : conflict.first.title;
      toast(`Aviso: «${task.title}» se solapa con «${partner}».`, 'info');
    }
  } catch (error) {
    toast(error instanceof Error ? error.message : 'No se pudieron comprobar los conflictos.', 'error');
  }
}

export function CalendarPage() {
  const { tasks, projects } = useDb();
  const { user } = useAuth();
  const timezone = user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const [editing, setEditing] = useState<{ task?: Task; date?: string; time?: string; endTime?: string } | null>(null);
  const [icsImportOpen, setIcsImportOpen] = useState(false);
  const [eventRefreshKey, setEventRefreshKey] = useState(0);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agenda</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Tu tiempo, organizado por día, semana, mes o agenda.</p>
        </div>
        <button
          type="button"
          onClick={() => setIcsImportOpen(true)}
          aria-label="Importar un calendario ICS a la agenda ORION"
          className="group inline-flex items-center gap-3 rounded-xl border border-[var(--accent-glow)] bg-[var(--accent-dim)] px-3 py-2 text-left shadow-sm transition-colors hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)]"
        >
          <span className="grid size-9 place-items-center rounded-lg bg-[var(--accent)] text-[var(--bg)] transition-transform group-hover:scale-105 motion-reduce:transition-none">
            <CalendarPlus size={18} aria-hidden="true" />
          </span>
          <span className="flex flex-col">
            <span className="text-sm font-semibold leading-tight text-[var(--text)]">Importar calendario</span>
            <span className="mt-0.5 text-[0.68rem] font-medium tracking-wide text-[var(--text-muted)]">ARCHIVO .ICS</span>
          </span>
        </button>
      </header>

      <CalendarWorkspace
        tasks={tasks}
        projects={projects}
        timezone={timezone}
        eventRefreshKey={eventRefreshKey}
        onCreateTask={(date, time, endTime) => setEditing({ date, time, endTime })}
        onTaskClick={(task) => setEditing({ task })}
        onEditTask={(task) => setEditing({ task })}
      />

      {icsImportOpen && (
        <CalendarIcsImportDialog
          userId={user?.id ?? ''}
          onClose={() => setIcsImportOpen(false)}
          onImported={() => setEventRefreshKey((key) => key + 1)}
        />
      )}

      {editing && (
        <TaskForm
          task={editing.task}
          initialDate={editing.date}
          initialTime={editing.time}
          initialEndTime={editing.endTime}
          sidePanel={Boolean(editing.task)}
          onSaved={(task) => { void warnAboutTaskConflict(task, timezone); }}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}