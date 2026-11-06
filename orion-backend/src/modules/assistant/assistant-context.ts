import type { Prisma } from "@prisma/client";
import { startOfDayInTimezone, startOfNextDayInTimezone } from "@/shared/datetime/timezone.js";
import { assistantPreferenceKeys, assistantPreferenceSchemas, type AssistantPreferenceKey } from "./assistant-preferences.service.js";

export type AssistantUserSnapshot = {
  user: {
    name: string | null;
    timezone: string;
  };
  now: {
    iso: string;
    local: string;
    timezone: string;
    weekday: string;
  };
  habits: Array<{
    name: string;
    frequency: string;
    target: number | null;
    unit: string | null;
    preferredTime: string | null;
  }>;
  projects: Array<{
    name: string;
    status: string;
  }>;
  openTasks: Array<{
    title: string;
    dueAt: string | null;
    priority: string;
  }>;
  todayTasks: Array<{
    title: string;
    dueAt: string | null;
  }>;
  todayEvents: Array<{
    title: string;
    startAt: string;
    endAt: string;
  }>;
  availability: Array<{
    type: string;
    startTime: string;
    endTime: string;
  }>;
  preferences: Array<{
    key: string;
    value: Prisma.JsonValue;
  }>;
  overdueCount: number;
  stats: {
    completedThisWeek: number;
    habitsDoneThisWeek: number;
  };
  finance?: {
    available: boolean;
    currency?: string;
    currentMonth?: { income: number; expenses: number; net: number };
    previousMonth?: { income: number; expenses: number; net: number };
    categorySpending?: Array<{ category: string; amount: number }>;
    categoryComparison?: {
      currentFrom: string;
      currentTo: string;
      previousFrom: string;
      previousTo: string;
      comparison: Array<{
        category: string;
        current: number;
        previous: number;
        change: number;
        changePercent: number | null;
      }>;
    };
    budgets?: Array<{ category: string; currency: string; limit: number; spent: number; remaining: number }>;
    budgetsNote?: string;
    historyMonths?: number;
    note?: string;
  } | null;
};

type ContextDelegate = Pick<
  Prisma.TransactionClient,
  "user" | "habit" | "habitLog" | "project" | "task" | "calendar" | "availabilityRule" | "userPreference" | "financeTransaction" | "financeBudget"
>;

const WEEK_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_ASSISTANT_FINANCE_BUDGETS = 20;
export type AssistantContextNeeds = {
  tasks?: boolean;
  openTasks?: boolean;
  todayTasks?: boolean;
  taskStats?: boolean;
  habits?: boolean;
  projects?: boolean;
  agenda?: boolean;
  preferences?: boolean;
  finance?: boolean;
};

export function recommendAssistantNextAction(snapshot: AssistantUserSnapshot) {
  const localDayStart = startOfDayInTimezone(new Date(snapshot.now.iso), snapshot.user.timezone);
  const overdue = snapshot.openTasks
    .filter((task) => task.dueAt && new Date(task.dueAt) < localDayStart)
    .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime())[0];
  if (overdue) {
    return {
      kind: "overdue_task" as const,
      title: overdue.title,
      reason: `Tienes ${snapshot.overdueCount} tareas vencidas; esta es la más antigua.`,
      source: "persisted" as const,
    };
  }

  const dueToday = snapshot.todayTasks
    .filter((task) => task.dueAt)
    .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime())[0];
  if (dueToday) {
    return {
      kind: "today_task" as const,
      title: dueToday.title,
      reason: "Esta tarea tiene fecha de vencimiento hoy.",
      source: "persisted" as const,
    };
  }

  const priority = (value: string) => value === "URGENT" ? 4 : value === "HIGH" ? 3 : 0;
  const highPriorityTask = snapshot.openTasks
    .filter((task) => task.priority === "URGENT" || task.priority === "HIGH")
    .sort((a, b) => priority(b.priority) - priority(a.priority))[0];
  if (highPriorityTask) {
    return {
      kind: "high_priority_task" as const,
      title: highPriorityTask.title,
      reason: `Tiene prioridad ${highPriorityTask.priority.toLocaleLowerCase("es")}.`,
      source: "persisted" as const,
    };
  }

  return null;
}

export function selectAssistantContextNeeds(message: string, recentUserMessages: string[] = []): AssistantContextNeeds {
  const mentionsFinance = (text: string) => {
    const normalizedText = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
    return /\b(?:finanza\w*|dinero|gast\w*|ingreso\w*|saldo\w*|ahorr\w*|presupuest\w*|movimiento\w*|compra\w*|coste\w*|costo\w*|permitir\w*|cambi\w*|mes|periodo|periodos|anterior|pasado|tendencia|categoria\w*|aument\w*|variacion\w*)\b/.test(normalizedText);
  };
  const normalized = message.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
  const planning = /\b(?:organiza|organizar|planifica|planificar|planifica|plan)\w*\b/.test(normalized);
  const tomorrow = /\bmanana\b/.test(normalized);
  const asksToday = /\b(?:hoy|para hoy|de hoy)\b/.test(normalized);
  const finance = mentionsFinance(message) || recentUserMessages.some(mentionsFinance);
  const agenda = !tomorrow && (planning ||
    /\b(?:agenda|calendario|evento|reunion|cita|horario|disponibilidad)\w*\b/.test(normalized));
  const tasks = planning || /\b(?:tarea|tareas|pendiente|pendientes|vencida|vencidas|hoy|manana)\b/.test(normalized);
  return {
    tasks,
    openTasks: planning || (tasks && !asksToday && !tomorrow),
    todayTasks: asksToday,
    taskStats: planning || /\b(?:estadisticas|resumen|progreso|recomiend)\w*\b/.test(normalized),
    habits: planning || /\b(?:habito|habitos|rutina|rutinas)\b/.test(normalized),
    projects: /\b(?:proyecto|proyectos)\b/.test(normalized),
    agenda,
    preferences: planning || /\b(?:prefiero|preferencia|normalmente|recomiend|sueles?)\w*\b/.test(normalized),
    finance,
  };
}

export async function buildAssistantContext(
  database: ContextDelegate,
  userId: string,
  now: Date = new Date(),
  needs: AssistantContextNeeds = {
    tasks: true,
    habits: true,
    projects: true,
    agenda: true,
    preferences: true,
  },
): Promise<AssistantUserSnapshot> {
  const user = await database.user.findUnique({
    where: { id: userId },
    select: { name: true, timezone: true },
  });
  if (!user) {
    throw new Error("Assistant context requires an existing user");
  }
  const timezone = user.timezone;

  const todayStart = startOfDayInTimezone(now, timezone);
  const todayEnd = startOfNextDayInTimezone(now, timezone);
  const weekStart = new Date(now.getTime() - WEEK_MS);
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(now);
  const dayOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday);

  const [habits, projects, openTasks, todayTasks, overdueCount, completedThisWeek, habitLogsThisWeek, calendars, availability, preferenceRows, financeRows, financeBudgets] =
    await Promise.all([
      needs.habits ? database.habit.findMany({
        where: { userId, active: true },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { name: true, frequency: true, target: true, unit: true, preferredTime: true },
      }) : Promise.resolve([]),
      needs.projects ? database.project.findMany({
        where: { userId, status: "active" },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { name: true, status: true },
      }) : Promise.resolve([]),
      (needs.openTasks ?? needs.tasks) ? database.task.findMany({
        where: { userId, status: { in: ["TODO", "IN_PROGRESS"] } },
        orderBy: [{ dueAt: "asc" }, { priority: "desc" }],
        take: 30,
        select: { title: true, dueAt: true, priority: true },
      }) : Promise.resolve([]),
      (needs.todayTasks ?? needs.tasks) ? database.task.findMany({
        where: {
          userId,
          status: { in: ["TODO", "IN_PROGRESS"] },
          dueAt: { gte: todayStart, lt: todayEnd },
        },
        orderBy: { dueAt: "asc" },
        take: 20,
        select: { title: true, dueAt: true },
      }) : Promise.resolve([]),
      (needs.taskStats ?? needs.tasks) ? database.task.count({
        where: {
          userId,
          status: { in: ["TODO", "IN_PROGRESS"] },
          dueAt: { lt: todayStart },
        },
      }) : Promise.resolve(0),
      (needs.taskStats ?? needs.tasks) ? database.task.count({
        where: {
          userId,
          status: "COMPLETED",
          updatedAt: { gte: weekStart },
        },
      }) : Promise.resolve(0),
      needs.habits ? database.habitLog.findMany({
        where: { habit: { userId }, completedAt: { gte: weekStart } },
        select: { habitId: true },
      }) : Promise.resolve([]),
      needs.agenda ? database.calendar.findMany({
        where: { userId },
        select: {
          events: {
            where: { startAt: { lt: todayEnd }, endAt: { gt: todayStart } },
            orderBy: { startAt: "asc" },
            take: 20,
            select: { title: true, startAt: true, endAt: true },
          },
        },
      }) : Promise.resolve([]),
      needs.agenda ? database.availabilityRule.findMany({
        where: { userId, dayOfWeek },
        select: { type: true, startTime: true, endTime: true },
      }) : Promise.resolve([]),
      needs.preferences ? database.userPreference.findMany({
        where: { userId, key: { in: [...assistantPreferenceKeys] } },
        orderBy: { updatedAt: "desc" },
        take: 10,
        select: { key: true, value: true },
      }) : Promise.resolve([]),
      needs.finance ? database.financeTransaction.findMany({
        where: {
          userId,
          operationDate: {
            gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)),
            lt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
          },
        },
        orderBy: { operationDate: "desc" },
        take: 5_001,
        select: { operationDate: true, amount: true, currency: true, category: true },
      }) : Promise.resolve([]),
      needs.finance ? database.financeBudget.findMany({
        where: { userId },
        orderBy: [{ category: "asc" }, { currency: "asc" }],
        take: MAX_ASSISTANT_FINANCE_BUDGETS + 1,
        select: { category: true, currency: true, monthlyLimit: true },
      }) : Promise.resolve([]),
    ]);
  const budgetsTruncated = financeBudgets.length > MAX_ASSISTANT_FINANCE_BUDGETS;
  const finance = needs.finance
    ? financeRows.length > 5_000
      ? { available: false, note: "El periodo contiene demasiados movimientos para resumirlos con seguridad." }
      : buildFinanceContext(
          financeRows,
          financeBudgets.slice(0, MAX_ASSISTANT_FINANCE_BUDGETS),
          now,
          budgetsTruncated,
        )
    : undefined;
  const preferences = preferenceRows.map((preference) => {
    const schema = assistantPreferenceSchemas[preference.key as AssistantPreferenceKey];
    if (!schema) throw new Error("Assistant context returned an unsupported preference key");
    return { key: preference.key, value: schema.parse(preference.value) as Prisma.JsonValue };
  });

  const localParts = new Intl.DateTimeFormat("es-ES", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: timezone,
  }).formatToParts(now).reduce<Record<string, string>>((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});

  const localWeekday = new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    weekday: "long",
  }).format(now);

  return {
    user: { name: user.name ?? null, timezone },
    now: {
      iso: now.toISOString(),
      local:
        `${localParts.weekday ?? ""} ${localParts.day ?? ""} de ${localParts.month ?? ""} de ${localParts.year ?? ""}, ` +
        `${localParts.hour ?? ""}:${localParts.minute ?? ""}`.trim(),
      timezone,
      weekday: localWeekday,
    },
    habits: habits.map((habit) => ({
      name: habit.name,
      frequency: habit.frequency,
      target: habit.target,
      unit: habit.unit,
      preferredTime: habit.preferredTime,
    })),
    projects: projects.map((project) => ({ name: project.name, status: project.status })),
    openTasks: openTasks.map((task) => ({
      title: task.title,
      dueAt: task.dueAt ? task.dueAt.toISOString() : null,
      priority: task.priority,
    })),
    todayTasks: todayTasks.map((task) => ({
      title: task.title,
      dueAt: task.dueAt ? task.dueAt.toISOString() : null,
    })),
    todayEvents: calendars.flatMap((calendar) => calendar.events.map((event) => ({
      title: event.title,
      startAt: event.startAt.toISOString(),
      endAt: event.endAt.toISOString(),
    }))),
    availability: availability.map((rule) => ({
      type: rule.type,
      startTime: rule.startTime,
      endTime: rule.endTime,
    })),
    preferences: preferences.map((preference) => ({
      key: preference.key,
      value: preference.value,
    })),
    overdueCount,
    stats: {
      completedThisWeek,
      habitsDoneThisWeek: new Set(habitLogsThisWeek.map((log) => log.habitId)).size,
    },
    ...(finance === undefined ? {} : { finance }),
  };
}

function buildFinanceContext(
  rows: Array<{ operationDate: Date; amount: Prisma.Decimal; currency: string; category: string | null }>,
  budgets: Array<{ category: string; currency: string; monthlyLimit: Prisma.Decimal }>,
  now: Date,
  budgetsTruncated: boolean,
) {
  const budgetNote = budgetsTruncated
    ? "El contexto incluye solo los 20 primeros presupuestos; la lista puede estar incompleta."
    : undefined;
  const currentStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const currentDayEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const budgetProgress = budgets.map((budget) => {
    const spent = rows
      .filter((row) => row.currency === budget.currency && row.category === budget.category && row.operationDate >= currentStart && row.operationDate < currentDayEnd && row.amount.toNumber() < 0)
      .reduce((sum, row) => sum + Math.abs(row.amount.toNumber()), 0);
    const limit = budget.monthlyLimit.toNumber();
    return { category: budget.category, currency: budget.currency, limit, spent, remaining: limit - spent };
  });
  if (!rows.length) return {
    available: false,
    note: "No hay movimientos financieros importados.",
    budgets: budgetProgress,
    ...(budgetNote ? { budgetsNote: budgetNote } : {}),
  };
  const currencies = new Set(rows.map((row) => row.currency));
  if (currencies.size !== 1) return {
    available: false,
    note: "Hay varias divisas; no se agregaron importes entre monedas.",
    budgets: budgetProgress,
    ...(budgetNote ? { budgetsNote: budgetNote } : {}),
  };
  const previousStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const previousMonthDays = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).getUTCDate();
  const previousComparableEnd = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth() - 1,
    Math.min(now.getUTCDate(), previousMonthDays) + 1,
  ));
  const totals = (items: typeof rows) => {
    const income = items.reduce((sum, row) => sum + Math.max(row.amount.toNumber(), 0), 0);
    const expenses = items.reduce((sum, row) => sum + Math.max(-row.amount.toNumber(), 0), 0);
    return { income, expenses, net: income - expenses };
  };
  const expenses = rows.filter((row) => row.amount.toNumber() < 0);
  const categories = new Map<string, number>();
  const currentCategories = new Map<string, number>();
  const previousCategories = new Map<string, number>();
  for (const row of expenses) {
    const category = row.category ?? "Sin categorizar";
    const amount = Math.abs(row.amount.toNumber());
    categories.set(category, (categories.get(category) ?? 0) + amount);
    if (row.operationDate >= currentStart && row.operationDate < currentDayEnd) {
      currentCategories.set(category, (currentCategories.get(category) ?? 0) + amount);
    } else if (row.operationDate >= previousStart && row.operationDate < previousComparableEnd) {
      previousCategories.set(category, (previousCategories.get(category) ?? 0) + amount);
    }
  }
  const categoryNames = new Set([...currentCategories.keys(), ...previousCategories.keys()]);
  const categoryComparison = {
    currentFrom: currentStart.toISOString().slice(0, 10),
    currentTo: new Date(currentDayEnd.getTime() - 86_400_000).toISOString().slice(0, 10),
    previousFrom: previousStart.toISOString().slice(0, 10),
    previousTo: new Date(previousComparableEnd.getTime() - 86_400_000).toISOString().slice(0, 10),
    comparison: [...categoryNames].map((category) => {
      const current = currentCategories.get(category) ?? 0;
      const previous = previousCategories.get(category) ?? 0;
      const change = current - previous;
      return {
        category,
        current: Math.round(current * 100) / 100,
        previous: Math.round(previous * 100) / 100,
        change: Math.round(change * 100) / 100,
        changePercent: previous === 0 ? null : Math.round((change / previous) * 1_000) / 10,
      };
    }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 8),
  };
  const coveredMonths = new Set(rows.map((row) => row.operationDate.toISOString().slice(0, 7))).size;
  return {
    available: true,
    currency: rows[0]!.currency,
    currentMonth: totals(rows.filter((row) => row.operationDate >= currentStart && row.operationDate < currentDayEnd)),
    previousMonth: totals(rows.filter((row) => row.operationDate >= previousStart && row.operationDate < previousComparableEnd)),
    categorySpending: [...categories].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount).slice(0, 5),
    categoryComparison,
    budgets: budgetProgress,
    ...(budgetNote ? { budgetsNote: budgetNote } : {}),
    historyMonths: coveredMonths,
  };
}