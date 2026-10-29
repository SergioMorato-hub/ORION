import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, CalendarClock, Check, Circle, Clock3, Flag, GripVertical, LayoutGrid, ListTodo, Maximize2, Minimize2, Plus, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../app/AuthProvider';
import { AssistantChat } from '../components/assistant/AssistantChat';
import { EmptyState } from '../components/common/EmptyState';
import { HabitsToday } from '../components/habits/HabitsToday';
import { useOpenNewTask } from '../components/layout/AppShell';
import { useDb } from '../hooks/useDb';
import { useTasks } from '../hooks/useTasks';
import { compareTasks } from '../lib/tasks';
import { ApiError, authApi, type DashboardLayout, type DashboardWidgetId } from '../services/authApi';
import { projectProgress } from '../services/projectService';
import { taskService } from '../services/taskService';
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
  order: ['pepper', 'habits', 'agenda', 'tasks', 'projects', 'priorities', 'weekly'],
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

export function DashboardPage() {
  const { user } = useAuth();
  const openNewTask = useOpenNewTask();
  const { projects } = useDb();
  const tasks = useTasks();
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
  const timezone = user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = dateInZone(now, timezone);
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const openTasks = tasks.filter((task) => task.status !== 'completed' && task.status !== 'archived');
  const todayTasks = tasks.filter((task) => task.dueDate === today && task.status !== 'archived').sort(compareTasks);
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
  const nowPosition = (Number(hours) * 60 + Number(minutes)) / 1440 * 100;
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
        <div aria-label={`Línea de tiempo de hoy. Ahora son las ${currentTime}.`} className="relative mb-4 h-9">
          <div className="absolute inset-x-0 top-4 h-px bg-[var(--border-strong)]" />
          {[0, 6, 12, 18, 24].map((hour) => (
            <span key={hour} className="absolute top-0 h-9 border-l border-[var(--border)]" style={{ left: `${hour / 24 * 100}%` }}>
              <span className="ml-1 text-[9px] text-[var(--text-dim)]">{String(hour).padStart(2, '0')}</span>
            </span>
          ))}
          {todayTasks.filter((task) => task.dueTime).map((task) => {
            const [taskHour = '0', taskMinute = '0'] = (task.dueTime ?? '').split(':');
            const position = (Number(taskHour) * 60 + Number(taskMinute)) / 1440 * 100;
            return (
              <span
                key={task.id}
                title={`${task.dueTime} · ${task.title}`}
                aria-label={`${task.dueTime} ${task.title}`}
                className={`agenda-event-dot agenda-event-dot--${task.priority} ${task.status === 'completed' ? 'is-completed' : ''} absolute top-[13px] z-[1] h-2 w-2 -translate-x-1/2 rounded-full border border-[var(--bg)]`}
                style={{ left: `${position}%` }}
              />
            );
          })}
          <span
            aria-hidden="true"
            className="agenda-now absolute top-2 z-[2] h-5 border-l border-[var(--accent)] after:absolute after:-left-[3px] after:top-0 after:h-1.5 after:w-1.5 after:rounded-full after:bg-[var(--accent)]"
            style={{ left: `${nowPosition}%` }}
          />
        </div>
        {todayTasks.length === 0 ? (
          <div className="grid min-h-40 place-items-center">
            <EmptyState icon={CalendarClock} title="Sin tareas programadas" description="Cuando añadas tareas para hoy, aparecerán aquí." />
          </div>
        ) : (
          <>
            <ul className="max-h-64 min-h-0 divide-y divide-[var(--border)] overflow-y-auto">
              {todayTasks.map((task) => {
                const project = projectFor(task.projectId);
                return (
                  <li key={task.id} className="flex items-center gap-3 py-3">
                    <div className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-[var(--text-dim)]">
                      {task.dueTime ?? '— —'}
                    </div>
                    <span className={`agenda-event-dot agenda-event-dot--${task.priority} h-2 w-2 shrink-0 rounded-full ${task.status === 'completed' ? 'is-completed' : ''}`} />
                    <div className={`min-w-0 flex-1 ${task.status === 'completed' ? 'opacity-60' : ''}`}>
                      <p className="truncate text-sm font-medium">
                        {task.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-dim)]">{project?.name ?? 'Sin proyecto'}</p>
                    </div>
                    {task.dueEndTime && <span className="hidden text-xs text-[var(--text-dim)] sm:inline">hasta {task.dueEndTime}</span>}
                    <button
                      type="button"
                      onClick={() => observeMutation(taskService.toggleComplete(task.id))}
                      aria-label={task.status === 'completed' ? `Reabrir ${task.title}` : `Completar ${task.title}`}
                      aria-pressed={task.status === 'completed'}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-dim)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      {task.status === 'completed' ? <Check size={16} /> : <Circle size={16} />}
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 flex items-center gap-2 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-dim)]">
              <Clock3 size={13} />
              {completedCount} de {todayTasks.length} tareas completadas
            </p>
          </>
        )}
      </section>
    ),
    habits: <HabitsToday />,
    pepper: <AssistantChat embedded />,
    priorities: (
      <section className="card h-full p-5">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Prioridades</h2>
          <Flag size={16} className="text-[var(--accent)]" />
        </header>
        {priorities.length === 0 ? (
          <p className="text-sm text-[var(--text-dim)]">No hay tareas urgentes o de prioridad alta.</p>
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
          <p className="text-sm text-[var(--text-dim)]">Aún no hay proyectos activos.</p>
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
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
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

      <section aria-label="Resumen de hoy" className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="metric-card card p-3 sm:p-4">
          <p className="telemetry">Hoy</p>
          <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{todayTasks.length}</p>
          <p className="text-xs text-[var(--text-dim)]">programadas</p>
        </div>
        <div className={`metric-card card p-3 sm:p-4 ${overdueCount > 0 ? 'metric-card--overdue' : ''}`}>
          <p className="telemetry">Vencidas</p>
          <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{overdueCount}</p>
          <Link to="/tareas" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline">
            Revisar <ArrowRight size={13} />
          </Link>
        </div>
        <div className="metric-card card p-3 sm:p-4">
          <p className="telemetry">Pendientes</p>
          <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{openTasks.length}</p>
          <Link to="/tareas" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--text-dim)] hover:text-[var(--accent)]">
            Ver tareas <ArrowRight size={13} />
          </Link>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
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
              onClick={() => updateDashboardLayout(() => ({
                ...DEFAULT_LAYOUT,
                order: [...DEFAULT_LAYOUT.order],
                sizes: { ...DEFAULT_LAYOUT.sizes },
              }))}
              className="btn-ghost"
            >
              <RotateCcw size={14} />
              Restablecer panel
            </button>
          </div>
        ) : <span />}
        <span role="status" aria-live="polite" className="text-xs text-[var(--text-dim)]">
          {layoutLoading ? 'Cargando personalización…' : layoutSaveState === 'saving' ? 'Guardando cambios…' : layoutSaveState === 'saved' ? 'Cambios guardados en tu cuenta' : ''}
        </span>
      </div>
      {layoutError && <p role="alert" className="text-sm text-[var(--err)]">{layoutError}</p>}

      <div className={`dashboard-grid grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(290px,0.85fr)] ${layout.iosStyle ? 'dashboard-grid--ios' : ''}`}>
        {layout.order.map((widgetId, index) => (
          <div
            key={widgetId}
            data-widget-id={widgetId}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
            }}
            onDrop={(event) => handleWidgetDrop(event, widgetId)}
            onDragEnd={() => setDraggingWidget(null)}
            className={`dashboard-widget min-w-0 ${layout.sizes[widgetId] === 'wide' ? 'lg:col-span-2' : ''} ${draggingWidget === widgetId ? 'dashboard-widget--dragging' : ''}`}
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
    </div>
  );
}
