import { describe, it, expect } from "vitest";
import { calculateStreak } from "./streak.js";

describe("calculateStreak", () => {
  it("devuelve 0 si no hay logs", () => {
    expect(calculateStreak([], "2026-03-10")).toBe(0);
  });

  it("devuelve 1 si solo hoy está completado", () => {
    expect(calculateStreak(["2026-03-10"], "2026-03-10")).toBe(1);
  });

  it("cuenta días consecutivos terminando hoy", () => {
    const logs = ["2026-03-08", "2026-03-09", "2026-03-10"];
    expect(calculateStreak(logs, "2026-03-10")).toBe(3);
  });

  it("un hueco rompe la racha", () => {
    const logs = ["2026-03-07", "2026-03-09", "2026-03-10"]; // falta el 08
    expect(calculateStreak(logs, "2026-03-10")).toBe(2);
  });

  it("si hoy no está completado todavía, cuenta hasta ayer (no rompe la racha)", () => {
    const logs = ["2026-03-08", "2026-03-09"]; // no incluye hoy (10)
    expect(calculateStreak(logs, "2026-03-10")).toBe(2);
  });

  it("devuelve 0 si ni hoy ni ayer están completados", () => {
    const logs = ["2026-03-01"];
    expect(calculateStreak(logs, "2026-03-10")).toBe(0);
  });

  it("ignora logs futuros irrelevantes y cuenta solo la racha activa", () => {
    const logs = ["2026-03-10", "2026-03-09", "2026-03-05"];
    expect(calculateStreak(logs, "2026-03-10")).toBe(2);
  });

  it("el orden de entrada de las fechas no importa", () => {
    const logs = ["2026-03-10", "2026-03-08", "2026-03-09"];
    expect(calculateStreak(logs, "2026-03-10")).toBe(3);
  });
});
