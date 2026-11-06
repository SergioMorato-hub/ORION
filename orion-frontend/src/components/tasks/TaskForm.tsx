import { useRef, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { Modal } from '../common/Modal';
import { taskService } from '../../services/taskService';
import { makeId } from '../../services/db';
import { todayISO } from '../../lib/date';
import { useAuth } from '../../app/AuthProvider';
import type { RecurringTaskInput } from '../../services/authApi';
import type { NewTaskInput, Priority, Subtask, Task } from '../../types';
import { cn } from '../../lib/utils';

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'low', label: 'Baja' },
  { value: 'medium', label: 'Media' },
  { value: 'high', label: 'Alta' },
  { value: 'urgent', label: 'Urgente' },
];

const API_PRIORITY: Record<Priority, NonNullable<RecurringTaskInput['priority']>> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  urgent: 'URGENT',
};

const WEEKDAYS: { value: RecurringTaskInput['weekdays'][number]; label: string }[] = [
  { value: 'MO', label: 'Lun' },
  { value: 'TU', label: 'Mar' },
  { value: 'WE', label: 'Mié' },
  { value: 'TH', label: 'Jue' },
  { value: 'FR', label: 'Vie' },
  { value: 'SA', label: 'Sáb' },
  { value: 'SU', label: 'Dom' },
];

function oneMonthAfter(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  const nextMonth = new Date(Date.UTC(year!, month!, 1));
  const lastDay = new Date(Date.UTC(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth() + 1, 0)).getUTCDate();
  nextMonth.setUTCDate(Math.min(day!, lastDay));
  return nextMonth.toISOString().slice(0, 10);
}

interface Props {
  task?: Task;
  initialDate?: string;
  initialTime?: string;
  initialEndTime?: string;
  sidePanel?: boolean;
  onSaved?: (task: Task) => void;
  onClose: () => void;
}

export function TaskForm({ task, initialDate, initialTime, initialEndTime, sidePanel, onSaved, onClose }: Props) {
  const { user } = useAuth();
  const projects = taskService.projects();
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? initialDate ?? todayISO());
  const [repeat, setRepeat] = useState(false);
  const [repeatUntil, setRepeatUntil] = useState(() => oneMonthAfter(task?.dueDate ?? initialDate ?? todayISO()));
  const [repeatWeekdays, setRepeatWeekdays] = useState<RecurringTaskInput['weekdays']>([]);
  const [dueTime, setDueTime] = useState(task?.dueTime ?? initialTime ?? '');
  const [dueEndTime, setDueEndTime] = useState(task?.dueEndTime ?? initialEndTime ?? '');
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'medium');
  const [projectId, setProjectId] = useState(task?.projectId ?? '');
  const [tagsInput, setTagsInput] = useState(task?.tags.join(', ') ?? '');
  const [estimate, setEstimate] = useState(() => {
    if (task?.estimateMin) return task.estimateMin.toString();
    if (!initialTime || !initialEndTime) return '';
    const [startHour, startMinute] = initialTime.split(':').map(Number);
    const [endHour, endMinute] = initialEndTime.split(':').map(Number);
    let duration = endHour! * 60 + endMinute! - (startHour! * 60 + startMinute!);
    if (duration <= 0) duration += 24 * 60;
    return duration.toString();
  });
  const [subtasks, setSubtasks] = useState<Subtask[]>(task?.subtasks ?? []);
  const [newSubtask, setNewSubtask] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [operationId] = useState(() => task?.id ?? makeId());

  const addSubtask = () => {
    const value = newSubtask.trim();
    if (!value) return;
    setSubtasks([...subtasks, { id: makeId(), title: value, done: false }]);
    setNewSubtask('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    if (!title.trim()) {
      setError('Escribe un título para la tarea.');
      return;
    }
    if ((dueTime || dueEndTime) && !dueDate) {
      setError('Selecciona una fecha para poder guardar el horario.');
      return;
    }
    if (dueEndTime && !dueTime) {
      setError('Indica una hora de inicio para poder guardar la hora de finalización.');
      return;
    }
    if (repeat && (!dueTime || !dueEndTime)) {
      setError('Indica la hora de inicio y de finalización para repetir la tarea.');
      return;
    }
    if (repeat && dueEndTime <= dueTime) {
      setError('La hora de finalización debe ser posterior a la de inicio.');
      return;
    }
    if (repeat && repeatWeekdays.length === 0) {
      setError('Selecciona al menos un día de la semana.');
      return;
    }
    if (repeat && repeatUntil < dueDate) {
      setError('La fecha final debe ser igual o posterior a la fecha de inicio.');
      return;
    }
    const input: NewTaskInput = {
      title: title.trim(),
      description: description.trim() || null,
      dueDate: dueDate || null,
      dueTime: dueTime || null,
      dueEndTime: dueEndTime || null,
      priority,
      projectId: projectId || null,
      tags: tagsInput
        .split(',')
        .map((t) => t.trim().replace(/^#/, '').toLowerCase())
        .filter(Boolean),
      estimateMin: estimate ? Number(estimate) : null,
      subtasks,
    };
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      if (task) {
        await taskService.update(task.id, input);
        onSaved?.({ ...task, ...input });
      } else if (repeat) {
        await taskService.createRecurring({
          idempotencyKey: operationId,
          title: title.trim(),
          description: description.trim() || undefined,
          projectId: projectId || undefined,
          priority: API_PRIORITY[priority],
          startDate: dueDate,
          endDate: repeatUntil,
          weekdays: repeatWeekdays,
          startTime: dueTime,
          endTime: dueEndTime,
        }, user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
      } else {
        const created = await taskService.create(input, operationId);
        onSaved?.(created);
      }
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar la tarea.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      title={task ? 'Editar tarea' : 'Nueva tarea'}
      onClose={onClose}
      closeDisabled={saving}
      sidePanel={sidePanel}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-ghost" disabled={saving}>
            Cancelar
          </button>
          <button type="submit" form="task-form" className="btn-primary" disabled={saving}>
            {saving ? 'Guardando…' : task ? 'Guardar cambios' : repeat ? 'Crear tareas recurrentes' : 'Crear tarea'}
          </button>
        </>
      }
    >
      <form id="task-form" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="task-title" className="label">Título <span className="text-[var(--err)]">*</span></label>
          <input
            id="task-title"
            autoFocus
            required
            aria-invalid={error === 'Escribe un título para la tarea.'}
            aria-describedby={error === 'Escribe un título para la tarea.' ? 'task-title-error' : undefined}
            onInvalid={(event) => {
              event.preventDefault();
              setError('Escribe un título para la tarea.');
            }}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setError(null);
            }}
            placeholder="Ej.: Preparar presentación"
            className="input"
          />
          {error === 'Escribe un título para la tarea.' && <p id="task-title-error" role="alert" className="mt-1.5 text-xs text-[var(--err)]">{error}</p>}
        </div>

        <div>
          <label htmlFor="task-desc" className="label">Descripción</label>
          <textarea id="task-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="input" />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="task-date" className="label">Fecha</label>
            <input id="task-date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="input" />
          </div>
          <div>
            <label htmlFor="task-time" className="label">Hora</label>
            <input id="task-time" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} className="input" />
          </div>
          <div>
            <label htmlFor="task-end-time" className="label">Hora de finalización</label>
            <input id="task-end-time" type="time" value={dueEndTime} onChange={(e) => setDueEndTime(e.target.value)} className="input" />
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Si termina antes de la hora de inicio, se entiende que termina al día siguiente.</p>
          </div>
        </div>

        {!task && (
          <section className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={repeat}
                onChange={(event) => {
                  setRepeat(event.target.checked);
                  setError(null);
                }}
                className="h-4 w-4 accent-indigo-600"
              />
              Repetir en días concretos
            </label>
            {repeat && (
              <div className="mt-3 space-y-3">
                <fieldset>
                  <legend className="label">Días de repetición</legend>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAYS.map((day) => (
                      <label key={day.value} className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-sm dark:bg-zinc-800">
                        <input
                          type="checkbox"
                          checked={repeatWeekdays.includes(day.value)}
                          onChange={(event) => {
                            setRepeatWeekdays((days) => event.target.checked
                              ? [...days, day.value]
                              : days.filter((value) => value !== day.value));
                            setError(null);
                          }}
                          className="h-3.5 w-3.5 accent-indigo-600"
                        />
                        {day.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div>
                  <label htmlFor="task-repeat-until" className="label">Repetir hasta</label>
                  <input
                    id="task-repeat-until"
                    type="date"
                    min={dueDate}
                    value={repeatUntil}
                    onChange={(event) => setRepeatUntil(event.target.value)}
                    className="input"
                  />
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Se creará una tarea para cada día seleccionado, de {dueTime || '— —'} a {dueEndTime || '— —'}.
                  {' '}Las etiquetas y subtareas no se copian a las repeticiones.
                </p>
              </div>
            )}
          </section>
        )}

        {error && error !== 'Escribe un título para la tarea.' && <p role="alert" className="text-xs text-[var(--err)]">{error}</p>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="task-priority" className="label">Prioridad</label>
            <select id="task-priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className="input">
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="task-project" className="label">Proyecto</label>
            <select id="task-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="input">
              <option value="">Sin proyecto</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="task-tags" className="label">Etiquetas</label>
            <input id="task-tags" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} placeholder="trabajo, salud" className="input" />
          </div>
          <div>
            <label htmlFor="task-estimate" className="label">Estimación (min)</label>
            <input id="task-estimate" type="number" min={1} value={estimate} onChange={(e) => setEstimate(e.target.value)} className="input" />
          </div>
        </div>

        <div>
          <p className="label">Subtareas</p>
          {subtasks.length > 0 && (
            <ul className="mb-2 space-y-1">
              {subtasks.map((s) => (
                <li key={s.id} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800/60">
                  <input
                    type="checkbox"
                    checked={s.done}
                    onChange={() =>
                      setSubtasks(subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)))
                    }
                    className="h-4 w-4 accent-indigo-600"
                    aria-label={`Completar ${s.title}`}
                  />
                  <span className={cn('flex-1 text-sm', s.done && 'text-zinc-400 line-through')}>{s.title}</span>
                  <button
                    type="button"
                    onClick={() => setSubtasks(subtasks.filter((x) => x.id !== s.id))}
                    aria-label={`Quitar ${s.title}`}
                    className="text-zinc-400 hover:text-rose-600"
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <input
              value={newSubtask}
              onChange={(e) => setNewSubtask(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addSubtask();
                }
              }}
              placeholder="Añadir subtarea y pulsar Enter"
              className="input"
              aria-label="Nueva subtarea"
            />
            <button type="button" onClick={addSubtask} className="btn-ghost shrink-0" aria-label="Añadir subtarea">
              <Plus size={15} />
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}