import { describe, it, expect } from "vitest";
import {
  getTimezoneOffsetMinutes,
  startOfDayInTimezone,
  endOfDayInTimezone,
  startOfNextDayInTimezone,
  localDateTimeToInstant,
} from "./timezone.js";

describe("timezone utils", () => {
  it("calcula el offset de Europe/Madrid en invierno (CET, UTC+1)", () => {
    // 15 enero 2026 12:00 UTC — fuera de horario de verano en Madrid
    const date = new Date("2026-01-15T12:00:00Z");
    expect(getTimezoneOffsetMinutes(date, "Europe/Madrid")).toBe(60);
  });

  it("calcula el offset de Europe/Madrid en verano (CEST, UTC+2) — respeta DST", () => {
    // 15 julio 2026 12:00 UTC — horario de verano en Madrid
    const date = new Date("2026-07-15T12:00:00Z");
    expect(getTimezoneOffsetMinutes(date, "Europe/Madrid")).toBe(120);
  });

  it("calcula el offset negativo de America/New_York", () => {
    const date = new Date("2026-01-15T12:00:00Z");
    expect(getTimezoneOffsetMinutes(date, "America/New_York")).toBe(-300); // EST, UTC-5
  });

  it("startOfDayInTimezone produce la medianoche local correcta en Madrid", () => {
    // 23:30 UTC del día 14 → ya son las 00:30 del día 15 en Madrid (UTC+1 en enero)
    const date = new Date("2026-01-14T23:30:00Z");
    const start = startOfDayInTimezone(date, "Europe/Madrid");
    // Medianoche del 15 en Madrid (UTC+1) = 2026-01-14T23:00:00Z
    expect(start.toISOString()).toBe("2026-01-14T23:00:00.000Z");
  });

  it("startOfDayInTimezone y endOfDayInTimezone acotan el día local", () => {
    const date = new Date("2026-06-01T08:00:00Z");
    const start = startOfDayInTimezone(date, "Europe/Madrid");
    const end = endOfDayInTimezone(date, "Europe/Madrid");
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000 - 1);
  });

  it("calcula una ventana de 23 horas al entrar en horario de verano", () => {
    const date = new Date("2026-03-29T12:00:00Z");
    const start = startOfDayInTimezone(date, "Europe/Madrid");
    const nextStart = startOfNextDayInTimezone(date, "Europe/Madrid");
    expect(start.toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(nextStart.toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });

  it("calcula una ventana de 25 horas al salir del horario de verano", () => {
    const date = new Date("2026-10-25T12:00:00Z");
    const start = startOfDayInTimezone(date, "Europe/Madrid");
    const nextStart = startOfNextDayInTimezone(date, "Europe/Madrid");
    expect(start.toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(nextStart.toISOString()).toBe("2026-10-25T23:00:00.000Z");
  });

  it("dos usuarios en timezones distintos tienen ventanas de 'hoy' distintas para el mismo instante", () => {
    const now = new Date("2026-03-10T04:00:00Z"); // 05:00 en Madrid, 23:00 (día anterior) en NY
    const madridStart = startOfDayInTimezone(now, "Europe/Madrid");
    const nyStart = startOfDayInTimezone(now, "America/New_York");
    expect(madridStart.getTime()).not.toBe(nyStart.getTime());
  });

  it("startOfNextDayInTimezone empieza el día local siguiente", () => {
    const date = new Date("2026-05-01T10:00:00Z");
    const start = startOfDayInTimezone(date, "Europe/Madrid");
    const nextStart = startOfNextDayInTimezone(date, "Europe/Madrid");
    expect(nextStart.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it("convierte horas locales de tareas a UTC manteniendo la hora local después del cambio estacional", () => {
    const instant = localDateTimeToInstant("2026-10-26", "16:00", "Europe/Madrid");
    expect(instant?.toISOString()).toBe("2026-10-26T15:00:00.000Z");
  });

  it("rechaza una hora local inexistente durante el salto de primavera", () => {
    expect(localDateTimeToInstant("2026-03-29", "02:30", "Europe/Madrid")).toBeUndefined();
  });

  it("elige la segunda ocurrencia cuando el retroceso horario repite una hora", () => {
    expect(localDateTimeToInstant("2026-10-25", "02:30", "Europe/Madrid")?.toISOString())
      .toBe("2026-10-25T01:30:00.000Z");
  });
});
