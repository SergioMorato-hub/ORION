import { createHash } from "node:crypto";
import ICAL from "ical.js";
import {
  localDateTimeToInstant,
  startOfLocalDateInTimezone,
  startOfNextLocalDateInTimezone,
} from "@/shared/datetime/timezone.js";

export const MAX_ICS_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ICS_COMPONENTS = 5_000;
export const MAX_ICS_EXPANDED_EVENTS = 10_000;
export const MAX_ICS_RECURRENCE_SCAN = 10_000;
export const MAX_ICS_RANGE_DAYS = 456;

export const DEFAULT_ICS_RECURRENCE_WINDOW = {
  pastDays: 90,
  futureDays: 365,
} as const;

export const ICS_UNDO_RETENTION_DAYS = 30;

export type IcsCalendarEvent = {
  externalUid: string;
  recurrenceKey: string;
  recurrenceId: Date | null;
  sequence: number;
  lastModified: Date | null;
  title: string;
  description: string | null;
  location: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  rrule: string | null;
  status: "confirmed" | "cancelled";
  contentHash: string;
  id?: string;
};

export type IcsImportIssue = {
  externalUid: string | null;
  reason: string;
};

export type IcsParseResult = {
  sourceName: string | null;
  events: IcsCalendarEvent[];
  errors: IcsImportIssue[];
  warnings: IcsImportIssue[];
};

export type ParseIcsOptions = {
  timezone: string;
  from: Date;
  to: Date;
};

export type IcsCalendarRecord = {
  id: string;
  title: string;
  startAt: Date;
  endAt: Date;
  source: string;
};

export type IcsImportClassification = {
  created: IcsCalendarEvent[];
  updated: IcsCalendarEvent[];
  unchanged: IcsCalendarEvent[];
  stale: IcsCalendarEvent[];
  disappeared: IcsCalendarEvent[];
  possibleDuplicates: Array<{
    incomingUid: string;
    existingEventId: string;
    title: string;
  }>;
};

type IcalTime = InstanceType<typeof ICAL.Time>;
type IcalComponent = InstanceType<typeof ICAL.Component>;
type IcalEvent = InstanceType<typeof ICAL.Event>;

type ParsedComponent = {
  event: IcalEvent;
  externalUid: string;
  start: Date;
  end: Date;
  recurrenceId: Date | null;
  recurrenceKey: string;
  allDay: boolean;
  rrule: string | null;
  status: "confirmed" | "cancelled";
  normalized: Omit<IcsCalendarEvent, "contentHash" | "id">;
};

function normalizedText(value: string | null | undefined): string | null {
  if (!value) return null;
  const withoutMarkup = value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<[^>]*>/g, "");
  const cleaned = withoutMarkup.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return cleaned || null;
}

function canonicalContent(event: Omit<IcsCalendarEvent, "contentHash" | "id">): string {
  return JSON.stringify({
    externalUid: event.externalUid,
    recurrenceKey: event.recurrenceKey,
    title: event.title.trim(),
    description: event.description?.trim() ?? null,
    location: event.location?.trim() ?? null,
    startAt: event.startAt.toISOString(),
    endAt: event.endAt.toISOString(),
    allDay: event.allDay,
    rrule: event.rrule,
    status: event.status,
  });
}

export function hashIcsEvent(event: IcsCalendarEvent): string {
  return createHash("sha256").update(canonicalContent(event)).digest("hex");
}

function timeZoneName(property: InstanceType<typeof ICAL.Property>, time: IcalTime): string | null {
  const tzid = property.getFirstParameter("tzid");
  if (tzid) return tzid;
  return time.zone.tzid === "UTC" ? "UTC" : null;
}

function localDate(time: IcalTime): string {
  return [
    time.year.toString().padStart(4, "0"),
    time.month.toString().padStart(2, "0"),
    time.day.toString().padStart(2, "0"),
  ].join("-");
}

function localTime(time: IcalTime): string {
  return `${time.hour.toString().padStart(2, "0")}:${time.minute.toString().padStart(2, "0")}`;
}

function toInstant(
  time: IcalTime,
  property: InstanceType<typeof ICAL.Property>,
  timezone: string,
  calendar: IcalComponent,
): Date {
  if (time.isDate) return startOfLocalDateInTimezone(localDate(time), timezone);

  const tzid = timeZoneName(property, time);
  if (tzid === "UTC") return time.toJSDate();

  if (tzid) {
    let isIanaTimezone = true;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tzid });
    } catch {
      isIanaTimezone = false;
    }
    if (isIanaTimezone) {
      const local = localDateTimeToInstant(localDate(time), localTime(time), tzid);
      if (!local) {
        throw new RangeError(`La hora local ${localDate(time)} ${localTime(time)} no existe en ${tzid}.`);
      }
      return new Date(local.getTime() + time.second * 1_000);
    }
    if (calendar.getTimeZoneByID(tzid)) return time.toJSDate();
    throw new RangeError(`La zona horaria ICS "${tzid}" no es válida o no está incluida.`);
  }

  const local = localDateTimeToInstant(localDate(time), localTime(time), timezone);
  if (!local) {
    throw new RangeError(`La hora local ${localDate(time)} ${localTime(time)} no existe en ${timezone}.`);
  }
  return new Date(local.getTime() + time.second * 1_000);
}

function eventDateRange(
  event: IcalEvent,
  startTime: IcalTime,
  timezone: string,
  calendar: IcalComponent,
): { startAt: Date; endAt: Date; allDay: boolean } {
  const startProperty = event.component.getFirstProperty("dtstart");
  const endProperty = event.component.getFirstProperty("dtend");
  if (!startProperty) throw new RangeError("Falta DTSTART.");

  const startDate = startTime;
  const endDate = startTime.clone();
  endDate.addDuration(event.duration);
  const startAt = toInstant(startDate, startProperty, timezone, calendar);
  const endAt = endProperty
    ? toInstant(endDate, endProperty, timezone, calendar)
    : event.duration.toSeconds() === 0
      ? new Date(startAt.getTime())
      : toInstant(endDate, startProperty, timezone, calendar);
  if (endAt <= startAt) {
    throw new RangeError("La fecha de fin debe ser posterior al inicio.");
  }
  return { startAt, endAt, allDay: startDate.isDate };
}

function isInRange(startAt: Date, endAt: Date, range: Pick<ParseIcsOptions, "from" | "to">): boolean {
  return startAt < range.to && endAt > range.from;
}

function toNormalizedEvent(
  parsed: ParsedComponent,
  startAt: Date,
  endAt: Date,
  recurrenceKey: string,
): IcsCalendarEvent {
  const base = { ...parsed.normalized, startAt, endAt, recurrenceKey };
  return { ...base, contentHash: hashIcsEvent({ ...base, contentHash: "" }) };
}

function parseComponent(
  component: IcalComponent,
  externalUid: string,
  timezone: string,
  calendar: IcalComponent,
): ParsedComponent {
  const event = new ICAL.Event(component);
  const startProperty = component.getFirstProperty("dtstart");
  if (!startProperty) throw new RangeError("Falta DTSTART.");

  const start = toInstant(event.startDate, startProperty, timezone, calendar);
  const recurrenceProperty = component.getFirstProperty("recurrence-id");
  const recurrenceId = recurrenceProperty
    ? toInstant(event.recurrenceId, recurrenceProperty, timezone, calendar)
    : null;
  const recurrenceKey = recurrenceId?.toISOString() ?? "";
  const { startAt, endAt, allDay } = eventDateRange(event, event.startDate, timezone, calendar);
  const statusValue = String(component.getFirstPropertyValue("status") ?? "CONFIRMED").toUpperCase();
  const sequenceValue = Number(component.getFirstPropertyValue("sequence") ?? 0);
  const lastModifiedProperty = component.getFirstProperty("last-modified");
  const lastModifiedValue = lastModifiedProperty?.getFirstValue() as IcalTime | null;
  const lastModified = lastModifiedValue && typeof lastModifiedValue === "object" && "toJSDate" in lastModifiedValue
    ? lastModifiedValue.toJSDate()
    : null;
  const rruleValue = component.getFirstPropertyValue("rrule");
  const rrule = rruleValue && typeof rruleValue === "object" && "toString" in rruleValue
    ? rruleValue.toString()
    : null;
  const normalized = {
    externalUid,
    recurrenceKey,
    recurrenceId,
    sequence: Number.isSafeInteger(sequenceValue) && sequenceValue >= 0 ? sequenceValue : 0,
    lastModified,
    title: normalizedText(event.summary) ?? "(Sin título)",
    description: normalizedText(event.description),
    location: normalizedText(event.location),
    startAt,
    endAt,
    allDay,
    rrule,
    status: statusValue === "CANCELLED" ? "cancelled" as const : "confirmed" as const,
  };
  return { event, externalUid, start, end: endAt, recurrenceId, recurrenceKey, allDay, rrule, status: normalized.status, normalized };
}

function recurrenceKey(time: IcalTime, event: IcalEvent, timezone: string, calendar: IcalComponent): string {
  const property = event.component.getFirstProperty("dtstart");
  if (!property) throw new RangeError("Falta DTSTART.");
  return toInstant(time, property, timezone, calendar).toISOString();
}

function componentUid(component: IcalComponent): string | null {
  const uid = component.getFirstPropertyValue("uid");
  return typeof uid === "string" && uid.trim() ? uid.trim() : null;
}

function validateRange(options: ParseIcsOptions): void {
  if (!Number.isFinite(options.from.getTime()) || !Number.isFinite(options.to.getTime()) || options.to <= options.from) {
    throw new RangeError("El rango ICS debe tener fechas válidas y el fin debe ser posterior al inicio.");
  }
  const maximumRangeMs = MAX_ICS_RANGE_DAYS * 86_400_000 + 2 * 60 * 60 * 1_000;
  if (options.to.getTime() - options.from.getTime() > maximumRangeMs) {
    throw new RangeError(`El rango de recurrencias no puede superar ${MAX_ICS_RANGE_DAYS} días.`);
  }
  new Intl.DateTimeFormat("en-US", { timeZone: options.timezone });
}

function shiftLocalDate(date: Date, timezone: string, days: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
    if (part.type !== "literal") result[part.type] = part.value;
    return result;
  }, {});
  const shifted = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + days));
  return [
    shifted.getUTCFullYear().toString().padStart(4, "0"),
    (shifted.getUTCMonth() + 1).toString().padStart(2, "0"),
    shifted.getUTCDate().toString().padStart(2, "0"),
  ].join("-");
}

export function defaultIcsRecurrenceRange(now: Date, timezone: string): { from: Date; to: Date } {
  if (!Number.isFinite(now.getTime())) throw new RangeError("La fecha actual debe ser válida.");
  new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  const firstDate = shiftLocalDate(now, timezone, -DEFAULT_ICS_RECURRENCE_WINDOW.pastDays);
  const lastDate = shiftLocalDate(now, timezone, DEFAULT_ICS_RECURRENCE_WINDOW.futureDays);
  return {
    from: startOfLocalDateInTimezone(firstDate, timezone),
    to: startOfNextLocalDateInTimezone(lastDate, timezone),
  };
}

export function parseIcsCalendar(text: string, options: ParseIcsOptions): IcsParseResult {
  validateRange(options);
  if (Buffer.byteLength(text, "utf8") > MAX_ICS_FILE_BYTES) {
    throw new RangeError(`El archivo ICS supera el límite de ${MAX_ICS_FILE_BYTES} bytes.`);
  }

  let jCal: unknown[];
  try {
    jCal = ICAL.parse(text) as unknown[];
  } catch (error) {
    throw new Error("El contenido no es un calendario ICS válido.", { cause: error });
  }

  const calendar = new ICAL.Component(jCal);
  if (calendar.name !== "vcalendar") throw new Error("El contenido no contiene un VCALENDAR válido.");
  const components = calendar.getAllSubcomponents("vevent");
  if (components.length > MAX_ICS_COMPONENTS) {
    throw new RangeError(`El ICS contiene más de ${MAX_ICS_COMPONENTS} eventos.`);
  }

  const errors: IcsImportIssue[] = [];
  const warnings: IcsImportIssue[] = [];
  const parsed: ParsedComponent[] = [];
  const seenMissingUids = new Set<string>();

  for (const component of components) {
    try {
      const startProperty = component.getFirstProperty("dtstart");
      const endProperty = component.getFirstProperty("dtend");
      const marker = new ICAL.Event(component);
      if (
        startProperty
        && endProperty
        && marker.startDate
        && marker.endDate
        && toInstant(marker.startDate, startProperty, options.timezone, calendar).getTime()
          === toInstant(marker.endDate, endProperty, options.timezone, calendar).getTime()
      ) {
        warnings.push({
          externalUid: componentUid(component),
          reason: "Evento con DTSTART y DTEND idénticos (duración cero); se omitió como marcador de fecha límite.",
        });
        continue;
      }

      const suppliedUid = componentUid(component);
      const base = parseComponent(component, suppliedUid ?? "pending-uid", options.timezone, calendar);
      const syntheticUid = `urn:orion:ics:missing:${createHash("sha256")
        .update(canonicalContent(base.normalized))
        .digest("hex")}`;
      const item = suppliedUid ? base : parseComponent(component, syntheticUid, options.timezone, calendar);
      if (!suppliedUid && !seenMissingUids.has(syntheticUid)) {
        warnings.push({
          externalUid: syntheticUid,
          reason: "Evento sin UID; se asignó una identidad sintética basada en su contenido y los eventos idénticos se deduplican.",
        });
        seenMissingUids.add(syntheticUid);
      }
      parsed.push(item);
    } catch (error) {
      errors.push({
        externalUid: componentUid(component),
        reason: error instanceof Error ? error.message : "No se pudo interpretar el evento ICS.",
      });
    }
  }

  const byUid = new Map<string, ParsedComponent[]>();
  for (const item of parsed) {
    const group = byUid.get(item.externalUid) ?? [];
    group.push(item);
    byUid.set(item.externalUid, group);
  }

  const events: IcsCalendarEvent[] = [];
  let expandedCount = 0;
  for (const [uid, group] of byUid) {
    const masters = group.filter((item) => item.recurrenceId === null);
    const exceptions = group.filter((item) => item.recurrenceId !== null);
    const exceptionByKey = new Map<string, ParsedComponent>();
    for (const exception of exceptions) {
      if (exceptionByKey.has(exception.recurrenceKey)) {
        errors.push({ externalUid: uid, reason: `Hay una RECURRENCE-ID duplicada (${exception.recurrenceKey}).` });
      } else {
        exceptionByKey.set(exception.recurrenceKey, exception);
      }
    }
    const emittedForUid = new Set<string>();
    const emit = (item: ParsedComponent, startAt: Date, endAt: Date, key: string) => {
      const identity = `${uid}\u0000${key}`;
      if (emittedForUid.has(identity)) {
        if (uid.startsWith("urn:orion:ics:missing:")) return;
        errors.push({ externalUid: uid, reason: `Evento duplicado para la clave de recurrencia "${key}".` });
        return;
      }
      emittedForUid.add(identity);
      if (item.status === "cancelled" || !isInRange(startAt, endAt, options)) return;
      expandedCount += 1;
      if (expandedCount > MAX_ICS_EXPANDED_EVENTS) {
        throw new RangeError(`La expansión supera el límite de ${MAX_ICS_EXPANDED_EVENTS} ocurrencias.`);
      }
      events.push(toNormalizedEvent(item, startAt, endAt, key));
    };

    for (const master of masters) {
      const recurring = master.event.isRecurring();
      if (!recurring) {
        emit(master, master.normalized.startAt, master.normalized.endAt, "");
        continue;
      }
      const iterator = master.event.iterator();
      let scanned = 0;
      while (!iterator.complete) {
        if (++scanned > MAX_ICS_RECURRENCE_SCAN) {
          throw new RangeError(`La serie "${uid}" supera el límite de ${MAX_ICS_RECURRENCE_SCAN} recurrencias examinadas.`);
        }
        const occurrence = iterator.next();
        if (!occurrence) break;
        const originalStart = toInstant(
          occurrence,
          master.event.component.getFirstProperty("dtstart")!,
          options.timezone,
          calendar,
        );
        if (originalStart >= options.to) break;
        const key = recurrenceKey(occurrence, master.event, options.timezone, calendar);
        const override = exceptionByKey.get(key);
        if (override) {
          emit(override, override.normalized.startAt, override.normalized.endAt, key);
        } else {
          try {
            const range = eventDateRange(master.event, occurrence, options.timezone, calendar);
            emit(master, range.startAt, range.endAt, key);
          } catch (error) {
            errors.push({
              externalUid: uid,
              reason: error instanceof Error ? error.message : "Ocurrencia recurrente inválida.",
            });
          }
        }
      }
    }

    for (const exception of exceptions) {
      if (!emittedForUid.has(`${uid}\u0000${exception.recurrenceKey}`)) {
        emit(exception, exception.normalized.startAt, exception.normalized.endAt, exception.recurrenceKey);
      }
    }
  }

  return {
    sourceName: normalizedText(String(calendar.getFirstPropertyValue("x-wr-calname") ?? "")),
    events,
    errors,
    warnings,
  };
}

function identity(event: Pick<IcsCalendarEvent, "externalUid" | "recurrenceKey">): string {
  return `${event.externalUid}\u0000${event.recurrenceKey}`;
}

function normalizedTitle(title: string): string {
  return title.trim().toLocaleLowerCase("es");
}

export function classifyIcsImport(input: {
  incoming: IcsCalendarEvent[];
  existingImported: IcsCalendarEvent[];
  existingCalendar: IcsCalendarRecord[];
  range: Pick<ParseIcsOptions, "from" | "to">;
}): IcsImportClassification {
  const result: IcsImportClassification = {
    created: [],
    updated: [],
    unchanged: [],
    stale: [],
    disappeared: [],
    possibleDuplicates: [],
  };
  const existingByKey = new Map(input.existingImported.map((item) => [identity(item), item]));
  const incomingKeys = new Set<string>();

  for (const incoming of input.incoming) {
    const key = identity(incoming);
    incomingKeys.add(key);
    const existing = existingByKey.get(key);
    if (!existing) {
      const possibleDuplicate = input.existingCalendar.find((item) =>
        normalizedTitle(item.title) === normalizedTitle(incoming.title)
        && item.startAt.getTime() === incoming.startAt.getTime()
        && item.endAt.getTime() === incoming.endAt.getTime(),
      );
      if (possibleDuplicate) {
        result.possibleDuplicates.push({
          incomingUid: incoming.externalUid,
          existingEventId: possibleDuplicate.id,
          title: incoming.title,
        });
      } else {
        result.created.push(incoming);
      }
      continue;
    }
    if (existing.contentHash === incoming.contentHash) {
      result.unchanged.push(incoming);
    } else if (
      incoming.sequence < existing.sequence
      || (incoming.lastModified && existing.lastModified && incoming.lastModified < existing.lastModified)
    ) {
      result.stale.push(incoming);
    } else {
      result.updated.push(incoming);
    }
  }

  for (const existing of input.existingImported) {
    if (!incomingKeys.has(identity(existing)) && isInRange(existing.startAt, existing.endAt, input.range)) {
      result.disappeared.push(existing);
    }
  }

  return result;
}
