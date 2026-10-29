import { useState, type FormEvent } from 'react';
import { Modal } from '../common/Modal';
import { ColorPicker } from '../common/ColorPicker';
import { HABIT_ICONS } from '../../lib/icons';
import { habitService } from '../../services/habitService';
import { makeId } from '../../services/db';
import { todayISO } from '../../lib/date';
import { cn } from '../../lib/utils';
import type { Habit, HabitFrequency } from '../../types';

interface Props {
  habit?: Habit;
  onClose: () => void;
}

export function HabitForm({ habit, onClose }: Props) {
  const [name, setName] = useState(habit?.name ?? '');
  const [description, setDescription] = useState(habit?.description ?? '');
  const [icon, setIcon] = useState(habit?.icon ?? 'Target');
  const [color, setColor] = useState(habit?.color ?? 'indigo');
  const [frequency, setFrequency] = useState<HabitFrequency>(habit?.frequency ?? 'daily');
  const [target, setTarget] = useState(habit?.target ?? 3);
  const [reminderTime, setReminderTime] = useState(habit?.reminderTime ?? '');
  const [startDate, setStartDate] = useState(habit?.startDate ?? todayISO());
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [operationId] = useState(() => habit?.id ?? makeId());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Ponle un nombre al hábito.');
      return;
    }
    const input = {
      name: name.trim(),
      description: description.trim(),
      icon,
      color,
      frequency,
      target: frequency === 'daily' ? 1 : Math.min(7, Math.max(1, target)),
      reminderTime: reminderTime || null,
      startDate,
    };
    setIsSaving(true);
    setError(null);
    try {
      if (habit) await habitService.update(habit.id, input);
      else await habitService.create(input, operationId);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el hábito.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      title={habit ? 'Editar hábito' : 'Nuevo hábito'}
      onClose={onClose}
      closeDisabled={isSaving || isDeleting}
      footer={
        <>
          {habit && (
            <button
              type="button"
              className="btn-danger mr-auto"
              disabled={isDeleting}
              onClick={async () => {
                setError(null);
                setIsDeleting(true);
                try {
                  await habitService.remove(habit.id);
                  onClose();
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : 'No se pudo eliminar el hábito.');
                } finally {
                  setIsDeleting(false);
                }
              }}
            >
              {isDeleting ? 'Eliminando…' : 'Eliminar'}
            </button>
          )}
          <button type="button" onClick={onClose} className="btn-ghost" disabled={isSaving || isDeleting}>
            Cancelar
          </button>
          <button type="submit" form="habit-form" className="btn-primary" disabled={isDeleting || isSaving}>
            {isSaving ? 'Guardando…' : habit ? 'Guardar' : 'Crear hábito'}
          </button>
        </>
      }
    >
      <form id="habit-form" onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="habit-name" className="label">Nombre</label>
          <input
            id="habit-name"
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            placeholder="Ej.: Meditar"
            className="input"
          />
          {error && <p role="alert" className="mt-1.5 text-xs text-rose-600">{error}</p>}
        </div>

        <div>
          <label htmlFor="habit-desc" className="label">Descripción</label>
          <input id="habit-desc" value={description} onChange={(e) => setDescription(e.target.value)} className="input" />
        </div>

        <div>
          <p className="label">Icono</p>
          <div className="grid grid-cols-5 gap-2 sm:grid-cols-8">
            {Object.entries(HABIT_ICONS).map(([key, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setIcon(key)}
                aria-label={key}
                aria-pressed={icon === key}
                className={cn(
                  'grid h-10 place-items-center rounded-lg border transition',
                  icon === key
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50'
                    : 'border-zinc-200 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800',
                )}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="label">Color</p>
          <ColorPicker value={color} onChange={setColor} />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="habit-freq" className="label">Frecuencia</label>
            <select id="habit-freq" value={frequency} onChange={(e) => setFrequency(e.target.value as HabitFrequency)} className="input">
              <option value="daily">Diaria</option>
              <option value="weekly">Semanal</option>
            </select>
          </div>
          <div>
            <label htmlFor="habit-target" className="label">Veces por semana</label>
            <input
              id="habit-target"
              type="number"
              min={1}
              max={7}
              disabled={frequency === 'daily'}
              value={frequency === 'daily' ? 1 : target}
              onChange={(e) => setTarget(Number(e.target.value))}
              className="input disabled:opacity-50"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="habit-reminder" className="label">Recordatorio</label>
            <input id="habit-reminder" type="time" value={reminderTime} onChange={(e) => setReminderTime(e.target.value)} className="input" />
          </div>
          <div>
            <label htmlFor="habit-start" className="label">Fecha de inicio</label>
            <input id="habit-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input" />
          </div>
        </div>
      </form>
    </Modal>
  );
}