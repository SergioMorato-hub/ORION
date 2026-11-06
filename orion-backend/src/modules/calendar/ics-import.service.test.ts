import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  classifyIcsImport,
  defaultIcsRecurrenceRange,
  hashIcsEvent,
  parseIcsCalendar,
  type IcsCalendarEvent,
  ICS_UNDO_RETENTION_DAYS,
} from "./ics-import.service.js";

const timezone = "Europe/Madrid";
const from = new Date("2026-10-01T00:00:00.000Z");
const to = new Date("2027-01-01T00:00:00.000Z");

function calendar(events: string, properties = "") {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ORION tests//ICS Import//ES",
    properties,
    events,
    "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
}

function vevent(properties: string) {
  return `BEGIN:VEVENT\r\n${properties}\r\nEND:VEVENT`;
}

function event(
  externalUid: string,
  overrides: Partial<IcsCalendarEvent> = {},
): IcsCalendarEvent {
  return {
    externalUid,
    recurrenceKey: "",
    recurrenceId: null,
    sequence: 0,
    lastModified: null,
    title: "Clase",
    description: null,
    location: null,
    startAt: new Date("2026-11-02T16:00:00.000Z"),
    endAt: new Date("2026-11-02T19:00:00.000Z"),
    allDay: false,
    rrule: null,
    status: "confirmed",
    contentHash: "base-hash",
    ...overrides,
  };
}

describe("ICS import domain", () => {
  it("parses a realistic Moodle export with a calendar name, escaped text, UID, sequence and timezone", async () => {
    const fixture = await readFile(new URL("./fixtures/moodle-campus.ics", import.meta.url), "utf8");
    const parsed = parseIcsCalendar(fixture, { timezone, from, to });

    expect(parsed.sourceName).toContain("Campus virtual");
    expect(parsed.events).toHaveLength(2);
    expect(parsed.events[0]).toMatchObject({
      externalUid: "moodle-lecture-001@campus.example",
      title: "Sistemas Linux: introducción",
      location: "Aula 2, Edificio Norte",
      sequence: 2,
    });
    expect(parsed.events[0]?.startAt.toISOString()).toBe("2026-11-03T16:00:00.000Z");
    expect(parsed.errors).toEqual([]);
  });

  it("normalizes explicit TZID, UTC, floating time, and exclusive all-day DTEND", () => {
    const parsed = parseIcsCalendar(calendar([
      vevent([
        "UID:berlin-1@example",
        "DTSTART;TZID=Europe/Berlin:20261102T090000",
        "DTEND;TZID=Europe/Berlin:20261102T100000",
        "SUMMARY:Zona Berlín",
      ].join("\r\n")),
      vevent([
        "UID:utc-1@example",
        "DTSTART:20261102T080000Z",
        "DTEND:20261102T090000Z",
        "SUMMARY:UTC",
      ].join("\r\n")),
      vevent([
        "UID:floating-1@example",
        "DTSTART:20261102T090000",
        "DTEND:20261102T100000",
        "SUMMARY:Flotante",
      ].join("\r\n")),
      vevent([
        "UID:allday-1@example",
        "DTSTART;VALUE=DATE:20261102",
        "DTEND;VALUE=DATE:20261104",
        "SUMMARY:Todo el día",
      ].join("\r\n")),
    ].join("\r\n")), { timezone, from, to });

    expect(parsed.errors).toEqual([]);
    expect(parsed.events.map(({ title, startAt, endAt, allDay }) => ({
      title,
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      allDay,
    }))).toEqual([
      { title: "Zona Berlín", startAt: "2026-11-02T08:00:00.000Z", endAt: "2026-11-02T09:00:00.000Z", allDay: false },
      { title: "UTC", startAt: "2026-11-02T08:00:00.000Z", endAt: "2026-11-02T09:00:00.000Z", allDay: false },
      { title: "Flotante", startAt: "2026-11-02T08:00:00.000Z", endAt: "2026-11-02T09:00:00.000Z", allDay: false },
      { title: "Todo el día", startAt: "2026-11-01T23:00:00.000Z", endAt: "2026-11-03T23:00:00.000Z", allDay: true },
    ]);
  });

  it("uses the RFC default one-day duration for an all-day event without DTEND or DURATION", () => {
    const parsed = parseIcsCalendar(calendar(vevent([
      "UID:implicit-all-day@example",
      "DTSTART;VALUE=DATE:20260329",
      "SUMMARY:Día completo",
    ].join("\r\n"))), {
      timezone,
      from: new Date("2026-03-28T00:00:00.000Z"),
      to: new Date("2026-03-31T00:00:00.000Z"),
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.events).toHaveLength(1);
    expect(parsed.events[0]).toMatchObject({
      allDay: true,
      startAt: new Date("2026-03-28T23:00:00.000Z"),
      endAt: new Date("2026-03-29T22:00:00.000Z"),
    });
  });

  it("uses DURATION when DTEND is absent and sanitizes markup in imported text", () => {
    const parsed = parseIcsCalendar(calendar(vevent([
      "UID:duration@example",
      "DTSTART:20261102T090000Z",
      "DURATION:PT90M",
      "SUMMARY:<script>alert(1)</script> Clase",
      "DESCRIPTION:<b>Material</b>\\nhttps://unsafe.example",
      "LOCATION:<img src=x onerror=alert(1)> Aula",
    ].join("\r\n"))), { timezone, from, to });

    expect(parsed.errors).toEqual([]);
    expect(parsed.events[0]).toMatchObject({
      title: "Clase",
      description: "Material\nhttps://unsafe.example",
      location: "Aula",
      endAt: new Date("2026-11-02T10:30:00.000Z"),
    });
  });

  it("expands RRULE only inside the requested window, applying EXDATE and replacing a moved RECURRENCE-ID", () => {
    const parsed = parseIcsCalendar(calendar([
      vevent([
        "UID:weekly@example",
        "DTSTART;TZID=Europe/Madrid:20261102T090000",
        "DTEND;TZID=Europe/Madrid:20261102T100000",
        "RRULE:FREQ=WEEKLY;COUNT=4",
        "EXDATE;TZID=Europe/Madrid:20261109T090000",
        "RDATE;TZID=Europe/Madrid:20261130T090000",
        "SUMMARY:Clase recurrente",
      ].join("\r\n")),
      vevent([
        "UID:weekly@example",
        "RECURRENCE-ID;TZID=Europe/Madrid:20261116T090000",
        "DTSTART;TZID=Europe/Madrid:20261116T110000",
        "DTEND;TZID=Europe/Madrid:20261116T120000",
        "SUMMARY:Clase cambiada",
      ].join("\r\n")),
    ].join("\r\n")), {
      timezone,
      from: new Date("2026-11-01T00:00:00.000Z"),
      to: new Date("2026-12-01T00:00:00.000Z"),
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.events.map((item) => ({
      key: item.recurrenceKey,
      title: item.title,
      startAt: item.startAt.toISOString(),
    }))).toEqual([
      { key: "2026-11-02T08:00:00.000Z", title: "Clase recurrente", startAt: "2026-11-02T08:00:00.000Z" },
      { key: "2026-11-16T08:00:00.000Z", title: "Clase cambiada", startAt: "2026-11-16T10:00:00.000Z" },
      { key: "2026-11-23T08:00:00.000Z", title: "Clase recurrente", startAt: "2026-11-23T08:00:00.000Z" },
      { key: "2026-11-30T08:00:00.000Z", title: "Clase recurrente", startAt: "2026-11-30T08:00:00.000Z" },
    ]);
  });

  it("expands unbounded daily series only inside the requested date range", () => {
    const parsed = parseIcsCalendar(calendar(vevent([
      "UID:unbounded@example",
      "DTSTART;TZID=Europe/Madrid:20261101T090000",
      "DTEND;TZID=Europe/Madrid:20261101T100000",
      "RRULE:FREQ=DAILY",
      "SUMMARY:Sin fecha final",
    ].join("\r\n"))), {
      timezone,
      from: new Date("2026-11-03T00:00:00.000Z"),
      to: new Date("2026-11-06T00:00:00.000Z"),
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.events.map(({ startAt }) => startAt.toISOString())).toEqual([
      "2026-11-03T08:00:00.000Z",
      "2026-11-04T08:00:00.000Z",
      "2026-11-05T08:00:00.000Z",
    ]);
  });

  it("treats UNTIL as inclusive and removes a cancelled recurrence override", () => {
    const parsed = parseIcsCalendar(calendar([
      vevent([
        "UID:until-inclusive@example",
        "DTSTART:20261102T090000Z",
        "DTEND:20261102T100000Z",
        "RRULE:FREQ=DAILY;UNTIL=20261104T090000Z",
        "SUMMARY:Hasta fecha final",
      ].join("\r\n")),
      vevent([
        "UID:cancelled-instance@example",
        "DTSTART:20261102T110000Z",
        "DTEND:20261102T120000Z",
        "RRULE:FREQ=DAILY;COUNT=3",
        "SUMMARY:Serie con cancelación",
      ].join("\r\n")),
      vevent([
        "UID:cancelled-instance@example",
        "RECURRENCE-ID:20261103T110000Z",
        "DTSTART:20261103T110000Z",
        "DTEND:20261103T120000Z",
        "STATUS:CANCELLED",
        "SUMMARY:Cancelada",
      ].join("\r\n")),
    ].join("\r\n")), {
      timezone,
      from: new Date("2026-11-01T00:00:00.000Z"),
      to: new Date("2026-11-06T00:00:00.000Z"),
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.events.filter((item) => item.externalUid === "until-inclusive@example"))
      .toHaveLength(3);
    expect(parsed.events.filter((item) => item.externalUid === "cancelled-instance@example")
      .map((item) => item.recurrenceKey)).toEqual([
      "2026-11-02T11:00:00.000Z",
      "2026-11-04T11:00:00.000Z",
    ]);
  });

  it("derives the rolling recurrence window using local calendar dates across DST and year boundaries", () => {
    const range = defaultIcsRecurrenceRange(new Date("2027-03-28T12:00:00.000Z"), timezone);

    expect(range.from.toISOString()).toBe("2026-12-27T23:00:00.000Z");
    expect(range.to.toISOString()).toBe("2028-03-27T22:00:00.000Z");
    expect(ICS_UNDO_RETENTION_DAYS).toBe(30);
  });

  it("keeps a TZID recurrence at the same local time across a DST transition", () => {
    const parsed = parseIcsCalendar(calendar(vevent([
      "UID:dst-weekly@example",
      "DTSTART;TZID=Europe/Madrid:20270322T090000",
      "DTEND;TZID=Europe/Madrid:20270322T100000",
      "RRULE:FREQ=WEEKLY;COUNT=3",
      "SUMMARY:Después cambia la hora",
    ].join("\r\n"))), {
      timezone,
      from: new Date("2027-03-20T00:00:00.000Z"),
      to: new Date("2027-04-10T00:00:00.000Z"),
    });

    expect(parsed.events.map(({ startAt }) => startAt.toISOString())).toEqual([
      "2027-03-22T08:00:00.000Z",
      "2027-03-29T07:00:00.000Z",
      "2027-04-05T07:00:00.000Z",
    ]);
  });

  it("reports local times skipped by a DST transition instead of shifting them", () => {
    const parsed = parseIcsCalendar(calendar(vevent([
      "UID:dst-gap@example",
      "DTSTART;TZID=Europe/Madrid:20270328T023000",
      "DTEND;TZID=Europe/Madrid:20270328T033000",
      "SUMMARY:Hora inexistente",
    ].join("\r\n"))), {
      timezone,
      from: new Date("2027-03-27T00:00:00.000Z"),
      to: new Date("2027-03-30T00:00:00.000Z"),
    });

    expect(parsed.events).toEqual([]);
    expect(parsed.errors).toEqual([
      expect.objectContaining({ externalUid: "dst-gap@example", reason: expect.stringContaining("no existe") }),
    ]);
  });

  it("skips cancelled events, reports invalid intervals, and uses DURATION for a floating leap-day event", () => {
    const parsed = parseIcsCalendar(calendar([
      vevent([
        "UID:cancelled@example",
        "DTSTART:20261102T090000Z",
        "DTEND:20261102T100000Z",
        "STATUS:CANCELLED",
        "SUMMARY:Cancelado",
      ].join("\r\n")),
      vevent([
        "UID:invalid@example",
        "DTSTART:20261102T110000Z",
        "DTEND:20261102T100000Z",
        "SUMMARY:Intervalo inválido",
      ].join("\r\n")),
      vevent([
        "UID:leap@example",
        "DTSTART:20280229T090000",
        "DURATION:PT30M",
        "SUMMARY:Bisiesto",
      ].join("\r\n")),
    ].join("\r\n")), {
      timezone,
      from: new Date("2028-02-28T00:00:00.000Z"),
      to: new Date("2028-03-02T00:00:00.000Z"),
    });

    expect(parsed.events).toHaveLength(1);
    expect(parsed.events[0]).toMatchObject({
      externalUid: "leap@example",
      startAt: new Date("2028-02-29T08:00:00.000Z"),
      endAt: new Date("2028-02-29T08:30:00.000Z"),
    });
    expect(parsed.errors).toEqual([
      expect.objectContaining({ externalUid: "invalid@example", reason: expect.stringContaining("posterior") }),
    ]);
  });

  it("skips zero-duration calendar markers with a warning but keeps valid events and reports reversed intervals", () => {
    const parsed = parseIcsCalendar(calendar([
      vevent([
        "UID:deadline-marker@example",
        "DTSTART:20261116T225900Z",
        "DTEND:20261116T225900Z",
        "SUMMARY:Fecha límite",
      ].join("\r\n")),
      vevent([
        "UID:valid-class@example",
        "DTSTART:20261117T090000Z",
        "DTEND:20261117T100000Z",
        "SUMMARY:Clase válida",
      ].join("\r\n")),
      vevent([
        "UID:reversed-event@example",
        "DTSTART:20261118T100000Z",
        "DTEND:20261118T090000Z",
        "SUMMARY:Intervalo invertido",
      ].join("\r\n")),
    ].join("\r\n")), { timezone, from, to });

    expect(parsed.events.map((item) => item.externalUid)).toEqual(["valid-class@example"]);
    expect(parsed.warnings).toEqual([
      expect.objectContaining({
        externalUid: "deadline-marker@example",
        reason: expect.stringContaining("duración cero"),
      }),
    ]);
    expect(parsed.errors).toEqual([
      expect.objectContaining({
        externalUid: "reversed-event@example",
        reason: expect.stringContaining("posterior al inicio"),
      }),
    ]);
  });

  it("uses a stable synthetic identity for missing UIDs and reports repeated UIDs in one file", () => {
    const parsed = parseIcsCalendar(calendar([
      vevent([
        "DTSTART:20261102T090000Z",
        "DTEND:20261102T100000Z",
        "SUMMARY:Sin UID",
      ].join("\r\n")),
      vevent([
        "DTSTART:20261102T090000Z",
        "DTEND:20261102T100000Z",
        "SUMMARY:Sin UID",
      ].join("\r\n")),
      vevent([
        "UID:repeat@example",
        "DTSTART:20261102T110000Z",
        "DTEND:20261102T120000Z",
        "SUMMARY:Repetido",
      ].join("\r\n")),
      vevent([
        "UID:repeat@example",
        "DTSTART:20261102T110000Z",
        "DTEND:20261102T120000Z",
        "SUMMARY:Repetido",
      ].join("\r\n")),
    ].join("\r\n")), { timezone, from, to });

    expect(parsed.events).toHaveLength(2);
    expect(parsed.events.filter((item) => item.externalUid.startsWith("urn:orion:ics:missing:"))).toHaveLength(1);
    expect(parsed.warnings).toEqual([
      expect.objectContaining({ reason: expect.stringContaining("sin UID") }),
    ]);
    expect(parsed.errors).toEqual([
      expect.objectContaining({ externalUid: "repeat@example", reason: expect.stringContaining("duplicado") }),
    ]);
  });

  it("hashes normalized event content deterministically and changes the hash when content changes", () => {
    const base = event("hash@example");
    const reordered = event("hash@example", { title: " Clase " });
    const changed = event("hash@example", { title: "Clase nueva" });

    expect(hashIcsEvent(base)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashIcsEvent(base)).toBe(hashIcsEvent(reordered));
    expect(hashIcsEvent(base)).not.toBe(hashIcsEvent(changed));
  });

  it("classifies identical, changed, stale, heuristic duplicate, and disappeared imported records without writes", () => {
    const existing = event("lesson@example");
    const unchanged = event("lesson@example", { contentHash: existing.contentHash });
    const changed = event("lesson@example", { title: "Título actualizado", sequence: 2, contentHash: "changed" });
    const stale = event("stale@example", {
      title: "Versión antigua",
      sequence: 1,
      lastModified: new Date("2026-10-01T00:00:00.000Z"),
      contentHash: "stale",
    });
    const currentStaleRecord = event("stale@example", {
      title: "Versión nueva",
      sequence: 2,
      lastModified: new Date("2026-10-10T00:00:00.000Z"),
      contentHash: "fresh",
    });
    const missingFromFile = event("gone@example", { title: "Desaparecido" });

    expect(classifyIcsImport({
      incoming: [unchanged, changed, stale, event("new@example", { title: "Manual" })],
      existingImported: [
        existing,
        currentStaleRecord,
        missingFromFile,
        event("outside-window@example", {
          startAt: new Date("2025-11-02T16:00:00.000Z"),
          endAt: new Date("2025-11-02T19:00:00.000Z"),
        }),
      ],
      existingCalendar: [{
        id: "manual-event",
        title: " Manual ",
        startAt: event("x").startAt,
        endAt: event("x").endAt,
        source: "internal",
      }],
      range: { from, to },
    })).toMatchObject({
      unchanged: [unchanged],
      updated: [changed],
      stale: [stale],
      possibleDuplicates: [expect.objectContaining({ incomingUid: "new@example", existingEventId: "manual-event" })],
      disappeared: [missingFromFile],
      created: [],
    });
  });

  it("rejects malformed or oversized ICS without returning partial events", () => {
    expect(() => parseIcsCalendar("not an ics calendar", { timezone, from, to })).toThrow(/ICS/i);
    expect(() => parseIcsCalendar("x".repeat(10 * 1024 * 1024 + 1), { timezone, from, to })).toThrow(/límite/i);
    expect(() => parseIcsCalendar(calendar(""), {
      timezone,
      from,
      to: new Date(from.getTime() + 457 * 86_400_000),
    })).toThrow(/456 días/);
  });
});
