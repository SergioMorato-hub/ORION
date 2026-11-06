import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  List,
  X,
} from 'lucide-react';
import type { CalendarConflictResource, CalendarEventResource } from '../../services/authApi';
import type { CalendarEventUpdate } from '../../services/authApi';
import { authApi } from '../../services/authApi';
import { CalendarEventEditor } from './CalendarEventEditor';
import { localDateTimeToIso } from '../../services/workspaceMapping';
import { taskService } from '../../services/taskService';
import { toast } from '../../store/uiStore';
import type { Project, Task } from '../../types';
import { calendarMinuteOfDay, calendarMinuteOffset, resizeCalendarSchedule, shiftCalendarSchedule, snapToQuarterHour } from '../../lib/calendar-interactions';
import { cn } from '../../lib/utils';

type CalendarMode = 'day' | 'week' | 'month' | 'agenda';
type QuickTaskClick = (task: Task, anchor: DOMRect) => void;
type CalendarItem =
  | { kind: 'task'; id: string; title: string; startAt: Date | null; endAt: Date | null; task: Task; allDay: boolean }
  | { kind: 'event'; id: string; title: string; startAt: Date; endAt: Date; event: CalendarEventResource; allDay: boolean };
type DisplayItem = CalendarItem & { startMinute: number; endMinute: number; date: string };

interface Props {
  tasks: Task[];
  projects: Project[];
  timezone: string;
  eventRefreshKey?: number;
  onCreateTask: (date: string, time?: string, endTime?: string) => void;
  onTaskClick: (task: Task) => void;
  onEditTask: (task: Task) => void;
}

const MODES: Array<{ value: CalendarMode; label: string }> = [
  { value: 'day', label: 'Día' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mes' },
  { value: 'agenda', label: 'Agenda' },
];

function dateInTimezone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dateAtOffset(date: string, offset: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const result = new Date(Date.UTC(year!, month! - 1, day! + offset));
  return result.toISOString().slice(0, 10);
}

function weekday(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay();
}

function startOfWeek(date: string, mondayFirst: boolean): string {
  const day = weekday(date);
  const offset = mondayFirst ? (day + 6) % 7 : day;
  return dateAtOffset(date, -offset);
}

function datesBetween(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => dateAtOffset(start, index));
}

function timeOnDate(date: string, time: string, timezone: string): Date {
  const value = localDateTimeToIso(date, time, timezone);
  if (!value) throw new Error(`No se pudo interpretar ${date} ${time} en ${timezone}.`);
  return new Date(value);
}

function rangeForDates(start: string, endExclusive: string, timezone: string) {
  return {
    from: timeOnDate(start, '00:00', timezone).toISOString(),
    to: timeOnDate(endExclusive, '00:00', timezone).toISOString(),
  };
}

function localTime(date: Date, timezone: string): { date: string; hour: number; minute: number; minuteOfDay: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute,
    minuteOfDay: calendarMinuteOfDay(hour, minute),
  };
}

function displayLabel(date: string, timezone: string, options: Intl.DateTimeFormatOptions): string {
  const value = new Date(`${date}T12:00:00.000Z`);
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', ...options }).format(value);
}

function itemOccursOnDate(item: CalendarItem, date: string, timezone: string): boolean {
  if (item.kind === 'task' && item.allDay) return item.task.dueDate === date;
  if (item.kind === 'event' && item.allDay) {
    const startDate = dateInTimezone(item.startAt, timezone);
    const endDate = dateInTimezone(item.endAt, timezone);
    return date >= startDate && (date < endDate || date === startDate);
  }
  const { startAt, endAt } = item;
  if (!startAt || !endAt) return false;
  const startDate = localTime(startAt, timezone).date;
  const end = localTime(endAt, timezone);
  return date >= startDate && (date < end.date || (date === end.date && end.minuteOfDay > 0) || date === startDate);
}

function clockLabel(minute: number, use24Hour: boolean): string {
  const date = new Date(Date.UTC(2026, 0, 1, Math.floor(minute / 60), minute % 60));
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: use24Hour ? 'h23' : 'h12',
  }).format(date);
}

function timeString(minute: number): string {
  const normalized = ((minute % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}

function isTextEntry(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (
    target.isContentEditable ||
    target.closest('input, textarea, select, [role="dialog"]') !== null
  );
}

function taskInterval(task: Task, timezone: string): CalendarItem {
  if (!task.dueDate || !task.dueTime) {
    return { kind: 'task', id: task.id, title: task.title, startAt: null, endAt: null, task, allDay: true };
  }
  const startAt = timeOnDate(task.dueDate, task.dueTime, timezone);
  let endAt: Date;
  if (task.dueEndTime) {
    const endDate = task.dueEndTime <= task.dueTime ? dateAtOffset(task.dueDate, 1) : task.dueDate;
    endAt = timeOnDate(endDate, task.dueEndTime, timezone);
  } else {
    endAt = new Date(startAt.getTime() + (task.estimateMin ?? 0) * 60_000);
  }
  return { kind: 'task', id: task.id, title: task.title, startAt, endAt, task, allDay: false };
}

function prepareItems(
  tasks: Task[],
  events: CalendarEventResource[],
  timezone: string,
  firstDate: string,
  endExclusive: string,
): CalendarItem[] {
  const rangeStart = timeOnDate(firstDate, '00:00', timezone);
  const rangeEnd = timeOnDate(endExclusive, '00:00', timezone);
  const taskItems = tasks.flatMap((task): CalendarItem[] => {
    if (
      task.status === 'archived' ||
      !task.dueDate ||
      task.dueDate >= endExclusive ||
      (task.dueDate < firstDate && !task.dueTime)
    ) return [];
    const item = taskInterval(task, timezone);
    const isInRange = item.allDay
      ? task.dueDate >= firstDate
      : item.startAt! < rangeEnd && item.endAt! > rangeStart;
    return isInRange ? [item] : [];
  });
  const eventItems: CalendarItem[] = events.map((event) => ({
    kind: 'event',
    id: event.id,
    title: event.title,
    startAt: new Date(event.startAt),
    endAt: new Date(event.endAt),
    event,
    allDay: event.allDay,
  }));
  return [...taskItems, ...eventItems];
}

function itemsForDate(items: CalendarItem[], date: string, timezone: string): DisplayItem[] {
  const result: DisplayItem[] = [];
  for (const item of items) {
    if (item.allDay || !item.startAt || !item.endAt) continue;
    const start = localTime(item.startAt, timezone);
    const end = localTime(item.endAt, timezone);
    const endDate = end.date;
    if (
      date < start.date ||
      date > endDate ||
      (date === endDate && end.minuteOfDay === 0 && date !== start.date)
    ) continue;
    const startMinute = start.date < date ? 0 : start.minuteOfDay;
    let endMinute = endDate > date ? 24 * 60 : end.minuteOfDay;
    if (endMinute <= startMinute && endDate === date && item.kind === 'task' && item.task.estimateMin) {
      endMinute = Math.min(startMinute + item.task.estimateMin, 24 * 60);
    }
    if (endMinute > startMinute) result.push({ ...item, date, startMinute, endMinute });
  }
  return result.sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute);
}

function visualColumns(items: DisplayItem[]) {
  const columns: number[] = [];
  const cluster: Array<{ item: DisplayItem; columnIndex: number }> = [];
  const output: Array<{ item: DisplayItem; columnIndex: number; columnCount: number }> = [];
  let clusterEnd = -1;

  const flush = () => {
    if (!cluster.length) return;
    for (const entry of cluster) output.push({ ...entry, columnCount: columns.length });
    cluster.length = 0;
    columns.length = 0;
    clusterEnd = -1;
  };

  for (const item of items) {
    if (cluster.length && item.startMinute >= clusterEnd) flush();
    let columnIndex = columns.findIndex((endMinute) => endMinute <= item.startMinute);
    if (columnIndex < 0) columnIndex = columns.length;
    columns[columnIndex] = item.endMinute;
    cluster.push({ item, columnIndex });
    clusterEnd = Math.max(clusterEnd, item.endMinute);
  }
  flush();
  return output;
}

function ItemButton({
  item,
  conflict,
  conflictPartner,
  onTaskClick,
  onEventClick,
  className,
}: {
  item: CalendarItem;
  conflict: boolean;
  conflictPartner?: string;
  onTaskClick: QuickTaskClick;
  onEventClick: (event: CalendarEventResource) => void;
  className?: string;
}) {
  const title = [
    item.title,
    item.kind === 'task' && !item.task.dueEndTime && !item.task.estimateMin
      ? 'Duración no especificada.'
      : '',
    conflict ? `Solapa con ${conflictPartner ?? 'otro elemento'}.` : '',
  ].filter(Boolean).join(' ');
  const content = (
    <>
      {conflict && <AlertCircle aria-label="Conflicto de horario" size={13} className="shrink-0" />}
      {item.kind === 'task' && item.task.dueTime && <span className="font-semibold">{item.task.dueTime} </span>}
      <span className="min-w-0 truncate">{item.title}</span>
    </>
  );
  const styles = cn(
    'flex min-w-0 items-center gap-1 overflow-hidden rounded border px-1.5 py-1 text-left text-xs',
    item.kind === 'task'
      ? 'border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--text-dim)]'
      : 'border-sky-500/40 bg-sky-500/10 text-[var(--text)]',
    conflict && 'border-2 border-rose-500 text-rose-800 dark:text-rose-200',
    item.kind === 'task' && item.task.status === 'completed' && 'text-[var(--text-faint)] line-through',
    className,
  );

  if (item.kind === 'task') {
    return (
      <button type="button" onClick={(event) => onTaskClick(item.task, event.currentTarget.getBoundingClientRect())} title={title} className={styles}>
        {content}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onEventClick(item.event)}
      title={`${title} Editar evento.`}
      aria-label={`Editar evento ${item.title}`}
      className={cn(styles, 'cursor-pointer')}
    >
      {content}
    </button>
  );
}

export function CalendarWorkspace({
  tasks,
  projects,
  timezone,
  eventRefreshKey = 0,
  onCreateTask,
  onTaskClick,
  onEditTask,
}: Props) {
  const [now, setNow] = useState(() => new Date());
  const [mode, setMode] = useState<CalendarMode>(() =>
    window.matchMedia('(max-width: 639px)').matches ? 'day' : 'month',
  );
  const [selectedDate, setSelectedDate] = useState(() => dateInTimezone(new Date(), timezone));
  const [mondayFirst, setMondayFirst] = useState(true);
  const [use24Hour, setUse24Hour] = useState(true);
  const [slotMinutes, setSlotMinutes] = useState<30 | 60>(60);
  const [events, setEvents] = useState<CalendarEventResource[]>([]);
  const [conflicts, setConflicts] = useState<CalendarConflictResource[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [quickTask, setQuickTask] = useState<Task | null>(null);
  const [quickAnchor, setQuickAnchor] = useState<{ top: number; left: number } | null>(null);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickDate, setQuickDate] = useState('');
  const [quickTime, setQuickTime] = useState('');
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [editingEvent, setEditingEvent] = useState<CalendarEventResource | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const monthStart = `${selectedDate.slice(0, 7)}-01`;
  const monthWeekStart = startOfWeek(monthStart, mondayFirst);
  const monthDayCount = new Date(Date.UTC(
    Number(selectedDate.slice(0, 4)),
    Number(selectedDate.slice(5, 7)),
    0,
  )).getUTCDate();
  const monthCellCount = Math.ceil(((weekday(monthStart) - (mondayFirst ? 1 : 0) + 7) % 7 + monthDayCount) / 7) * 7;

  const visibleDates = useMemo(() => {
    if (mode === 'day') return [selectedDate];
    if (mode === 'week') return datesBetween(startOfWeek(selectedDate, mondayFirst), 7);
    if (mode === 'month') return datesBetween(monthWeekStart, monthCellCount);
    const week = datesBetween(startOfWeek(selectedDate, mondayFirst), 7);
    return datesBetween(week[0]!, 7);
  }, [mode, selectedDate, mondayFirst, monthWeekStart, monthCellCount]);

  const fetchDates = useMemo(() => {
    if (mode === 'month') return visibleDates;
    if (mode === 'agenda') return datesBetween(selectedDate, 30);
    return visibleDates;
  }, [mode, selectedDate, visibleDates]);
  const queryRange = useMemo(() => {
    if (!fetchDates.length) return null;
    return rangeForDates(fetchDates[0]!, dateAtOffset(fetchDates[fetchDates.length - 1]!, 1), timezone);
  }, [fetchDates, timezone]);

  useEffect(() => {
    if (!queryRange) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setEvents([]);
    setConflicts([]);
    Promise.all([
      authApi.listCalendarEvents(queryRange.from, queryRange.to),
      authApi.listCalendarConflicts(queryRange.from, queryRange.to),
    ]).then(([nextEvents, conflictResult]) => {
      if (cancelled) return;
      setEvents(nextEvents);
      setConflicts(conflictResult.conflicts);
    }).catch((error: unknown) => {
      if (cancelled) return;
      setLoadError(error instanceof Error ? error.message : 'No se pudo cargar el calendario.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [queryRange, retry, eventRefreshKey]);

  const items = useMemo(() => {
    if (!fetchDates.length) return [];
    return prepareItems(
      tasks,
      events,
      timezone,
      fetchDates[0]!,
      dateAtOffset(fetchDates[fetchDates.length - 1]!, 1),
    );
  }, [tasks, events, timezone, fetchDates]);
  const conflictKeys = useMemo(() => new Set(conflicts.flatMap((conflict) => [
    `${conflict.first.kind}:${conflict.first.id}`,
    `${conflict.second.kind}:${conflict.second.id}`,
  ])), [conflicts]);
  const today = dateInTimezone(now, timezone);
  const currentLabel = mode === 'month'
    ? displayLabel(selectedDate, timezone, { month: 'long', year: 'numeric' })
    : mode === 'week'
      ? `${displayLabel(visibleDates[0]!, timezone, { day: 'numeric', month: 'short' })} – ${displayLabel(visibleDates[6]!, timezone, { day: 'numeric', month: 'short', year: 'numeric' })}`
      : mode === 'agenda'
        ? `Desde ${displayLabel(selectedDate, timezone, { day: 'numeric', month: 'long', year: 'numeric' })}`
        : displayLabel(selectedDate, timezone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const moveDate = (direction: number) => {
    const days = mode === 'month' ? 0 : mode === 'week' ? direction * 7 : mode === 'agenda' ? direction * 30 : direction;
    if (mode === 'month') {
      const month = new Date(Date.UTC(Number(selectedDate.slice(0, 4)), Number(selectedDate.slice(5, 7)) - 1 + direction, 1));
      setSelectedDate(`${month.getUTCFullYear()}-${String(month.getUTCMonth() + 1).padStart(2, '0')}-01`);
    } else {
      setSelectedDate(dateAtOffset(selectedDate, days));
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || isTextEntry(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 't') setSelectedDate(today);
      else if (key === 'd') setMode('day');
      else if (key === 'w') setMode('week');
      else if (key === 'm') setMode('month');
      else if (key === 'a') setMode('agenda');
      else if (key === 'n') onCreateTask(selectedDate);
      else if (key === 'arrowleft') {
        event.preventDefault();
        moveDate(-1);
      } else if (key === 'arrowright') {
        event.preventDefault();
        moveDate(1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mode, selectedDate, today]);

  const scheduleItem = async (
    item: CalendarItem,
    action: 'move' | 'resize',
    dayDelta: number,
    minuteDelta: number,
  ) => {
    if (!item.startAt || !item.endAt || item.allDay) return;
    let schedule: ReturnType<typeof shiftCalendarSchedule>;
    try {
      const { date, minuteOfDay } = localTime(item.startAt, timezone);
      const startTime = timeString(minuteOfDay);
      const elapsedMinutes = Math.round((item.endAt.getTime() - item.startAt.getTime()) / 60_000);
      const duration = elapsedMinutes > 0 ? elapsedMinutes : null;
      schedule = action === 'resize'
        ? resizeCalendarSchedule(date, startTime, duration ?? 15, minuteDelta, timezone)
        : shiftCalendarSchedule(date, startTime, duration, dayDelta, minuteDelta, timezone);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo calcular el nuevo horario.', 'error');
      return;
    }

    try {
      if (item.kind === 'task') {
        await taskService.reschedule(item.id, schedule);
      } else {
        const startAt = localDateTimeToIso(schedule.dueDate, schedule.dueTime, timezone);
        if (!startAt) throw new Error('No se pudo interpretar el nuevo horario del evento.');
        const optimistic: CalendarEventResource = {
          ...item.event,
          startAt,
          endAt: new Date(new Date(startAt).getTime() + (schedule.estimateMin ?? 0) * 60_000).toISOString(),
        };

        setEvents((current) => current.map((event) => event === item.event ? optimistic : event));
        try {
          const confirmed = await authApi.updateCalendarEvent(item.id, {
            startAt: optimistic.startAt,
            endAt: optimistic.endAt,
          });
          setEvents((current) => current.map((event) => event === optimistic ? confirmed : event));
        } catch (error) {
          setEvents((current) => current.map((event) => event === optimistic ? item.event : event));
          toast(error instanceof Error ? error.message : 'No se pudo mover el evento.', 'error');
          return;
        }
      }
      setRetry((value) => value + 1);
      if (item.kind === 'task') {
        await notifyItemConflict({ ...item.task, ...schedule, kind: item.kind });
      } else {
        await notifyItemConflict({
          id: item.id,
          title: item.title,
          dueDate: schedule.dueDate,
          dueTime: schedule.dueTime,
          kind: item.kind,
        });
      }
    } catch {
      // taskService already reports the original server error and restores its optimistic update.
    }
  };

  const saveCalendarEvent = async (event: CalendarEventResource, update: CalendarEventUpdate) => {
    const optimistic = { ...event, ...update };
    setEvents((current) => current.map((item) => item.id === event.id ? optimistic : item));
    try {
      const confirmed = await authApi.updateCalendarEvent(event.id, update);
      setEvents((current) => current.map((item) => item.id === event.id ? confirmed : item));
      setRetry((value) => value + 1);
    } catch (error) {
      setEvents((current) => current.map((item) => item.id === event.id ? event : item));
      throw error;
    }
  };

  const notifyItemConflict = async (
    target: Pick<Task, 'id' | 'title' | 'dueDate' | 'dueTime'> & { kind?: CalendarItem['kind'] },
  ) => {
    if (!target.dueDate || !target.dueTime) return;
    try {
      const range = rangeForDates(dateAtOffset(target.dueDate, -1), dateAtOffset(target.dueDate, 2), timezone);
      const result = await authApi.listCalendarConflicts(range.from, range.to);
      const kind = target.kind ?? 'task';
      const conflict = result.conflicts.find((item) =>
        (item.first.kind === kind && item.first.id === target.id) ||
        (item.second.kind === kind && item.second.id === target.id),
      );
      if (conflict) {
        const targetIsFirst = conflict.first.kind === kind && conflict.first.id === target.id;
        const partner = targetIsFirst ? conflict.second.title : conflict.first.title;
        toast(`Aviso: «${target.title}» se solapa con «${partner}».`, 'info');
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'No se pudieron comprobar los conflictos.');
    }
  };

  const itemConflict = (item: CalendarItem) => conflictKeys.has(`${item.kind}:${item.id}`);
  const openQuickEdit = (task: Task, anchor: DOMRect) => {
    setQuickTask(task);
    setQuickAnchor({
      top: Math.max(12, Math.min(anchor.bottom, window.innerHeight - 360)),
      left: Math.max(12, Math.min(anchor.left, window.innerWidth - 360)),
    });
    setQuickTitle(task.title);
    setQuickDate(task.dueDate ?? '');
    setQuickTime(task.dueTime ?? '');
    setQuickError(null);
  };
  const saveQuickEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!quickTask || !quickTitle.trim()) {
      setQuickError('Escribe un título para la tarea.');
      return;
    }
    setQuickSaving(true);
    setQuickError(null);
    try {
      const updatedTask = {
        ...quickTask,
        title: quickTitle.trim(),
        dueDate: quickDate || null,
        dueTime: quickTime || null,
        dueEndTime: quickTime ? quickTask.dueEndTime : null,
      };
      await taskService.update(quickTask.id, updatedTask);
      setQuickTask(null);
      setRetry((value) => value + 1);
      await notifyItemConflict(updatedTask);
    } catch (error) {
      setQuickError(error instanceof Error ? error.message : 'No se pudieron guardar los cambios.');
    } finally {
      setQuickSaving(false);
    }
  };
  useEffect(() => {
    if (!quickTask) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !quickSaving) setQuickTask(null);
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [quickTask, quickSaving]);
  const itemConflictPartner = (item: CalendarItem) => {
    const key = `${item.kind}:${item.id}`;
    const conflict = conflicts.find((pair) =>
      `${pair.first.kind}:${pair.first.id}` === key || `${pair.second.kind}:${pair.second.id}` === key,
    );
    if (!conflict) return undefined;
    return `${conflict.first.kind}:${conflict.first.id}` === key
      ? conflict.second.title
      : conflict.first.title;
  };
  const allDayItems = (date: string) => items.filter((item) =>
    item.allDay && itemOccursOnDate(item, date, timezone),
  );

  return (
    <section className="surface min-w-0 p-3 sm:p-5" aria-label="Calendario personal">
      <header className="mb-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarDays aria-hidden="true" size={18} className="text-[var(--accent)]" />
            <h2 className="text-lg font-semibold capitalize">{currentLabel}</h2>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => moveDate(-1)} aria-label="Anterior" className="btn-icon"><ChevronLeft size={16} /></button>
            <button type="button" onClick={() => setSelectedDate(today)} className="btn-ghost !px-2.5 !py-1.5">Hoy</button>
            <button type="button" onClick={() => moveDate(1)} aria-label="Siguiente" className="btn-icon"><ChevronRight size={16} /></button>
            <input
              type="date"
              aria-label="Ir a fecha"
              value={selectedDate}
              onChange={(event) => event.target.value && setSelectedDate(event.target.value)}
              className="input ml-1 w-auto px-2 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5" role="group" aria-label="Vista del calendario">
            {MODES.map((option) => (
              <button
                type="button"
                key={option.value}
                aria-pressed={mode === option.value}
                onClick={() => setMode(option.value)}
                className={cn(
                  'rounded-md px-2.5 py-1.5 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]',
                  mode === option.value ? 'bg-[var(--accent-dim)] font-semibold text-[var(--accent)]' : 'text-[var(--text-dim)] hover:bg-[var(--surface-hover)]',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 text-[var(--text-dim)]">
              Semana
              <select aria-label="Inicio de semana" value={mondayFirst ? 'monday' : 'sunday'} onChange={(event) => setMondayFirst(event.target.value === 'monday')} className="input w-auto px-2 py-1">
                <option value="monday">Lunes</option>
                <option value="sunday">Domingo</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 text-[var(--text-dim)]">
              <Clock3 size={13} />
              <select aria-label="Formato horario" value={use24Hour ? '24' : '12'} onChange={(event) => setUse24Hour(event.target.value === '24')} className="input w-auto px-2 py-1">
                <option value="24">24 h</option>
                <option value="12">12 h</option>
              </select>
            </label>
            {(mode === 'day' || mode === 'week') && (
              <label className="inline-flex items-center gap-1.5 text-[var(--text-dim)]">
                Zoom
                <select aria-label="Escala horaria" value={slotMinutes} onChange={(event) => setSlotMinutes(Number(event.target.value) as 30 | 60)} className="input w-auto px-2 py-1">
                  <option value={60}>60 min</option>
                  <option value={30}>30 min</option>
                </select>
              </label>
            )}
          </div>
        </div>
      </header>

      {loadError && (
        <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 p-3 text-sm text-rose-700 dark:text-rose-200">
          <span>{loadError}</span>
          <button type="button" onClick={() => setRetry((value) => value + 1)} className="btn-ghost">Reintentar</button>
        </div>
      )}
      {loading && <p role="status" className="mb-2 text-xs text-[var(--text-faint)]">Cargando eventos…</p>}
      {!loading && !loadError && events.length === 0 && tasks.length === 0 && (
        <p className="mb-2 text-xs text-[var(--text-faint)]">No hay elementos en el espacio visible.</p>
      )}

      {mode === 'month' && (
        <MonthGrid
          dates={visibleDates}
          selectedDate={selectedDate}
          today={today}
          mondayFirst={mondayFirst}
          items={items}
          conflict={itemConflict}
          conflictPartner={itemConflictPartner}
          timezone={timezone}
          onSelectDate={setSelectedDate}
          onCreateTask={onCreateTask}
          onTaskClick={openQuickEdit}
          onEventClick={setEditingEvent}
        />
      )}
      {(mode === 'day' || mode === 'week') && (
        <TimeGrid
          dates={visibleDates}
          timezone={timezone}
          now={now}
          today={today}
          items={items}
          conflict={itemConflict}
          conflictPartner={itemConflictPartner}
          allDayItems={allDayItems}
          slotMinutes={slotMinutes}
          use24Hour={use24Hour}
          onCreateTask={onCreateTask}
          onTaskClick={openQuickEdit}
          onEventClick={setEditingEvent}
          onScheduleItem={scheduleItem}
        />
      )}
      {mode === 'agenda' && (
        <AgendaList
          dates={fetchDates}
          timezone={timezone}
          items={items}
          conflict={itemConflict}
          conflictPartner={itemConflictPartner}
          projects={projects}
          onTaskClick={openQuickEdit}
          onEventClick={setEditingEvent}
          onEditTask={onEditTask}
          onCreateTask={onCreateTask}
        />
      )}
      {quickTask && quickAnchor && (
        <>
          <button
            type="button"
            aria-label="Cerrar edición rápida"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setQuickTask(null)}
          />
          <section
            role="dialog"
            aria-labelledby="calendar-quick-title-heading"
            className="surface-elevated fixed z-50 max-h-[calc(100dvh-1.5rem)] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-[var(--border)] p-4 shadow-2xl"
            style={{ top: quickAnchor.top, left: quickAnchor.left }}
          >
            <header className="mb-4 flex items-center justify-between gap-2">
              <h3 id="calendar-quick-title-heading" className="font-semibold">Edición rápida</h3>
              <button type="button" className="btn-icon" aria-label="Cerrar" onClick={() => setQuickTask(null)}><X size={16} /></button>
            </header>
            <form id="calendar-quick-edit" onSubmit={saveQuickEdit} className="space-y-4">
              <div>
                <label htmlFor="calendar-quick-title" className="label">Título</label>
                <input
                  id="calendar-quick-title"
                  autoFocus
                  value={quickTitle}
                  onChange={(event) => setQuickTitle(event.target.value)}
                  className="input"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="calendar-quick-date" className="label">Fecha</label>
                  <input id="calendar-quick-date" type="date" value={quickDate} onChange={(event) => setQuickDate(event.target.value)} className="input" />
                </div>
                <div>
                  <label htmlFor="calendar-quick-time" className="label">Hora</label>
                  <input id="calendar-quick-time" type="time" value={quickTime} onChange={(event) => setQuickTime(event.target.value)} className="input" />
                </div>
              </div>
              {quickError && <p role="alert" className="text-sm text-[var(--err)]">{quickError}</p>}
              <footer className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={quickSaving}
                  onClick={() => {
                    onTaskClick(quickTask);
                    setQuickTask(null);
                  }}
                >
                  Edición completa
                </button>
                <button type="button" className="btn-ghost" disabled={quickSaving} onClick={() => setQuickTask(null)}>
                  Cancelar
                </button>
                <button type="submit" className="btn-primary" disabled={quickSaving}>
                  {quickSaving ? 'Guardando…' : 'Guardar'}
                </button>
              </footer>
            </form>
          </section>
        </>
      )}
      {editingEvent && (
        <CalendarEventEditor
          event={editingEvent}
          timezone={timezone}
          onSave={saveCalendarEvent}
          onClose={() => setEditingEvent(null)}
        />
      )}
      <p className="mt-3 text-xs text-[var(--text-faint)]">
        Atajos: T hoy · D día · W semana · M mes · A agenda · ←/→ navegar · N nueva tarea. Arrastra los elementos para moverlos y su borde inferior para cambiar su duración.
      </p>
    </section>
  );
}

function weekdayLabels(mondayFirst: boolean, timezone: string) {
  const start = mondayFirst ? '2026-01-05' : '2026-01-04';
  return datesBetween(start, 7).map((date) => displayLabel(date, timezone, { weekday: 'short' }));
}

function MonthGrid({
  dates,
  selectedDate,
  today,
  mondayFirst,
  items,
  conflict,
  conflictPartner,
  timezone,
  onSelectDate,
  onCreateTask,
  onTaskClick,
  onEventClick,
}: {
  dates: string[];
  selectedDate: string;
  today: string;
  mondayFirst: boolean;
  items: CalendarItem[];
  conflict: (item: CalendarItem) => boolean;
  conflictPartner: (item: CalendarItem) => string | undefined;
  timezone: string;
  onSelectDate: (date: string) => void;
  onCreateTask: (date: string) => void;
  onTaskClick: QuickTaskClick;
  onEventClick: (event: CalendarEventResource) => void;
}) {
  const firstInMonth = selectedDate.slice(0, 7);
  const labels = weekdayLabels(mondayFirst, timezone);
  return (
    <div role="grid" aria-label="Vista mensual" className="min-w-0">
      <div role="row" className="grid grid-cols-7 border-b border-[var(--border)] text-center text-xs text-[var(--text-faint)]">
        {labels.map((label, index) => <div role="columnheader" key={`${label}-${index}`} className="py-2 capitalize">{label}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {dates.map((date) => {
          const dateItems = items.filter((item) => itemOccursOnDate(item, date, timezone));
          const inMonth = date.startsWith(firstInMonth);
          return (
            <div
              role="gridcell"
              aria-label={`${displayLabel(date, timezone, { dateStyle: 'full' })}, ${dateItems.length} elementos`}
              key={date}
              className={cn(
                'min-h-24 border-b border-r border-[var(--border)] p-1 sm:min-h-28 sm:p-1.5',
                date === today && 'bg-[var(--accent-dim)]/40',
                date === selectedDate && 'ring-1 ring-inset ring-[var(--accent)]',
                !inMonth && 'opacity-50',
              )}
            >
              <button
                type="button"
                onClick={() => onSelectDate(date)}
                onDoubleClick={() => onCreateTask(date)}
                aria-current={date === today ? 'date' : undefined}
                aria-label={`Seleccionar ${displayLabel(date, timezone, { dateStyle: 'full' })}; doble clic para crear tarea`}
                className={cn(
                  'mb-1 grid h-6 w-6 place-items-center rounded-full text-xs tabular-nums hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]',
                  date === today && 'bg-[var(--accent)] font-semibold text-white',
                )}
              >
                {Number(date.slice(8))}
              </button>
              <div className="space-y-0.5">
                {dateItems.slice(0, 3).map((item) => (
                  <ItemButton key={`${item.kind}:${item.id}`} item={item} conflict={conflict(item)} conflictPartner={conflictPartner(item)} onTaskClick={onTaskClick} onEventClick={onEventClick} className="w-full" />
                ))}
                {dateItems.length > 3 && <p className="px-1 text-[10px] text-[var(--text-faint)]">+{dateItems.length - 3} más</p>}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[10px] text-[var(--text-faint)]">Doble clic en una fecha para crear una tarea.</p>
    </div>
  );
}

function TimeGrid({
  dates,
  timezone,
  now,
  today,
  items,
  conflict,
  conflictPartner,
  allDayItems,
  slotMinutes,
  use24Hour,
  onCreateTask,
  onTaskClick,
  onEventClick,
  onScheduleItem,
}: {
  dates: string[];
  timezone: string;
  now: Date;
  today: string;
  items: CalendarItem[];
  conflict: (item: CalendarItem) => boolean;
  conflictPartner: (item: CalendarItem) => string | undefined;
  allDayItems: (date: string) => CalendarItem[];
  slotMinutes: 30 | 60;
  use24Hour: boolean;
  onCreateTask: (date: string, time?: string, endTime?: string) => void;
  onTaskClick: QuickTaskClick;
  onEventClick: (event: CalendarEventResource) => void;
  onScheduleItem: (item: CalendarItem, action: 'move' | 'resize', dayDelta: number, minuteDelta: number) => void;
}) {
  const scrollContainer = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    pointerId: number;
    item: CalendarItem;
    action: 'move' | 'resize';
    startX: number;
    startY: number;
    columnWidth: number;
  } | null>(null);
  const createGesture = useRef<{
    pointerId: number;
    date: string;
    rowStart: number;
    startY: number;
    rowTop: number;
  } | null>(null);
  const suppressItemClick = useRef(false);
  const suppressSlotClick = useRef(false);
  const rowCount = (24 * 60) / slotMinutes;
  const rowHeight = slotMinutes === 30 ? 32 : 48;
  const nowParts = localTime(now, timezone);
  const showNow = dates.includes(today);
  useEffect(() => {
    if (!showNow || !scrollContainer.current) return;
    const currentTop = calendarMinuteOffset(nowParts.hour, nowParts.minute, slotMinutes, rowHeight);
    scrollContainer.current.scrollTop = Math.max(
      0,
      currentTop - scrollContainer.current.clientHeight * 0.25,
    );
  }, [showNow, nowParts.date, dates, slotMinutes, rowHeight]);

  const beginItemGesture = (
    item: CalendarItem,
    action: 'move' | 'resize',
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0 || !item.startAt || !item.endAt || item.allDay) return;
    event.preventDefault();
    event.stopPropagation();
    const column = event.currentTarget.closest('[data-calendar-date]');
    const columnWidth = column instanceof HTMLElement ? column.getBoundingClientRect().width : 0;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      pointerId: event.pointerId,
      item,
      action,
      startX: event.clientX,
      startY: event.clientY,
      columnWidth,
    };
  };

  const finishItemGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    gesture.current = null;
    const deltaX = event.clientX - active.startX;
    const deltaY = event.clientY - active.startY;
    if (Math.abs(deltaX) < 4 && Math.abs(deltaY) < 4) return;
    suppressItemClick.current = true;
    window.setTimeout(() => { suppressItemClick.current = false; }, 0);
    const minuteDelta = Math.round((deltaY / rowHeight * slotMinutes) / 15) * 15;
    const dayDelta = active.action === 'move' && active.columnWidth > 0
      ? Math.round(deltaX / active.columnWidth)
      : 0;
    onScheduleItem(active.item, active.action, dayDelta, minuteDelta);
  };

  const beginCreateGesture = (
    date: string,
    rowIndex: number,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    createGesture.current = {
      pointerId: event.pointerId,
      date,
      rowStart: rowIndex * slotMinutes,
      startY: event.clientY,
      rowTop: rect.top,
    };
  };

  const finishCreateGesture = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const active = createGesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    createGesture.current = null;
    const minuteOffset = Math.round(((active.startY - active.rowTop) / rowHeight * slotMinutes) / 15) * 15;
    const rawStart = active.rowStart + minuteOffset;
    const rawDelta = Math.round(((event.clientY - active.startY) / rowHeight * slotMinutes) / 15) * 15;
    let startMinute = rawStart;
    let duration = Math.abs(rawDelta);
    if (rawDelta < 0) startMinute += rawDelta;
    startMinute = snapToQuarterHour(startMinute);
    const date = dateAtOffset(active.date, Math.floor(startMinute / (24 * 60)));
    const startTime = timeString(startMinute);
    const endTime = duration >= 15 ? timeString(startMinute + duration) : undefined;
    onCreateTask(date, startTime, endTime);
    suppressSlotClick.current = true;
    window.setTimeout(() => { suppressSlotClick.current = false; }, 0);
  };

  return (
    <div
      ref={scrollContainer}
      role="region"
      tabIndex={0}
      aria-label="Cuadrícula horaria. Usa Tab para recorrer franjas y elementos."
      className="max-h-[70vh] overflow-auto rounded-lg border border-[var(--border)]"
    >
      <div className="grid min-w-[640px]" style={{ gridTemplateColumns: `56px repeat(${dates.length}, minmax(110px, 1fr))` }}>
        <div className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--surface)]" />
        {dates.map((date) => (
          <div key={date} className={cn('sticky top-0 z-20 border-b border-l border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-center', date === today && 'text-[var(--accent)]')}>
            <div className="text-[10px] uppercase text-[var(--text-faint)]">{displayLabel(date, timezone, { weekday: 'short' })}</div>
            <div className="text-sm font-semibold tabular-nums">{Number(date.slice(8))}</div>
            <div className="mt-1 flex min-h-7 flex-wrap items-start gap-1">
              {allDayItems(date).map((item) => <ItemButton key={`${item.kind}:${item.id}`} item={item} conflict={conflict(item)} conflictPartner={conflictPartner(item)} onTaskClick={onTaskClick} onEventClick={onEventClick} />)}
            </div>
          </div>
        ))}
        <div className="relative">
          {Array.from({ length: rowCount }, (_, index) => (
            <div key={index} className="relative border-b border-[var(--border)] text-right text-[10px] text-[var(--text-faint)]" style={{ height: rowHeight }}>
              {index % (60 / slotMinutes) === 0 && <span className="-top-2 relative mr-1 bg-[var(--surface)] px-1">{clockLabel(index * slotMinutes, use24Hour)}</span>}
            </div>
          ))}
        </div>
        {dates.map((date) => {
          const dayItems = visualColumns(itemsForDate(items, date, timezone));
          const nowTop = calendarMinuteOffset(nowParts.hour, nowParts.minute, slotMinutes, rowHeight);
          return (
            <div
              key={date}
              data-calendar-date={date}
              className="relative border-l border-[var(--border)]"
              style={{ height: rowCount * rowHeight }}
              onPointerMove={(event) => {
                if (gesture.current?.pointerId === event.pointerId) event.preventDefault();
              }}
              onPointerUp={finishItemGesture}
              onPointerCancel={() => { gesture.current = null; }}
            >
              {Array.from({ length: rowCount }, (_, index) => (
                <button
                  type="button"
                  key={index}
                  onClick={() => {
                    if (suppressSlotClick.current) return;
                    onCreateTask(date, timeString(index * slotMinutes));
                  }}
                  onPointerDown={(event) => beginCreateGesture(date, index, event)}
                  onPointerUp={finishCreateGesture}
                  onPointerCancel={() => { createGesture.current = null; }}
                  aria-label={`Crear tarea el ${displayLabel(date, timezone, { dateStyle: 'full' })} a las ${clockLabel(index * slotMinutes, use24Hour)}`}
                  className={cn(
                    'block w-full touch-none border-b border-[var(--border)] hover:bg-[var(--accent-dim)]/30 focus-visible:bg-[var(--accent-dim)]/40 focus-visible:outline-none',
                    index % (60 / slotMinutes) === 0 && 'border-t border-t-[var(--border-strong)]',
                  )}
                  style={{ height: rowHeight }}
                />
              ))}
              {dayItems.map(({ item, columnIndex, columnCount }) => {
                const top = item.startMinute / slotMinutes * rowHeight;
                const height = Math.max(24, (item.endMinute - item.startMinute) / slotMinutes * rowHeight);
                return (
                  <div
                    key={`${item.kind}:${item.id}`}
                    role="group"
                    tabIndex={0}
                    aria-label={`${item.title}. Usa flechas izquierda y derecha para cambiar de día, y arriba y abajo para mover 15 minutos.`}
                    className="absolute z-10 px-0.5"
                    onPointerDown={(event) => beginItemGesture(item, 'move', event)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      const moves: Record<string, [number, number]> = {
                        ArrowLeft: [-1, 0],
                        ArrowRight: [1, 0],
                        ArrowUp: [0, -15],
                        ArrowDown: [0, 15],
                      };
                      const move = moves[event.key];
                      if (!move) return;
                      event.preventDefault();
                      event.stopPropagation();
                      onScheduleItem(item, 'move', move[0], move[1]);
                    }}
                    style={{
                      top,
                      height: Math.min(height, rowCount * rowHeight - top),
                      left: `${columnIndex * 100 / columnCount}%`,
                      width: `${100 / columnCount}%`,
                    }}
                  >
                    <ItemButton
                      item={item}
                      conflict={conflict(item)}
                      conflictPartner={conflictPartner(item)}
                      onTaskClick={(task, anchor) => {
                        if (!suppressItemClick.current) onTaskClick(task, anchor);
                      }}
                      onEventClick={(event) => {
                        if (!suppressItemClick.current) onEventClick(event);
                      }}
                      className="h-full w-full items-start"
                    />
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`Redimensionar ${item.title}`}
                      title="Arrastra para cambiar la duración"
                      onPointerDown={(event) => beginItemGesture(item, 'resize', event)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                          event.preventDefault();
                          onScheduleItem(item, 'resize', 0, event.key === 'ArrowDown' ? 15 : -15);
                        }
                      }}
                      className="absolute bottom-0 left-1/4 right-1/4 z-20 h-2 cursor-ns-resize touch-none rounded-full bg-[var(--text-faint)]/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                    />
                  </div>
                );
              })}
              {showNow && date === today && (
                <div
                  aria-label="Hora actual"
                  className="pointer-events-none absolute left-0 right-0 z-20 border-t-2 border-rose-500"
                  style={{ top: nowTop }}
                >
                  <span className="absolute -left-1 -top-1.5 h-2.5 w-2.5 rounded-full bg-rose-500" />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="border-t border-[var(--border)] px-3 py-2 text-[10px] text-[var(--text-faint)]">
        Pulsa una franja para crear una tarea a esa hora; arrastra para indicar su duración. Enfoca un elemento y usa las flechas para moverlo; usa las flechas en su control inferior para ajustar la duración.
      </p>
    </div>
  );
}

function AgendaList({
  dates,
  timezone,
  items,
  conflict,
  conflictPartner,
  projects,
  onTaskClick,
  onEventClick,
  onEditTask,
  onCreateTask,
}: {
  dates: string[];
  timezone: string;
  items: CalendarItem[];
  conflict: (item: CalendarItem) => boolean;
  conflictPartner: (item: CalendarItem) => string | undefined;
  projects: Project[];
  onTaskClick: QuickTaskClick;
  onEventClick: (event: CalendarEventResource) => void;
  onEditTask: (task: Task) => void;
  onCreateTask: (date: string) => void;
}) {
  const groups = useMemo(() => {
    const groupsByDate = new Map(dates.map((date) => [date, [] as CalendarItem[]]));
    const dateIndexes = new Map(dates.map((date, index) => [date, index]));
    const firstDate = dates[0];
    const lastDate = dates[dates.length - 1];
    if (!firstDate || !lastDate) return [];

    const addToDateRange = (item: CalendarItem, startDate: string, endDate: string) => {
      if (endDate < firstDate || startDate > lastDate) return;
      const startIndex = startDate < firstDate ? 0 : dateIndexes.get(startDate) ?? 0;
      const endIndex = endDate > lastDate ? dates.length - 1 : dateIndexes.get(endDate) ?? -1;
      for (let index = startIndex; index <= endIndex; index += 1) {
        const date = dates[index];
        if (date) groupsByDate.get(date)?.push(item);
      }
    };

    for (const item of items) {
      if (item.kind === 'task' && item.allDay) {
        const date = item.task.dueDate;
        if (date && groupsByDate.has(date)) groupsByDate.get(date)?.push(item);
        continue;
      }

      if (item.kind === 'event' && item.allDay) {
        const startDate = dateInTimezone(item.startAt, timezone);
        const endDate = dateInTimezone(item.endAt, timezone);
        addToDateRange(item, startDate, endDate > startDate ? dateAtOffset(endDate, -1) : startDate);
        continue;
      }

      if (!item.startAt || !item.endAt) continue;
      const startDate = localTime(item.startAt, timezone).date;
      const end = localTime(item.endAt, timezone);
      const endDate = end.minuteOfDay === 0 && end.date > startDate
        ? dateAtOffset(end.date, -1)
        : end.date;
      addToDateRange(item, startDate, endDate);
    }

    return dates
      .map((date) => ({ date, items: groupsByDate.get(date) ?? [] }))
      .filter((group) => group.items.length > 0)
      .map((group) => ({
        ...group,
        items: group.items.sort((left, right) => {
          if (left.allDay !== right.allDay) return left.allDay ? -1 : 1;
          return (left.startAt?.getTime() ?? 0) - (right.startAt?.getTime() ?? 0);
        }),
      }));
  }, [dates, items, timezone]);
  const hasItems = groups.some((group) => group.items.length > 0);
  const projectNames = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  );
  return (
    <div className="space-y-5">
      {!hasItems && (
        <div className="rounded-xl border border-dashed border-[var(--border-strong)] px-4 py-10 text-center">
          <List size={22} className="mx-auto mb-2 text-[var(--text-faint)]" />
          <p className="text-sm text-[var(--text-dim)]">Agenda despejada para los próximos 30 días.</p>
        </div>
      )}
      {groups.map(({ date, items: dateItems }) => (
        <section key={date} className="grid gap-3 sm:grid-cols-[150px_1fr]">
          <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">
            {displayLabel(date, timezone, { weekday: 'long', day: 'numeric', month: 'short' })}
          </h3>
          <div className="space-y-1.5">
            {dateItems.map((item) => (
              <div key={`${item.kind}:${item.id}`} className="flex items-center gap-2">
                <span className="w-14 shrink-0 text-right text-xs tabular-nums text-[var(--text-faint)]">
                  {item.allDay || !item.startAt ? 'Todo el día' : new Intl.DateTimeFormat('es-ES', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(item.startAt)}
                </span>
                {item.kind === 'task' ? (
                  <article className={cn(
                    'min-w-0 flex-1 rounded-lg border p-3',
                    conflict(item) ? 'border-rose-500/70 bg-rose-500/5' : 'border-[var(--border)] bg-[var(--surface-subtle)]',
                  )}>
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={(event) => onTaskClick(item.task, event.currentTarget.getBoundingClientRect())}
                        className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        aria-label={`Edición rápida de ${item.title}`}
                      >
                        <span className={cn(
                          'block truncate text-sm font-semibold text-[var(--text)]',
                          item.task.status === 'completed' && 'text-[var(--text-faint)] line-through',
                        )}>
                          {item.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditTask(item.task)}
                        className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        aria-label={`Editar tarea ${item.title}`}
                      >
                        Editar
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded-full bg-[var(--surface-hover)] px-2 py-0.5 text-[var(--text-dim)]">
                        {item.task.status === 'completed' ? 'Completada' : item.task.status === 'in_progress' ? 'En curso' : 'Pendiente'}
                      </span>
                      <span className="rounded-full bg-[var(--surface-hover)] px-2 py-0.5 text-[var(--text-dim)]">
                        Prioridad {item.task.priority === 'urgent' ? 'urgente' : item.task.priority === 'high' ? 'alta' : item.task.priority === 'medium' ? 'media' : 'baja'}
                      </span>
                      {item.task.projectId && projectNames.has(item.task.projectId) && (
                        <span className="rounded-full bg-[var(--surface-hover)] px-2 py-0.5 text-[var(--text-dim)]">
                          {projectNames.get(item.task.projectId)}
                        </span>
                      )}
                      {item.task.estimateMin != null && (
                        <span className="rounded-full bg-[var(--surface-hover)] px-2 py-0.5 text-[var(--text-dim)]">
                          {item.task.estimateMin} min
                        </span>
                      )}
                    </div>
                    {item.task.description && (
                      <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--text-dim)]">
                        {item.task.description}
                      </p>
                    )}
                    {item.task.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.task.tags.map((tag) => (
                          <span key={tag} className="text-[11px] text-[var(--text-faint)]">#{tag}</span>
                        ))}
                      </div>
                    )}
                    {item.task.subtasks.length > 0 && (
                      <details className="mt-2 text-xs text-[var(--text-dim)]">
                        <summary className="w-fit cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                          Subtareas ({item.task.subtasks.filter((subtask) => subtask.done).length}/{item.task.subtasks.length})
                        </summary>
                        <ul className="mt-2 space-y-1 pl-1">
                          {item.task.subtasks.map((subtask) => (
                            <li key={subtask.id} className={cn('flex gap-2', subtask.done && 'text-[var(--text-faint)]')}>
                              <span aria-hidden="true">{subtask.done ? '✓' : '○'}</span>
                              <span className={subtask.done ? 'line-through' : undefined}>{subtask.title}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {conflict(item) && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-200">
                        <AlertCircle size={14} aria-hidden="true" />
                        Se solapa con {conflictPartner(item) ?? 'otro elemento'}.
                      </p>
                    )}
                  </article>
                ) : (
                  <ItemButton item={item} conflict={conflict(item)} conflictPartner={conflictPartner(item)} onTaskClick={onTaskClick} onEventClick={onEventClick} className="min-h-10 flex-1" />
                )}
              </div>
            ))}
            <button type="button" onClick={() => onCreateTask(date)} className="ml-16 text-xs text-[var(--accent)] hover:underline">
              + Añadir tarea
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
