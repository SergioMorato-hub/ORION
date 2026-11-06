import { Prisma } from "@prisma/client";
import { prisma } from "@/shared/database/prisma.js";
import { ConflictError, NotFoundError, ValidationError } from "@/shared/errors/app-error.js";
import { findConflicts, taskCalendarEndAt, type CalendarInterval } from "@/shared/calendar/calendar-domain.js";
import type {
  CalendarRangeQuery,
  CreateCalendarEventInput,
  CreateCalendarInput,
  UpdateCalendarEventInput,
} from "./calendar.schemas.js";

function isUniqueConstraintError(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function listCalendars(userId: string) {
  return prisma.calendar.findMany({
    where: { userId },
    orderBy: { name: "asc" },
  });
}

export async function createCalendar(userId: string, input: CreateCalendarInput) {
  const existing = await prisma.calendar.findUnique({ where: { id: input.id } });
  if (existing) {
    if (existing.userId !== userId) {
      throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador del calendario ya está en uso.");
    }
    return existing;
  }
  try {
    return await prisma.calendar.create({
      data: { ...input, userId, provider: "internal" },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const existing = await prisma.calendar.findUnique({ where: { id: input.id } });
    if (!existing) throw error;
    if (existing.userId !== userId) {
      throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador del calendario ya está en uso.");
    }
    return existing;
  }
}

export async function listCalendarEvents(userId: string, range: CalendarRangeQuery) {
  return prisma.calendarEvent.findMany({
    where: {
      calendar: { userId },
      startAt: { lt: range.to },
      endAt: { gt: range.from },
    },
    orderBy: [{ startAt: "asc" }, { id: "asc" }],
  });
}

async function getOwnedCalendarOrThrow(userId: string, calendarId: string) {
  const calendar = await prisma.calendar.findUnique({ where: { id: calendarId } });
  if (!calendar || calendar.userId !== userId) throw new NotFoundError("Calendar");
  return calendar;
}

async function getOwnedEventOrThrow(userId: string, eventId: string) {
  const event = await prisma.calendarEvent.findUnique({ where: { id: eventId } });
  if (!event) throw new NotFoundError("Calendar event");
  await getOwnedCalendarOrThrow(userId, event.calendarId);
  return event;
}

export async function createCalendarEvent(userId: string, input: CreateCalendarEventInput) {
  await getOwnedCalendarOrThrow(userId, input.calendarId);
  const existing = await prisma.calendarEvent.findUnique({ where: { id: input.id } });
  if (existing) {
    await getOwnedCalendarOrThrow(userId, existing.calendarId);
    if (existing.calendarId !== input.calendarId) {
      throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador del evento ya está en uso.");
    }
    return existing;
  }
  try {
    return await prisma.calendarEvent.create({
      data: { ...input, allDay: input.allDay ?? false },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const existing = await prisma.calendarEvent.findUnique({ where: { id: input.id } });
    if (!existing) throw error;
    await getOwnedCalendarOrThrow(userId, existing.calendarId);
    if (existing.calendarId !== input.calendarId) {
      throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador del evento ya está en uso.");
    }
    return existing;
  }
}

export async function updateCalendarEvent(
  userId: string,
  eventId: string,
  input: UpdateCalendarEventInput,
) {
  const existing = await getOwnedEventOrThrow(userId, eventId);
  const startAt = input.startAt ?? existing.startAt;
  const endAt = input.endAt ?? existing.endAt;
  if (endAt <= startAt) {
    throw new ValidationError("La hora de finalización debe ser posterior a la de inicio.");
  }
  const editedFields = (["title", "startAt", "endAt", "allDay", "description", "location"] as const)
    .filter((field) => input[field] !== undefined);
  const data = existing.importSourceId
    ? {
      ...input,
      locallyEditedFields: {
        set: [...new Set([...existing.locallyEditedFields, ...editedFields])],
      },
    }
    : input;
  const updated = await prisma.calendarEvent.updateMany({
    where: {
      id: eventId,
      calendarId: existing.calendarId,
      title: existing.title,
      startAt: existing.startAt,
      endAt: existing.endAt,
      allDay: existing.allDay,
    },
    data,
  });
  if (updated.count !== 1) {
    throw new ConflictError("CALENDAR_EVENT_MODIFIED", "El evento cambió en otro dispositivo. Actualiza la agenda e inténtalo de nuevo.");
  }
  const event = await prisma.calendarEvent.findUnique({ where: { id: eventId } });
  if (!event) throw new NotFoundError("Calendar event");
  return event;
}

export async function deleteCalendarEvent(userId: string, eventId: string) {
  await getOwnedEventOrThrow(userId, eventId);
  await prisma.calendarEvent.delete({ where: { id: eventId } });
}

export async function listCalendarIntervals(
  database: Pick<Prisma.TransactionClient, "calendarEvent" | "task">,
  userId: string,
  range: { from: Date; to: Date },
  includeAllDayEvents = false,
) {
  const [events, tasks] = await Promise.all([
    database.calendarEvent.findMany({
      where: {
        calendar: { userId },
        ...(includeAllDayEvents ? {} : { allDay: false }),
        startAt: { lt: range.to },
        endAt: { gt: range.from },
      },
      orderBy: [{ startAt: "asc" }, { id: "asc" }],
      select: { id: true, title: true, startAt: true, endAt: true },
    }),
    database.task.findMany({
      where: {
        userId,
        status: { in: ["TODO", "IN_PROGRESS"] },
        dueAt: { lt: range.to, not: null },
        OR: [
          { endAt: { gt: range.from } },
          {
            endAt: null,
            estimatedDuration: { gt: 0 },
            dueAt: { gt: new Date(range.from.getTime() - 24 * 60 * 60 * 1000) },
          },
        ],
      },
      orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      select: { id: true, title: true, dueAt: true, endAt: true, estimatedDuration: true },
    }),
  ]);
  const intervals: CalendarInterval[] = [
    ...events.map((event) => ({
      id: event.id,
      title: event.title,
      startAt: event.startAt,
      endAt: event.endAt,
      kind: "event" as const,
    })),
    ...tasks.flatMap((task) => {
      const endAt = taskCalendarEndAt(task);
      return endAt ? [{
        id: task.id,
        title: task.title,
        startAt: task.dueAt,
        endAt,
        kind: "task" as const,
      }] : [];
    }),
  ];
  return intervals;
}

export async function listCalendarConflicts(userId: string, range: CalendarRangeQuery) {
  const intervals = await listCalendarIntervals(prisma, userId, range);
  const conflicts = findConflicts(intervals);
  return {
    from: range.from,
    to: range.to,
    conflicts,
    conflictCount: conflicts.length,
  };
}
