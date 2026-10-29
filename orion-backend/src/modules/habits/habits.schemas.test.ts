import { describe, expect, it } from "vitest";
import { createHabitSchema, updateHabitSchema } from "./habits.schemas.js";

describe("habit preferred time schema", () => {
  it("accepts a null preferred time when creating a habit without a schedule", () => {
    expect(createHabitSchema.parse({
      name: "Leer",
      frequency: "daily",
      preferredTime: null,
    }).preferredTime).toBeNull();
  });

  it("accepts null when clearing a habit's preferred time", () => {
    expect(updateHabitSchema.parse({ preferredTime: null })).toEqual({ preferredTime: null });
  });
});
