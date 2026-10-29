import { describe, expect, it } from "vitest";
import { recurringTaskOccurrences } from "./recurring-tasks.service.js";

describe("recurringTaskOccurrences", () => {
  it("creates weekday occurrences through the selected inclusive end date", () => {
    const result = recurringTaskOccurrences({
      title: "Curso",
      startDate: "2026-10-20",
      endDate: "2026-11-20",
      weekdays: ["TU", "WE", "TH", "FR"],
      startTime: "17:00",
      endTime: "20:00",
      timezone: "UTC",
    });

    expect(result.occurrences).toHaveLength(20);
    expect(result.occurrences.map(({ dueAt }) => dueAt.toISOString().slice(0, 10))).toEqual([
      "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23",
      "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30",
      "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06",
      "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13",
      "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20",
    ]);
    expect(result.occurrences.every(({ dueAt }) => dueAt.toISOString().endsWith("T17:00:00.000Z"))).toBe(true);
    expect(result.occurrences.every(({ endAt }) => endAt.getUTCHours() === 20)).toBe(true);
  });

  it("rejects a recurrence whose end date is before its start date", () => {
    expect(() => recurringTaskOccurrences({
      title: "Curso",
      startDate: "2026-11-20",
      endDate: "2026-11-19",
      weekdays: ["FR"],
      startTime: "17:00",
      endTime: "20:00",
      timezone: "UTC",
    })).toThrow("La duración recurrente debe estar entre 1 y 366 días.");
  });
});
