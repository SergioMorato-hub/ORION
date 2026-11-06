import { describe, expect, it } from "vitest";
import {
  calculateFreeSlots,
  findConflicts,
  getLocalDayRange,
  layoutOverlappingIntervals,
  selectIntervalsInRange,
  taskCalendarEndAt,
  type CalendarInterval,
} from "./calendar-domain.js";

function interval(id: string, startAt: string, endAt: string): CalendarInterval {
  return { id, title: id, startAt: new Date(startAt), endAt: new Date(endAt) };
}

describe("calendar domain", () => {
  it("uses half-open intervals: touching tasks do not conflict", () => {
    expect(findConflicts([
      interval("first", "2026-11-02T09:00:00Z", "2026-11-02T10:00:00Z"),
      interval("second", "2026-11-02T10:00:00Z", "2026-11-02T11:00:00Z"),
    ])).toEqual([]);
  });

  it("detects conflicts between overlapping tasks and events", () => {
    const first = interval("task", "2026-11-02T09:00:00Z", "2026-11-02T10:30:00Z");
    const second = interval("event", "2026-11-02T10:00:00Z", "2026-11-02T11:00:00Z");

    expect(findConflicts([first, second])).toEqual([{ first, second }]);
  });

  it("does not treat tasks without times as conflicts", () => {
    expect(findConflicts([
      { id: "all-day", title: "All day", startAt: null, endAt: null },
      interval("timed", "2026-11-02T09:00:00Z", "2026-11-02T10:00:00Z"),
    ])).toEqual([]);
  });

  it("rejects incomplete or invalid timed intervals", () => {
    expect(() => findConflicts([
      { id: "incomplete", title: "Incomplete", startAt: new Date(), endAt: null },
    ])).toThrow("must have both startAt and endAt");
    expect(() => findConflicts([
      interval("invalid", "2026-11-02T10:00:00Z", "2026-11-02T09:00:00Z"),
    ])).toThrow("endAt must be later than startAt");
  });

  it("uses a task's estimated duration when no explicit end is stored", () => {
    expect(taskCalendarEndAt({
      dueAt: new Date("2026-03-29T00:30:00.000Z"),
      endAt: null,
      estimatedDuration: 120,
    })).toEqual(new Date("2026-03-29T02:30:00.000Z"));
    expect(taskCalendarEndAt({
      dueAt: new Date("2026-03-29T00:30:00.000Z"),
      endAt: new Date("2026-03-29T01:00:00.000Z"),
      estimatedDuration: 120,
    })).toEqual(new Date("2026-03-29T01:00:00.000Z"));
    expect(taskCalendarEndAt({ dueAt: null, endAt: null, estimatedDuration: 120 })).toBeNull();
    expect(taskCalendarEndAt({ dueAt: new Date(), endAt: null, estimatedDuration: null })).toBeNull();
    expect(() => taskCalendarEndAt({ dueAt: new Date(), endAt: null, estimatedDuration: 0 })).toThrow(RangeError);
  });

  it("assigns overlapping intervals to non-overlapping columns in each cluster", () => {
    const layout = layoutOverlappingIntervals([
      interval("long", "2026-11-02T09:00:00Z", "2026-11-02T12:00:00Z"),
      interval("short-a", "2026-11-02T09:00:00Z", "2026-11-02T10:00:00Z"),
      interval("short-b", "2026-11-02T10:00:00Z", "2026-11-02T11:00:00Z"),
      interval("next", "2026-11-02T12:00:00Z", "2026-11-02T13:00:00Z"),
    ]);

    expect(layout).toEqual([
      { item: expect.objectContaining({ id: "long" }), columnIndex: 0, columnCount: 2 },
      { item: expect.objectContaining({ id: "short-a" }), columnIndex: 1, columnCount: 2 },
      { item: expect.objectContaining({ id: "short-b" }), columnIndex: 1, columnCount: 2 },
      { item: expect.objectContaining({ id: "next" }), columnIndex: 0, columnCount: 1 },
    ]);
  });

  it("returns free intervals after merging busy intervals and clipping them to work hours", () => {
    const free = calculateFreeSlots(
      [{ startAt: new Date("2026-11-02T09:00:00Z"), endAt: new Date("2026-11-02T17:00:00Z") }],
      [
        interval("outside", "2026-11-02T08:00:00Z", "2026-11-02T09:30:00Z"),
        interval("task", "2026-11-02T10:00:00Z", "2026-11-02T11:00:00Z"),
        interval("event", "2026-11-02T10:30:00Z", "2026-11-02T12:00:00Z"),
        { id: "all-day", title: "All day", startAt: null, endAt: null },
      ],
    );

    expect(free).toEqual([
      { startAt: new Date("2026-11-02T09:30:00Z"), endAt: new Date("2026-11-02T10:00:00Z") },
      { startAt: new Date("2026-11-02T12:00:00Z"), endAt: new Date("2026-11-02T17:00:00Z") },
    ]);
  });

  it("treats a timed item crossing midnight as one continuous interval", () => {
    const free = calculateFreeSlots(
      [{ startAt: new Date("2026-11-02T23:00:00Z"), endAt: new Date("2026-11-03T02:00:00Z") }],
      [interval("overnight", "2026-11-02T23:30:00Z", "2026-11-03T00:30:00Z")],
    );

    expect(free).toEqual([
      { startAt: new Date("2026-11-02T23:00:00Z"), endAt: new Date("2026-11-02T23:30:00Z") },
      { startAt: new Date("2026-11-03T00:30:00Z"), endAt: new Date("2026-11-03T02:00:00Z") },
    ]);
  });

  it("selects only materialized occurrences that intersect the visible range", () => {
    const occurrences = [
      interval("recurring-1", "2026-11-02T09:00:00Z", "2026-11-02T10:00:00Z"),
      interval("recurring-2", "2026-11-09T09:00:00Z", "2026-11-09T10:00:00Z"),
      interval("crossing", "2026-11-01T23:30:00Z", "2026-11-02T00:30:00Z"),
    ];

    expect(selectIntervalsInRange(occurrences, {
      startAt: new Date("2026-11-02T00:00:00Z"),
      endAt: new Date("2026-11-03T00:00:00Z"),
    }).map(({ id }) => id)).toEqual(["recurring-1", "crossing"]);
  });

  it("calculates a leap-day range and a year-boundary range from local dates", () => {
    const leapDay = getLocalDayRange("2024-02-29", "UTC");
    expect(leapDay).toEqual({
      startAt: new Date("2024-02-29T00:00:00Z"),
      endAt: new Date("2024-03-01T00:00:00Z"),
    });

    const newYear = getLocalDayRange("2025-01-01", "Europe/Madrid");
    expect(newYear).toEqual({
      startAt: new Date("2024-12-31T23:00:00Z"),
      endAt: new Date("2025-01-01T23:00:00Z"),
    });
  });

  it("uses a 23-hour local day when daylight saving time begins", () => {
    const range = getLocalDayRange("2026-03-29", "Europe/Madrid");

    expect(range.endAt.getTime() - range.startAt.getTime()).toBe(23 * 60 * 60 * 1000);
    expect(range.startAt.toISOString()).toBe("2026-03-28T23:00:00.000Z");
  });

  it("uses a 25-hour local day when daylight saving time ends", () => {
    const range = getLocalDayRange("2026-10-25", "Europe/Madrid");

    expect(range.endAt.getTime() - range.startAt.getTime()).toBe(25 * 60 * 60 * 1000);
    expect(range.startAt.toISOString()).toBe("2026-10-24T22:00:00.000Z");
  });

  it("rejects an invalid local date", () => {
    expect(() => getLocalDayRange("2025-02-29", "UTC")).toThrow("Invalid local date");
  });
});
