import type { Prisma } from "@prisma/client";
import { listCalendarIntervals } from "@/modules/calendar/calendar.service.js";
import {
  calculateFreeSlots,
  findConflicts,
  type CalendarConflict,
  type CalendarInterval,
  type TimeRange,
} from "@/shared/calendar/calendar-domain.js";
import {
  localDateTimeToInstant,
  startOfLocalDateInTimezone,
} from "@/shared/datetime/timezone.js";
import { ValidationError } from "@/shared/errors/app-error.js";

type CalendarAssistantDatabase = Pick<
  Prisma.TransactionClient,
  "availabilityRule" | "calendarEvent" | "task"
>;

export type CalendarConflictPeriod = "day" | "week";

function dateOffset(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10);
}

function localDate(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
    if (part.type !== "literal") result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function weekday(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay();
}

function localRange(date: string, days: number, timezone: string) {
  return {
    from: startOfLocalDateInTimezone(date, timezone),
    to: startOfLocalDateInTimezone(dateOffset(date, days), timezone),
  };
}

function localWeekStart(date: string) {
  return dateOffset(date, -((weekday(date) + 6) % 7));
}

function dateLabel(date: Date, timezone: string) {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

export async function getCalendarConflictsForPeriod(
  database: CalendarAssistantDatabase,
  userId: string,
  now: Date,
  timezone: string,
  period: CalendarConflictPeriod = "week",
  requestedDate?: string,
): Promise<{ from: Date; to: Date; conflicts: CalendarConflict[] }> {
  const anchor = requestedDate ?? localDate(now, timezone);
  const startDate = period === "week" ? localWeekStart(anchor) : anchor;
  const range = localRange(startDate, period === "week" ? 7 : 1, timezone);
  const intervals = await listCalendarIntervals(database, userId, range);
  return { ...range, conflicts: findConflicts(intervals) };
}

export async function findNextFreeCalendarSlot(
  database: CalendarAssistantDatabase,
  userId: string,
  timezone: string,
  from: Date,
  durationMinutes: number,
  excludeTaskId?: string,
): Promise<{ slot: TimeRange | null; hasWorkingHours: boolean }> {
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440) {
    throw new ValidationError("La duración debe estar entre 15 y 1440 minutos.");
  }
  const startDate = localDate(from, timezone);
  const dayCount = 14;
  const range = localRange(startDate, dayCount, timezone);
  const dates = Array.from({ length: dayCount }, (_, index) => dateOffset(startDate, index));
  const dayOfWeeks = [...new Set(dates.map(weekday))];
  const [rules, intervals] = await Promise.all([
    database.availabilityRule.findMany({
      where: { userId, dayOfWeek: { in: dayOfWeeks } },
      select: { dayOfWeek: true, startTime: true, endTime: true, type: true },
    }),
    listCalendarIntervals(database, userId, range, true),
  ]);
  const workWindows: TimeRange[] = [];
  const blockedWindows: CalendarInterval[] = [];

  for (const date of dates) {
    for (const rule of rules.filter((entry) => entry.dayOfWeek === weekday(date))) {
      const startAt = localDateTimeToInstant(date, rule.startTime, timezone);
      const endAt = localDateTimeToInstant(date, rule.endTime, timezone);
      if (!startAt || !endAt) {
        throw new ValidationError(`El horario configurado contiene una hora local inexistente el ${date}.`);
      }
      if (endAt <= startAt) {
        throw new ValidationError(`El horario configurado no es válido el ${date}.`);
      }
      if (rule.type === "working") workWindows.push({ startAt, endAt });
      else blockedWindows.push({
        id: `availability:${date}:${rule.type}:${rule.startTime}`,
        title: rule.type,
        startAt,
        endAt,
      });
    }
  }

  if (!workWindows.length) return { slot: null, hasWorkingHours: false };
  const busy = intervals.filter((item) => item.kind !== "task" || item.id !== excludeTaskId);
  const free = calculateFreeSlots(workWindows, [...busy, ...blockedWindows]);
  for (const interval of free) {
    const startAt = new Date(Math.max(interval.startAt.getTime(), from.getTime()));
    const endAt = new Date(startAt.getTime() + durationMinutes * 60_000);
    if (endAt <= interval.endAt) return { slot: { startAt, endAt }, hasWorkingHours: true };
  }

  return { slot: null, hasWorkingHours: true };
}

export function formatCalendarSlot(slot: TimeRange, timezone: string) {
  const date = dateLabel(slot.startAt, timezone);
  const formatter = new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${date}, ${formatter.format(slot.startAt)}–${formatter.format(slot.endAt)}`;
}

export function conflictSummary(conflicts: CalendarConflict[], timezone: string, limit = 10) {
  const formatter = new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    dateStyle: "short",
    timeStyle: "short",
  });
  const lines = conflicts.slice(0, limit).map(({ first, second }) =>
    `• «${first.title}» (${formatter.format(first.startAt!)}) y «${second.title}» (${formatter.format(second.startAt!)})`,
  );
  return lines;
}
