import { useState, type FormEvent } from 'react';
import { Modal } from '../common/Modal';
import { localDateTimeToIso } from '../../services/workspaceMapping';
import type { CalendarEventResource, CalendarEventUpdate } from '../../services/authApi';

interface Props {
  event: CalendarEventResource;
  timezone: string;
  onSave: (event: CalendarEventResource, update: CalendarEventUpdate) => Promise<void>;
  onClose: () => void;
}

function localParts(value: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value)).reduce<Record<string, string>>((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

export function CalendarEventEditor({ event, timezone, onSave, onClose }: Props) {
  const start = localParts(event.startAt, timezone);
  const end = localParts(event.endAt, timezone);
  const [title, setTitle] = useState(event.title);
  const [startDate, setStartDate] = useState(start.date);
  const [startTime, setStartTime] = useState(start.time);
  const [endDate, setEndDate] = useState(end.date);
  const [endTime, setEndTime] = useState(end.time);
  const [allDay, setAllDay] = useState(event.allDay);
  const [description, setDescription] = useState(event.description ?? '');
  const [location, setLocation] = useState(event.location ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    if (!title.trim()) {
      setError('Escribe un título para el evento.');
      return;
    }

    const startAt = localDateTimeToIso(startDate, allDay ? '00:00' : startTime, timezone);
    const endAt = localDateTimeToIso(endDate, allDay ? '00:00' : endTime, timezone);
    if (!startAt || !endAt || Date.parse(endAt) <= Date.parse(startAt)) {
      setError('La fecha y hora de finalización deben ser posteriores al inicio.');
      return;
    }

    const update: CalendarEventUpdate = {};
    if (title.trim() !== event.title) update.title = title.trim();
    if (startAt !== event.startAt) update.startAt = startAt;
    if (endAt !== event.endAt) update.endAt = endAt;
    if (allDay !== event.allDay) update.allDay = allDay;
    const nextDescription = description.trim() || null;
    const nextLocation = location.trim() || null;
    if (nextDescription !== (event.description ?? null)) update.description = nextDescription;
    if (nextLocation !== (event.location ?? null)) update.location = nextLocation;
    if (Object.keys(update).length === 0) {
      onClose();
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave(event, update);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el evento.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Editar evento"
      onClose={onClose}
      closeDisabled={saving}
      sidePanel
      footer={(
        <>
          <button type="button" onClick={onClose} className="btn-ghost" disabled={saving}>Cancelar</button>
          <button type="submit" form="calendar-event-form" className="btn-primary" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </>
      )}
    >
      <form id="calendar-event-form" onSubmit={handleSubmit} className="space-y-4">
        {event.importSourceId && (
          <p className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-[var(--text-dim)]">
            Evento importado desde ICS. Los cambios se guardan en ORION y se protegen frente a futuras importaciones.
          </p>
        )}
        <div>
          <label htmlFor="calendar-event-title" className="label">Título</label>
          <input
            id="calendar-event-title"
            autoFocus
            required
            value={title}
            onChange={(inputEvent) => setTitle(inputEvent.target.value)}
            className="input"
          />
        </div>
        <div>
          <label htmlFor="calendar-event-description" className="label">Descripción</label>
          <textarea
            id="calendar-event-description"
            rows={5}
            value={description}
            onChange={(inputEvent) => setDescription(inputEvent.target.value)}
            className="input min-h-24 resize-y"
          />
        </div>
        <div>
          <label htmlFor="calendar-event-location" className="label">Ubicación</label>
          <input
            id="calendar-event-location"
            value={location}
            onChange={(inputEvent) => setLocation(inputEvent.target.value)}
            className="input"
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--text-dim)]">
          <input type="checkbox" checked={allDay} onChange={(inputEvent) => setAllDay(inputEvent.target.checked)} />
          Todo el día
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="calendar-event-start-date" className="label">Fecha de inicio</label>
            <input id="calendar-event-start-date" type="date" value={startDate} onChange={(inputEvent) => setStartDate(inputEvent.target.value)} className="input" />
          </div>
          {!allDay && (
            <div>
              <label htmlFor="calendar-event-start-time" className="label">Hora de inicio ({timezone})</label>
              <input id="calendar-event-start-time" type="time" value={startTime} onChange={(inputEvent) => setStartTime(inputEvent.target.value)} className="input" />
            </div>
          )}
          <div>
            <label htmlFor="calendar-event-end-date" className="label">Fecha de finalización</label>
            <input id="calendar-event-end-date" type="date" value={endDate} onChange={(inputEvent) => setEndDate(inputEvent.target.value)} className="input" />
          </div>
          {!allDay && (
            <div>
              <label htmlFor="calendar-event-end-time" className="label">Hora de finalización</label>
              <input id="calendar-event-end-time" type="time" value={endTime} onChange={(inputEvent) => setEndTime(inputEvent.target.value)} className="input" />
            </div>
          )}
        </div>
        {error && <p role="alert" className="text-sm text-[var(--err)]">{error}</p>}
      </form>
    </Modal>
  );
}
