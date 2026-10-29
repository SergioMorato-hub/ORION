/**
 * Utilidades de timezone sin dependencias externas (Intl API nativo).
 *
 * ARCHITECTURE.md §18 es explícito: nunca asumir el timezone del servidor.
 * "Hoy" para un usuario en Europe/Madrid y otro en America/New_York son
 * ventanas UTC distintas, y deben calcularse usando el timezone guardado
 * en User.timezone (IANA), no Date.now() interpretado localmente.
 */

/**
 * Offset (en minutos) de `timeZone` respecto a UTC en el instante `date`.
 * Calculado comparando cómo Intl formatea `date` en esa zona frente al
 * valor UTC real del propio `date` — por eso respeta DST automáticamente.
 */
export function getTimezoneOffsetMinutes(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const parts = formatter.formatToParts(date).reduce<Record<string, string>>((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});

  // formatToParts puede devolver "24" para medianoche en hour12:false; Date.UTC lo normaliza bien igualmente.
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );

  return (asUTC - date.getTime()) / 60_000;
}

function localDateParts(date: Date, timeZone: string): { year: number; month: number; day: number } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date).reduce<Record<string, string>>((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

/**
 * Instante UTC correspondiente a las 00:00:00 locales de `date` en `timeZone`.
 */
export function startOfDayInTimezone(date: Date, timeZone: string): Date {
  const { year, month, day } = localDateParts(date, timeZone);
  return startOfLocalDate(year, month, day, timeZone);
}

/**
 * Instante UTC correspondiente a las 23:59:59.999 locales de `date` en `timeZone`.
 */
export function endOfDayInTimezone(date: Date, timeZone: string): Date {
  return new Date(startOfNextDayInTimezone(date, timeZone).getTime() - 1);
}

/**
 * Instante UTC de las 00:00:00 locales del día siguiente a `date` en `timeZone`.
 * Útil para resolver expresiones relativas como "mañana" (ASSISTANT.md/RELIABILITY.md §76-77).
 */
export function startOfNextDayInTimezone(date: Date, timeZone: string): Date {
  const { year, month, day } = localDateParts(date, timeZone);
  const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
  return startOfLocalDate(
    nextDate.getUTCFullYear(),
    nextDate.getUTCMonth() + 1,
    nextDate.getUTCDate(),
    timeZone,
  );
}

function startOfLocalDate(year: number, month: number, day: number, timeZone: string): Date {
  const localMidnightAsUtc = Date.UTC(year, month - 1, day);
  let candidate = new Date(localMidnightAsUtc);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const adjusted = new Date(
      localMidnightAsUtc - getTimezoneOffsetMinutes(candidate, timeZone) * 60_000,
    );
    if (adjusted.getTime() === candidate.getTime()) break;
    candidate = adjusted;
  }
  return candidate;
}

export function localDateTimeToInstant(
  localDate: string,
  localTime: string,
  timeZone: string,
): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(localTime)) return undefined;
  const [year, month, day] = localDate.split("-").map(Number);
  const [hour, minute] = localTime.split(":").map(Number);
  const calendarDate = new Date(Date.UTC(year!, month! - 1, day!));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() + 1 !== month ||
    calendarDate.getUTCDate() !== day
  ) return undefined;
  const localAsUtc = Date.UTC(year!, month! - 1, day!, hour, minute);
  let candidate = new Date(localAsUtc);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    candidate = new Date(localAsUtc - getTimezoneOffsetMinutes(candidate, timeZone) * 60_000);
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(candidate).reduce<Record<string, string>>((result, part) => {
    if (part.type !== "literal") result[part.type] = part.value;
    return result;
  }, {});
  if (
    Number(parts.year) !== year ||
    Number(parts.month) !== month ||
    Number(parts.day) !== day ||
    Number(parts.hour) !== hour ||
    Number(parts.minute) !== minute
  ) return undefined;
  return candidate;
}
