/**
 * Cálculo de streak — lógica tradicional, no LLM (ROADMAP §48: "calcular
 * streak → código"). Pura y testeable sin DB.
 *
 * Reglas:
 * - Las fechas se comparan como días calendario "YYYY-MM-DD" ya resueltos
 *   en el timezone del usuario (la resolución de timezone es responsabilidad
 *   del caller — ver shared/datetime/timezone.ts).
 * - El streak cuenta días consecutivos completados terminando en "hoy".
 * - Si "hoy" todavía no se ha completado, el streak se calcula hasta "ayer"
 *   (el usuario no pierde el streak por no haberlo hecho todavía hoy).
 * - Cualquier hueco de un día rompe la racha.
 */
export function calculateStreak(loggedDates: string[], today: string): number {
  const logged = new Set(loggedDates);
  if (logged.size === 0) return 0;

  let cursor = logged.has(today) ? today : previousDay(today);
  if (!logged.has(cursor)) return 0;

  let streak = 0;
  while (logged.has(cursor)) {
    streak += 1;
    cursor = previousDay(cursor);
  }
  return streak;
}

function previousDay(isoDate: string): string {
  const parts = isoDate.split("-").map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
