import { localDateTimeToIso } from '../services/workspaceMapping';

export type LocalSchedule = {
  dueDate: string;
  dueTime: string;
  dueEndTime: string | null;
  estimateMin: number | null;
};

export function calendarMinuteOfDay(hour: number, minute: number): number {
  if (
    !Number.isInteger(hour) || hour < 0 || hour > 23 ||
    !Number.isInteger(minute) || minute < 0 || minute > 59
  ) {
    throw new RangeError('Calendar hour and minute must be valid');
  }
  return hour * 60 + minute;
}

export function calendarMinuteOffset(
  hour: number,
  minute: number,
  slotMinutes: number,
  rowHeight: number,
): number {
  if (
    !Number.isFinite(slotMinutes) || slotMinutes <= 0 ||
    !Number.isFinite(rowHeight) || rowHeight <= 0
  ) {
    throw new RangeError('Calendar time and grid dimensions must be valid');
  }
  return (calendarMinuteOfDay(hour, minute) / slotMinutes) * rowHeight;
}

function dateOffset(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const result = new Date(Date.UTC(year!, month! - 1, day! + days));
  return result.toISOString().slice(0, 10);
}

function formatLocalInstant(instant: Date, timezone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant).reduce<Record<string, string>>((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

export function snapToQuarterHour(minutes: number): number {
  if (!Number.isFinite(minutes)) throw new RangeError('Minutes must be finite');
  return Math.max(0, Math.min(24 * 60, Math.round(minutes / 15) * 15));
}

export function shiftCalendarSchedule(
  date: string,
  time: string,
  durationMinutes: number | null,
  dayDelta: number,
  minuteDelta: number,
  timezone: string,
): LocalSchedule {
  if (!Number.isInteger(dayDelta) || !Number.isInteger(minuteDelta)) {
    throw new RangeError('Schedule shifts must be whole minutes and days');
  }
  if (durationMinutes !== null && (!Number.isInteger(durationMinutes) || durationMinutes < 1)) {
    throw new RangeError('Duration must be a positive whole number of minutes');
  }
  const [hours, minutes] = time.split(':').map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours! < 0 || hours! > 23 || minutes! < 0 || minutes! > 59) {
    throw new RangeError(`Invalid local time: ${time}`);
  }

  const shiftedMinutes = hours! * 60 + minutes! + minuteDelta;
  const normalizedDayDelta = dayDelta + Math.floor(shiftedMinutes / (24 * 60));
  const wallMinutes = ((shiftedMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const dueDate = dateOffset(date, normalizedDayDelta);
  const dueTime = `${String(Math.floor(wallMinutes / 60)).padStart(2, '0')}:${String(wallMinutes % 60).padStart(2, '0')}`;
  const startIso = localDateTimeToIso(dueDate, dueTime, timezone);
  if (!startIso) throw new Error(`The local time ${dueDate} ${dueTime} does not exist in ${timezone}`);
  if (durationMinutes === null) {
    return { dueDate, dueTime, dueEndTime: null, estimateMin: null };
  }

  const endInstant = new Date(new Date(startIso).getTime() + durationMinutes * 60_000);
  const end = formatLocalInstant(endInstant, timezone);
  return {
    dueDate,
    dueTime,
    dueEndTime: end.time,
    estimateMin: durationMinutes,
  };
}

export function resizeCalendarSchedule(
  date: string,
  time: string,
  durationMinutes: number,
  minuteDelta: number,
  timezone: string,
): LocalSchedule {
  const nextDuration = Math.max(15, Math.round((durationMinutes + minuteDelta) / 15) * 15);
  return shiftCalendarSchedule(date, time, nextDuration, 0, 0, timezone);
}
