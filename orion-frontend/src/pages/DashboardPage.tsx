import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, CalendarClock, Check, Circle, Clock3, Flag, GripVertical, LayoutGrid, ListTodo, LoaderCircle, Maximize2, Minimize2, Plus, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../app/AuthProvider';
import { EmptyState } from '../components/common/EmptyState';
import { PepperReactor } from '../components/common/PepperReactor';
import { HabitsToday } from '../components/habits/HabitsToday';
import { useOpenNewTask } from '../components/layout/AppShell';
import { useDb } from '../hooks/useDb';
import { useTasks } from '../hooks/useTasks';
import { useWorkspaceSyncState } from '../hooks/useWorkspaceSyncState';
import { compareTasks } from '../lib/tasks';
import { ApiError, authApi, type CalendarEventResource, type DashboardLayout, type DashboardWidgetId } from '../services/authApi';
import { projectProgress } from '../services/projectService';
import { taskService } from '../services/taskService';
import { localDateTimeToIso } from '../services/workspaceMapping';
import { observeMutation } from '../store/uiStore';
import type { Priority } from '../types';

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  agenda: 'Agenda de hoy',
  habits: 'Hábitos de hoy',
  pepper: 'Pepper',
  priorities: 'Prioridades',
  tasks: 'Tareas pendientes',
  projects: 'Proyectos activos',
  weekly: 'Observatorio semanal',
};
const DEFAULT_LAYOUT: DashboardLayout = {
  order: ['agenda', 'pepper', 'habits', 'tasks', 'projects', 'priorities', 'weekly'],
  sizes: {
    agenda: 'normal',
    habits: 'normal',
    pepper: 'normal',
    priorities: 'normal',
    tasks: 'normal',
    projects: 'normal',
    weekly: 'normal',
  },
  iosStyle: false,
};

function moveWidget(order: DashboardWidgetId[], source: DashboardWidgetId, target: DashboardWidgetId) {
  const next = [...order];
  const sourceIndex = next.indexOf(source);
  const targetIndex = next.indexOf(target);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return order;
  next.splice(sourceIndex, 1);
  next.splice(targetIndex, 0, source);
  return next;
}

function dateInZone(value: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const date = { year: '', month: '', day: '' };
  for (const part of parts) {
    if (part.type === 'year' || part.type === 'month' || part.type === 'day') date[part.type] = part.value;
  }
  return date;
}

function dateOffset(date: string, offset: number) {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year!, month! - 1, day! + offset));
  return next.toISOString().slice(0, 10);
}

export function DashboardPage() {
  const { user } = useAuth();
  const openNewTask = useOpenNewTask();
  const { projects, habits, goals, habitLogs } = useDb();
  const tasks = useTasks();
  const workspaceSyncState = useWorkspaceSyncState();
  const [layout, setLayout] = useState<DashboardLayout>(DEFAULT_LAYOUT);
  const [layoutLoading, setLayoutLoading] = useState(true);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [layoutSaveState, setLayoutSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [customizing, setCustomizing] = useState(false);
  const [draggingWidget, setDraggingWidget] = useState<DashboardWidgetId | null>(null);
  const layoutRef = useRef(layout);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const layoutRevisionRef = useRef(0);
  const [now, setNow] = useState(() => new Date());
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventResource[]>([]);
  const [calendarEventsLoading, setCalendarEventsLoading] = useState(true);
  const [calendarEventsError, setCalendarEventsError] = useState<string | null>(null);
  const timezone = user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = dateInZone(now, timezone);
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const openTasks = tasks.filter((task) => task.status !== 'completed' && task.status !== 'archived');
  const todayTasks = tasks.filter((task) => task.dueDate === today && task.status !== 'archived').sort(compareTasks);
  const activeHabits = habits.filter((habit) => habit.startDate <= today && habit.frequency === 'daily');
  const activeHabitIds = new Set(activeHabits.map((habit) => habit.id));
  const activeHabitsToday = activeHabits.length;
  const completedHabitsToday = new Set(habitLogs
    .filter((log) => log.date === today && activeHabitIds.has(log.habitId))
    .map((log) => log.habitId)).size;
  const overdueCount = openTasks.filter((task) => task.dueDate !== null && task.dueDate < today).length;
  const priorities = openTasks
    .filter((task) => task.priority === 'urgent' || task.priority === 'high')
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || compareTasks(a, b));
  const activeProjects = projects.filter((project) => project.status === 'active');
  const completedCount = todayTasks.filter((task) => task.status === 'completed').length;
  const currentTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const [hours = '0', minutes = '0'] = currentTime.split(':');
  const minuteNow = Number(hours) * 60 + Number(minutes);
  const completedPerDay = new Map<string, number>();
  for (const task of tasks) {
    if (task.status !== 'completed' || !task.completedAt) continue;
    const completedDate = dateInZone(new Date(task.completedAt), timezone);
    const iso = `${completedDate.year}-${completedDate.month}-${completedDate.day}`;
    completedPerDay.set(iso, (completedPerDay.get(iso) ?? 0) + 1);
  }
  const week = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(`${today}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() - (6 - index));
    const iso = day.toISOString().slice(0, 10);
    const label = new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', weekday: 'narrow' }).format(day);
    const count = completedPerDay.get(iso) ?? 0;
    return { iso, label, count, current: iso === today };
  });
  const weekMax = Math.max(1, ...week.map((day) => day.count));
  const weekCompletedTotal = week.reduce((total, day) => total + day.count, 0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    setCalendarEventsLoading(true);
    setCalendarEventsError(null);
    setCalendarEvents([]);
    if (!user) {
      setCalendarEvents([]);
      setCalendarEventsLoading(false);
      return () => {
        active = false;
      };
    }

    try {
      const from = localDateTimeToIso(today, '00:00', timezone);
      const to = localDateTimeToIso(dateOffset(today, 1), '00:00', timezone);
      if (!from || !to) throw new Error('No se pudo calcular el rango local de la agenda.');
      void authApi.listCalendarEvents(from, to)
        .then((events) => {
          if (active) setCalendarEvents(events);
        })
        .catch((reason: unknown) => {
          if (!active) return;
          setCalendarEventsError(reason instanceof Error ? reason.message : 'No se pudieron cargar los eventos de hoy.');
        })
        .finally(() => {
          if (active) setCalendarEventsLoading(false);
        });
    } catch (reason) {
      setCalendarEventsError(reason instanceof Error ? reason.message : 'No se pudo calcular el día de la agenda.');
      setCalendarEventsLoading(false);
    }
    return () => {
      active = false;
    };
  }, [today, timezone, user?.id]);

  useEffect(() => {
    let active = true;
    const revision = ++layoutRevisionRef.current;
    setLayoutLoading(true);
    setLayoutError(null);
    setLayoutSaveState('idle');
    authApi.dashboardLayout()
      .then((remoteLayout) => {
        if (!active) return;
        layoutRef.current = remoteLayout;
        setLayout(remoteLayout);
      })
      .catch((reason: unknown) => {
        if (!active || layoutRevisionRef.current !== revision) return;
        setLayoutError(reason instanceof ApiError ? reason.message : 'No se pudo cargar la distribución del panel.');
      })
      .finally(() => {
        if (active) setLayoutLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  function saveDashboardLayout(next: DashboardLayout) {
    const revision = ++layoutRevisionRef.current;
    setLayoutSaveState('saving');
    setLayoutError(null);
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const savedLayout = await authApi.saveDashboardLayout(next);
        if (layoutRevisionRef.current !== revision) return;
        layoutRef.current = savedLayout;
        setLayout(savedLayout);
        setLayoutSaveState('saved');
      })
      .catch((reason: unknown) => {
        if (layoutRevisionRef.current !== revision) return;
        setLayoutError(reason instanceof ApiError ? reason.message : 'No se pudieron guardar los cambios del panel.');
        setLayoutSaveState('idle');
      });
  }

  function updateDashboardLayout(update: (current: DashboardLayout) => DashboardLayout) {
    const next = update(layoutRef.current);
    if (next === layoutRef.current) return;
    layoutRef.current = next;
    setLayout(next);
    saveDashboardLayout(next);
  }

  function handleWidgetDragStart(event: DragEvent<HTMLElement>, widgetId: DashboardWidgetId) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', widgetId);
    setDraggingWidget(widgetId);
  }

  function handleWidgetDrop(event: DragEvent<HTMLDivElement>, targetId: DashboardWidgetId) {
    event.preventDefault();
    const sourceId = event.dataTransfer.getData('text/plain') as DashboardWidgetId;
    if (!sourceId || sourceId === targetId) return;
    updateDashboardLayout((current) => {
      const nextOrder = moveWidget(current.order, sourceId, targetId);
      return nextOrder === current.order ? current : { ...current, order: nextOrder };
    });
    setDraggingWidget(null);
  }

  const projectFor = (id: string | null) => projects.find((project) => project.id === id);
  const agendaItems = [
    ...todayTasks.map((task) => {
      const startMinute = task.dueTime
        ? Number(task.dueTime.slice(0, 2)) * 60 + Number(task.dueTime.slice(3, 5))
        : null;
      const endMinute = task.dueEndTime
        ? Number(task.dueEndTime.slice(0, 2)) * 60 + Number(task.dueEndTime.slice(3, 5))
        : startMinute !== null && task.estimateMin
          ? startMinute + task.estimateMin
          : null;
      const active = task.status === 'in_progress' || (
        startMinute !== null &&
        endMinute !== null &&
        minuteNow >= startMinute &&
        minuteNow < (endMinute <= startMinute ? endMinute + 24 * 60 : endMinute)
      );
      return {
        id: `task:${task.id}`,
        kind: 'task' as const,
        task,
        title: task.title,
        time: task.dueTime ?? 'Todo el día',
        minute: startMinute ?? -1,
        detail: projectFor(task.projectId)?.name ?? 'Tarea',
        active,
        completed: task.status === 'completed',
        warning: task.priority === 'urgent' || task.priority === 'high' || (
          startMinute !== null && minuteNow > startMinute && task.status !== 'completed'
        ),
      };
    }),
    ...calendarEvents.map((event) => {
      const start = new Date(event.startAt);
      const end = new Date(event.endAt);
      const eventTime = event.allDay
        ? 'Todo el día'
        : new Intl.DateTimeFormat('es-ES', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(start);
      const parts = event.allDay ? [] : new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(start).split(':');
      return {
        id: `event:${event.id}`,
        kind: 'event' as const,
        title: event.title,
        time: eventTime,
        minute: event.allDay ? -1 : Number(parts[0] ?? 0) * 60 + Number(parts[1] ?? 0),
        detail: 'Evento de calendario',
        active: !event.allDay && start.getTime() <= now.getTime() && now.getTime() < end.getTime(),
        completed: false,
        warning: false,
      };
    }),
  ].sort((left, right) => left.minute - right.minute);

  function PulseWidget() {
    // Tareas: completadas hoy / tareas con fecha de hoy; Hábitos: hábitos diarios activos marcados hoy / activos.
    // Objetivos: progreso actual medio respecto al objetivo (limitado al 100%); Alertas: tareas vencidas / tareas abiertas.
    const taskRatio = todayTasks.length === 0 ? 0 : (completedCount / todayTasks.length) * 100;
    const habitRatio = activeHabitsToday === 0 ? 0 : (completedHabitsToday / activeHabitsToday) * 100;
    const goalRatio = goals.length === 0 ? 0 : goals.reduce(
      (total, goal) => total + Math.min(100, (goal.current / Math.max(goal.target, 1)) * 100),
      0,
    ) / goals.length;
    const alertRatio = openTasks.length === 0 ? 0 : (overdueCount / openTasks.length) * 100;
    const emptyPulse = tasks.length === 0 && habits.length === 0 && goals.length === 0;

    const metrics = [
      { key: 'tasks', label: 'Tareas', value: `${completedCount}/${todayTasks.length}`, ratio: taskRatio, tone: 'accent' },
      { key: 'habits', label: 'Hábitos', value: `${completedHabitsToday}/${activeHabitsToday}`, ratio: habitRatio, tone: 'indigo' },
      { key: 'goals', label: 'Objetivos', value: `${Math.round(goalRatio)}%`, ratio: goalRatio, tone: 'ok' },
      { key: 'alerts', label: 'Alertas', value: `${overdueCount}/${openTasks.length}`, ratio: alertRatio, tone: 'warn' },
    ];

    return (
      <section className="card p-4 sm:p-5" data-entry="pulse">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <p className="telemetry">Pulso</p>
            <h2 className="mt-1 text-lg font-semibold">Estado del día</h2>
          </div>
          <span className="rounded-full border border-[var(--border)] px-2 py-1 text-[10px] uppercase tracking-[0.2em] text-[var(--text-dim)]">Live</span>
        </div>
        {workspaceSyncState === 'loading' && (
          <p role="status" className="mb-3 flex items-center gap-2 text-sm text-[var(--text-dim)]">
            <LoaderCircle size={14} className="animate-spin" />
            Cargando datos reales…
          </p>
        )}
        {workspaceSyncState === 'error' && (
          <p role="status" className="mb-3 text-sm text-[var(--warn)]">
            No se pudieron actualizar los datos. Se muestran los datos locales disponibles.
          </p>
        )}
        {emptyPulse && workspaceSyncState === 'ready' && (
          <p className="mb-3 text-sm text-[var(--text-dim)]">
            Aún no hay datos para calcular el pulso. Al registrar tareas, hábitos u objetivos, aparecerán aquí.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-entry="meters">
          {metrics.map((metric) => (
            <div key={metric.key} className="flex min-h-[164px] flex-col items-center justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-center">
              <svg viewBox="0 0 80 80" className="h-20 w-20 -rotate-90" role="img" aria-label={`${metric.label}: ${metric.value}`}>
                <circle cx="40" cy="40" r="34" fill="none" stroke="rgb(var(--text-rgb) / 0.12)" strokeWidth="6" />
                <circle
                  className="pulse-ring-progress"
                  cx="40"
                  cy="40"
                  r="34"
                  fill="none"
                  stroke={metric.tone === 'accent' ? 'var(--accent)' : metric.tone === 'indigo' ? 'var(--accent-indigo)' : metric.tone === 'ok' ? 'var(--ok)' : 'var(--warn)'}
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={213.6}
                  strokeDashoffset={213.6 - (213.6 * Math.max(0, Math.min(100, metric.ratio))) / 100}
                />
              </svg>
              <div>
                <p className="text-xs uppercase tracking-[0.22em] text-[var(--text-dim)]">{metric.label}</p>
                <p className="mt-1 font-mono text-lg font-medium tabular-nums">{metric.value}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  const widgets: Record<DashboardWidgetId, ReactNode> = {
    agenda: (
      <section className="surface instrument-panel h-full p-5">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="telemetry">Planificación · {today}</p>
            <h2 className="mt-1 text-lg font-semibold">Agenda de hoy</h2>
          </div>
          <Link to="/calendario" className="inline-flex items-center gap-1 text-sm text-[var(--accent)] hover:underline">
            Ver agenda <ArrowRight size={14} />
          </Link>
        </header>
        {(calendarEventsLoading || workspaceSyncState === 'loading') && (
          <p role="status" className="mb-3 flex items-center gap-2 text-sm text-[var(--text-dim)]">
            <LoaderCircle size={14} className="animate-spin" />
            Cargando agenda de hoy…
          </p>
        )}
        {calendarEventsError && <p role="alert" className="mb-3 text-sm text-[var(--warn)]">{calendarEventsError}</p>}
        {workspaceSyncState === 'error' && (
          <p role="status" className="mb-3 text-sm text-[var(--warn)]">
            No se pudieron actualizar las tareas. Se muestran los datos locales disponibles.
          </p>
        )}
        {agendaItems.length === 0 && (calendarEventsLoading || workspaceSyncState === 'loading') ? (
          <div className="min-h-36" aria-hidden="true" />
        ) : agendaItems.length === 0 ? (
          <div className="dashboard-widget__empty agenda-empty-state">
            <EmptyState
              icon={CalendarClock}
              title={calendarEventsError ? 'Sin tareas locales' : 'Agenda despejada'}
              description={calendarEventsError
                ? 'No hay tareas para hoy y no se pudieron consultar los eventos del calendario.'
                : 'No hay tareas ni eventos programados para hoy.'}
            />
          </div>
        ) : (
          <>
            <ol aria-label={`Agenda vertical de hoy. Ahora son las ${currentTime}.`} className="agenda-timeline max-h-80 overflow-y-auto">
              {agendaItems.map((item) => (
                <li key={item.id} className={`agenda-timeline__item ${item.active ? 'is-active' : ''} ${item.warning ? 'is-warning' : ''} ${item.completed ? 'is-completed' : ''}`}>
                  <time className="agenda-timeline__time">{item.time}</time>
                  <span
                    className={`agenda-timeline__dot ${item.active ? 'is-active' : ''} ${item.warning ? 'is-warning' : ''} ${item.completed ? 'is-completed' : ''}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <p className="mt-0.5 truncate text-xs text-[var(--text-dim)]">
                      {item.warning && <span className="agenda-timeline__warning">Aviso · </span>}
                      {item.active ? 'En curso · ' : item.completed ? 'Completada · ' : ''}
                      {item.detail}
                    </p>
                  </div>
                  {item.kind === 'task' && (
                    <button
                      type="button"
                      onClick={() => observeMutation(taskService.toggleComplete(item.task.id))}
                      aria-label={item.completed ? `Reabrir ${item.title}` : `Completar ${item.title}`}
                      aria-pressed={item.completed}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-dim)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      {item.completed ? <Check size={16} /> : <Circle size={16} />}
                    </button>
                  )}
                </li>
              ))}
            </ol>
            <p className="mt-3 flex items-center gap-2 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-dim)]">
              <Clock3 size={13} />
              {completedCount} de {todayTasks.length} tareas completadas
            </p>
          </>
        )}
      </section>
    ),
    habits: <HabitsToday />,
    pepper: <PepperReactor />,
    priorities: (
      <section className="card h-full p-5">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Prioridades</h2>
          <Flag size={16} className="text-[var(--accent)]" />
        </header>
        {priorities.length === 0 ? (
          <p className="dashboard-widget__empty text-sm text-[var(--text-dim)]">No hay tareas urgentes o de prioridad alta.</p>
        ) : (
          <ul className="space-y-2">
            {priorities.slice(0, 4).map((task) => (
              <li key={task.id} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                <Link to="/tareas" className="line-clamp-2 text-sm hover:text-[var(--accent)]">
                  {task.title}
                </Link>
                <span className="telemetry ml-auto shrink-0">{task.priority === 'urgent' ? '[URGENTE]' : '[ALTA]'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    ),
    tasks: (
      <section className="card h-full p-5">
        <header className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Tareas pendientes</h2>
          <ListTodo size={16} className="text-[var(--accent)]" />
        </header>
        <p className="font-mono text-4xl font-medium tabular-nums">{openTasks.length}</p>
        <Link to="/tareas" className="mt-2 inline-flex items-center gap-1 text-sm text-[var(--accent)] hover:underline">
          Ver tareas <ArrowRight size={14} />
        </Link>
      </section>
    ),
    projects: (
      <section className="card h-full p-5">
        <header className="mb-3 flex items-center justify-between">
          <Link to="/proyectos" className="font-semibold hover:text-[var(--accent)]">Proyectos activos</Link>
          <Link to="/proyectos" aria-label="Ver proyectos" className="text-[var(--accent)]">
            <ArrowRight size={16} />
          </Link>
        </header>
        {activeProjects.length === 0 ? (
          <p className="dashboard-widget__empty text-sm text-[var(--text-dim)]">Aún no hay proyectos activos.</p>
        ) : (
          <ul className="space-y-3">
            {activeProjects.slice(0, 4).map((project) => {
              const progress = projectProgress(project.id, tasks);
              return (
                <li key={project.id}>
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                    <span className="min-w-0 flex-1 truncate text-sm">{project.name}</span>
                    <span className="font-mono text-[11px] text-[var(--text-dim)]">{progress.done}/{progress.total}</span>
                  </div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[rgb(var(--text-rgb)/0.08)]">
                    <div className="progress-bar-fill h-full rounded-full bg-[var(--accent)]" style={{ width: `${progress.pct}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    ),
    weekly: (
      <section className="card h-full p-5">
        <header className="mb-4 flex items-center justify-between">
          <div>
            <p className="telemetry">Actividad · últimos 7 días</p>
            <h2 className="mt-1 font-semibold">Observatorio semanal</h2>
          </div>
          <span className="telemetry">Completadas</span>
        </header>
        <div className="flex h-24 items-end justify-between gap-3" role="img" aria-label={`Tareas completadas por día: ${week.map((day) => `${day.label}: ${day.count}`).join(', ')}`}>
          {week.map((day, index) => (
            <div key={day.iso} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
              <span className="font-mono text-[10px] tabular-nums text-[var(--text-dim)]">{day.count}</span>
              <span
                className={`sparkbar w-full max-w-8 rounded-t-sm ${day.current ? 'bg-[var(--accent)]' : 'bg-[rgb(var(--text-rgb)/0.16)]'}`}
                style={{ height: `${Math.max(4, day.count / weekMax * 58)}px`, animationDelay: `${index * 60}ms` }}
              />
              <span className={`telemetry ${day.current ? 'text-[var(--accent)]' : ''}`}>{day.label}</span>
            </div>
          ))}
        </div>
        {weekCompletedTotal === 0 && (
          <p className="mt-3 text-xs text-[var(--text-dim)]">Aún no hay tareas completadas esta semana.</p>
        )}
      </section>
    ),
  };

  return (
    <div className="dashboard-page">
      <header data-dashboard-row="heading" className="dashboard-heading">
        <div className="min-w-0">
          <p className="telemetry">Centro de mando · {timezone}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {(() => {
              const hour = Number(hours);
              const greeting = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches';
              return `${greeting}${user?.name ? `, ${user.name.split(' ')[0]}` : ''}`;
            })()}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-dim)]">
            {todayTasks.length} {todayTasks.length === 1 ? 'tarea para hoy' : 'tareas para hoy'}
            {overdueCount > 0 && <span className="ml-2 text-[var(--err)]">· {overdueCount} vencida{overdueCount === 1 ? '' : 's'}</span>}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <p className="telemetry text-right">
            {new Intl.DateTimeFormat('es-ES', { timeZone: timezone, weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' }).format(now)}
            {' · '}
            {currentTime}
          </p>
          <button type="button" onClick={openNewTask} className="btn-primary shrink-0">
            <Plus size={15} />
            Nueva tarea
          </button>
          <button
            type="button"
            onClick={() => setCustomizing((current) => !current)}
            aria-pressed={customizing}
            disabled={layoutLoading}
            className="btn-ghost shrink-0"
          >
            <LayoutGrid size={15} />
            {customizing ? 'Terminar' : 'Personalizar'}
          </button>
        </div>
      </header>

      <section data-dashboard-row="metrics" aria-label="Resumen de hoy" className="dashboard-metrics">
        <div data-dashboard-card className="metric-card card">
          <p className="telemetry">Hoy</p>
          <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{todayTasks.length}</p>
          <p className="text-xs text-[var(--text-dim)]">programadas</p>
        </div>
        <div data-dashboard-card className={`metric-card card ${overdueCount > 0 ? 'metric-card--overdue' : ''}`}>
          <p className="telemetry">Vencidas</p>
          <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{overdueCount}</p>
          <Link to="/tareas" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline">
            Revisar <ArrowRight size={13} />
          </Link>
        </div>
        <div data-dashboard-card className="metric-card card">
          <p className="telemetry">Pendientes</p>
          <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{openTasks.length}</p>
          <Link to="/tareas" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--text-dim)] hover:text-[var(--accent)]">
            Ver tareas <ArrowRight size={13} />
          </Link>
        </div>
      </section>

      <div data-dashboard-row="layout" data-dashboard-layout-actions className="dashboard-layout-actions">
        {customizing ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={layout.iosStyle}
              onClick={() => updateDashboardLayout((current) => ({ ...current, iosStyle: !current.iosStyle }))}
              className="btn-ghost"
            >
              Estilo iOS {layout.iosStyle ? 'activado' : 'desactivado'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm('¿Restablecer la disposición por defecto?')) {
                  updateDashboardLayout(() => ({
                    ...DEFAULT_LAYOUT,
                    order: [...DEFAULT_LAYOUT.order],
                    sizes: { ...DEFAULT_LAYOUT.sizes },
                  }));
                }
              }}
              className="btn-ghost"
            >
              <RotateCcw size={14} />
              Restablecer disposición
            </button>
          </div>
        ) : <span />}
        <span role="status" aria-live="polite" className="text-xs text-[var(--text-dim)]">
          {layoutLoading ? 'Cargando personalización…' : layoutSaveState === 'saving' ? 'Guardando cambios…' : layoutSaveState === 'saved' ? 'Cambios guardados en tu cuenta' : ''}
        </span>
      </div>
      {layoutError && <p data-dashboard-row="layout-error" role="alert" className="text-sm text-[var(--err)]">{layoutError}</p>}

      <div className={`dashboard-grid ${layout.iosStyle ? 'dashboard-grid--ios' : ''}`}>
        {layout.order.map((widgetId, index) => (
          <div
            key={widgetId}
            data-widget-id={widgetId}
            data-widget-size={layout.sizes[widgetId]}
            data-dashboard-row={['agenda', 'pepper', 'habits'].includes(widgetId) ? 'primary' : ['tasks', 'projects', 'priorities'].includes(widgetId) ? 'secondary' : 'weekly'}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
            }}
            onDrop={(event) => handleWidgetDrop(event, widgetId)}
            onDragEnd={() => setDraggingWidget(null)}
            className={`dashboard-widget ${draggingWidget === widgetId ? 'dashboard-widget--dragging' : ''}`}
          >
            {customizing && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5">
                <button
                  type="button"
                  data-widget-drag-handle
                  draggable={customizing}
                  onDragStart={(event) => handleWidgetDragStart(event, widgetId)}
                  aria-label={`Arrastrar ${WIDGET_LABELS[widgetId]}`}
                  title="Arrastrar para mover"
                  className="btn-icon cursor-grab touch-none"
                >
                  <GripVertical size={16} />
                </button>
                <span className="mr-auto px-1 text-xs font-medium">{WIDGET_LABELS[widgetId]}</span>
                <button
                  type="button"
                  onClick={() => updateDashboardLayout((current) => ({
                    ...current,
                    sizes: { ...current.sizes, [widgetId]: current.sizes[widgetId] === 'wide' ? 'normal' : 'wide' },
                  }))}
                  aria-label={`${layout.sizes[widgetId] === 'wide' ? 'Reducir' : 'Ampliar'} ${WIDGET_LABELS[widgetId]}`}
                  title={layout.sizes[widgetId] === 'wide' ? 'Reducir ancho' : 'Ampliar a todo el ancho'}
                  className="btn-icon"
                >
                  {layout.sizes[widgetId] === 'wide' ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() => updateDashboardLayout((current) => ({
                    ...current,
                    order: moveWidget(current.order, widgetId, current.order[index - 1]!),
                  }))}
                  aria-label={`Mover ${WIDGET_LABELS[widgetId]} arriba`}
                  title="Mover arriba"
                  className="btn-icon"
                >
                  <ArrowUp size={15} />
                </button>
                <button
                  type="button"
                  disabled={index === layout.order.length - 1}
                  onClick={() => updateDashboardLayout((current) => ({
                    ...current,
                    order: moveWidget(current.order, widgetId, current.order[index + 1]!),
                  }))}
                  aria-label={`Mover ${WIDGET_LABELS[widgetId]} abajo`}
                  title="Mover abajo"
                  className="btn-icon"
                >
                  <ArrowDown size={15} />
                </button>
              </div>
            )}
            {widgets[widgetId]}
          </div>
        ))}
      </div>
      <PulseWidget />
    </div>
  );
}
