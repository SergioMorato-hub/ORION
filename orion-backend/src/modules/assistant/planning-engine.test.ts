import { describe, expect, it } from "vitest";
import { planTasks } from "./planning-engine.js";

const at = (time: string) => new Date(`2026-10-16T${time}:00.000Z`);

describe("planTasks", () => {
  it("schedules by priority within availability without overlapping busy blocks", () => {
    const result = planTasks(
      [
        { id: "low", title: "Baja", priority: "LOW", dueAt: null, estimatedDuration: 30 },
        { id: "urgent", title: "Urgente", priority: "URGENT", dueAt: null, estimatedDuration: 45 },
      ],
      [{ startAt: at("09:00"), endAt: at("12:00") }],
      [{ startAt: at("09:00"), endAt: at("10:00") }],
    );

    expect(result.scheduled.map(({ id, startAt, endAt }) => ({
      id,
      start: startAt.toISOString(),
      end: endAt.toISOString(),
    }))).toEqual([
      { id: "urgent", start: at("10:00").toISOString(), end: at("10:45").toISOString() },
      { id: "low", start: at("10:50").toISOString(), end: at("11:20").toISOString() },
    ]);
    expect(result.unscheduled).toEqual([]);
  });

  it("leaves tasks unscheduled when they do not fit or miss their deadline", () => {
    const result = planTasks(
      [{ id: "long", title: "Larga", priority: "HIGH", dueAt: at("09:45"), estimatedDuration: 60 }],
      [{ startAt: at("09:00"), endAt: at("10:00") }],
      [],
    );

    expect(result.scheduled).toEqual([]);
    expect(result.unscheduled.map((task) => task.id)).toEqual(["long"]);
  });
});
