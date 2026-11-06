import { z } from "zod/v4";

const resourceIdSchema = z.string().trim().min(1).max(64);
const instantSchema = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const createCalendarSchema = z.object({
  id: resourceIdSchema,
  name: z.string().trim().min(1).max(120),
});
export type CreateCalendarInput = z.infer<typeof createCalendarSchema>;

const eventFields = {
  title: z.string().trim().min(1).max(300),
  startAt: instantSchema,
  endAt: instantSchema,
  allDay: z.boolean().optional(),
};

export const createCalendarEventSchema = z.object({
  id: resourceIdSchema,
  calendarId: resourceIdSchema,
  ...eventFields,
}).refine((event) => event.endAt > event.startAt, {
  message: "La hora de finalización debe ser posterior a la de inicio.",
  path: ["endAt"],
});
export type CreateCalendarEventInput = z.infer<typeof createCalendarEventSchema>;

export const updateCalendarEventSchema = z.object({
  title: eventFields.title.optional(),
  startAt: eventFields.startAt.optional(),
  endAt: eventFields.endAt.optional(),
  allDay: eventFields.allDay,
  description: z.string().max(20_000).nullable().optional(),
  location: z.string().max(500).nullable().optional(),
}).refine((event) => Object.keys(event).length > 0, {
  message: "Indica al menos un campo que quieras actualizar.",
}).refine((event) => (
  event.startAt === undefined ||
  event.endAt === undefined ||
  event.endAt > event.startAt
), {
  message: "La hora de finalización debe ser posterior a la de inicio.",
  path: ["endAt"],
});
export type UpdateCalendarEventInput = z.infer<typeof updateCalendarEventSchema>;

export const calendarEventIdParamsSchema = z.object({ id: resourceIdSchema });
export const calendarImportParamsSchema = z.object({ calendarId: resourceIdSchema });
export const calendarImportUndoParamsSchema = z.object({
  calendarId: resourceIdSchema,
  requestKey: z.uuid(),
});

export const calendarRangeQuerySchema = z.object({
  from: instantSchema,
  to: instantSchema,
}).refine((range) => (
  !(range.from instanceof Date) ||
  !(range.to instanceof Date) ||
  range.to > range.from
), {
  message: "El final del rango debe ser posterior al inicio.",
  path: ["to"],
}).refine((range) => (
  !(range.from instanceof Date) ||
  !(range.to instanceof Date) ||
  range.to.getTime() - range.from.getTime() <= 367 * 24 * 60 * 60 * 1000
), {
  message: "El rango del calendario no puede superar 367 días.",
  path: ["to"],
});
export type CalendarRangeQuery = z.infer<typeof calendarRangeQuerySchema>;
