import { describe, expect, it } from "vitest";
import {
  calendarMinuteOffset,
  calendarMinuteOfDay,
  resizeCalendarSchedule,
  shiftCalendarSchedule,
  snapToQuarterHour,
} from "../../../../orion-frontend/src/lib/calendar-interactions.ts";

describe("calendar interactions", () => {
  it("positions the current-time marker using the hour and minute", () => {
    expect(calendarMinuteOffset(9, 15, 30, 32)).toBe(592);
  });

  it("keeps a 17:00 task at minute 1020 in the day grid", () => {
    expect(calendarMinuteOfDay(17, 0)).toBe(1020);
    expect(calendarMinuteOffset(17, 0, 60, 48)).toBe(816);
  });

  it("snaps pointer positions to quarter hours and clamps to the day", () => {
    expect(snapToQuarterHour(7)).toBe(0);
    expect(snapToQuarterHour(8)).toBe(15);
    expect(snapToQuarterHour(67)).toBe(60);
    expect(snapToQuarterHour(1439)).toBe(1440);
  });

  it("keeps a scheduled duration when moving across midnight and year boundaries", () => {
    expect(shiftCalendarSchedule(
      "2026-12-31",
      "23:30",
      60,
      0,
      30,
      "UTC",
    )).toEqual({
      dueDate: "2027-01-01",
      dueTime: "00:00",
      dueEndTime: "01:00",
      estimateMin: 60,
    });
  });

  it("resizes by quarter hours and never produces a zero-length timed item", () => {
    expect(resizeCalendarSchedule(
      "2026-11-02",
      "09:00",
      60,
      17,
      "UTC",
    )).toEqual({
      dueDate: "2026-11-02",
      dueTime: "09:00",
      dueEndTime: "10:15",
      estimateMin: 75,
    });
    expect(resizeCalendarSchedule(
      "2026-11-02",
      "09:00",
      15,
      -60,
      "UTC",
    ).estimateMin).toBe(15);
  });

  it("keeps wall-clock placement while preserving elapsed duration across a DST transition", () => {
    expect(shiftCalendarSchedule(
      "2026-03-29",
      "01:30",
      120,
      0,
      120,
      "Europe/Madrid",
    )).toEqual({
      dueDate: "2026-03-29",
      dueTime: "03:30",
      dueEndTime: "05:30",
      estimateMin: 120,
    });
  });

  it("rejects pointer moves into a nonexistent local time", () => {
    expect(() => shiftCalendarSchedule(
      "2026-03-29",
      "01:30",
      30,
      0,
      60,
      "Europe/Madrid",
    )).toThrow("no existe");
  });
});
