import { describe, expect, it, vi } from "vitest";
import { buildAssistantContext, recommendAssistantNextAction, selectAssistantContextNeeds } from "./assistant-context.js";

describe("buildAssistantContext", () => {
  it("recomienda primero tareas vencidas y no inventa una recomendación sin datos", () => {
    const snapshot = {
      user: { name: "Sergio", timezone: "UTC" },
      now: {
        iso: "2026-10-22T10:00:00.000Z",
        local: "jueves 22 de octubre de 2026, 10:00",
        timezone: "UTC",
        weekday: "jueves",
      },
      habits: [],
      projects: [],
      openTasks: [
        { title: "Vencida", dueAt: "2026-10-20T10:00:00.000Z", priority: "LOW" },
        { title: "Prioritaria", dueAt: null, priority: "URGENT" },
      ],
      todayTasks: [{ title: "Para hoy", dueAt: "2026-10-22T12:00:00.000Z" }],
      todayEvents: [],
      availability: [],
      preferences: [],
      overdueCount: 1,
      stats: { completedThisWeek: 0, habitsDoneThisWeek: 0 },
    };

    expect(recommendAssistantNextAction(snapshot)).toMatchObject({
      kind: "overdue_task",
      title: "Vencida",
      source: "persisted",
    });
    expect(recommendAssistantNextAction({
      ...snapshot,
      openTasks: [],
      todayTasks: [],
      overdueCount: 0,
    })).toBeNull();
  });

  it("compone un snapshot con hábitos, proyectos, tareas, vencidas y stats", async () => {
    const database = {
      user: { findUnique: vi.fn().mockResolvedValue({ name: "Álvaro", timezone: "Europe/Madrid" }) },
      habit: { findMany: vi.fn().mockResolvedValue([
        { name: "GYM", frequency: "4x/week", target: 4, unit: null, preferredTime: "16:00" },
      ]) },
      project: { findMany: vi.fn().mockResolvedValue([{ name: "Certificaciones", status: "active" }]) },
      task: {
        findMany: vi.fn()
          .mockResolvedValueOnce([
            { title: "Curso LPIC-1", dueAt: new Date("2026-10-19T17:00:00.000Z"), priority: "HIGH" },
          ])
          .mockResolvedValueOnce([
            { title: "GYM", dueAt: new Date("2026-10-18T16:00:00.000Z") },
          ]),
        count: vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(5),
      },
      habitLog: { findMany: vi.fn().mockResolvedValue([{ habitId: "h1" }, { habitId: "h1" }, { habitId: "h2" }]) },
      calendar: { findMany: vi.fn().mockResolvedValue([{ events: [
        { title: "Daily", startAt: new Date("2026-10-18T08:00:00.000Z"), endAt: new Date("2026-10-18T09:00:00.000Z") },
      ] }]) },
      availabilityRule: { findMany: vi.fn().mockResolvedValue([{ type: "working", startTime: "09:00", endTime: "17:00" }]) },
      userPreference: { findMany: vi.fn().mockResolvedValue([{ key: "assistant.response_style", value: "concise" }]) },
    } as never;

    const snapshot = await buildAssistantContext(database, "user-1", new Date("2026-10-18T12:00:00.000Z"));

    expect(snapshot.user.timezone).toBe("Europe/Madrid");
    expect(snapshot.habits[0]?.name).toBe("GYM");
    expect(snapshot.projects[0]?.name).toBe("Certificaciones");
    expect(snapshot.openTasks[0]?.title).toBe("Curso LPIC-1");
    expect(snapshot.todayTasks[0]?.title).toBe("GYM");
    expect(snapshot.todayEvents[0]?.title).toBe("Daily");
    expect(snapshot.availability[0]?.type).toBe("working");
    expect(snapshot.preferences[0]?.key).toBe("assistant.response_style");
    expect(snapshot.overdueCount).toBe(2);
    expect(snapshot.stats.completedThisWeek).toBe(5);
    expect(snapshot.stats.habitsDoneThisWeek).toBe(2);
    expect(snapshot.now.timezone).toBe("Europe/Madrid");
    expect(snapshot.now.weekday.length).toBeGreaterThan(0);
  });

  it("lanza si el usuario no existe", async () => {
    const database = { user: { findUnique: vi.fn().mockResolvedValue(null) } } as never;
    await expect(buildAssistantContext(database, "user-1")).rejects.toThrow(/existing user/);
  });

  it("selecciona solo los datos pertinentes y evita pasar la agenda de hoy a una planificación de mañana", () => {
    expect(selectAssistantContextNeeds("¿Qué tareas tengo para hoy?")).toMatchObject({
      todayTasks: true,
      openTasks: false,
      agenda: false,
      habits: false,
      projects: false,
    });
    expect(selectAssistantContextNeeds("Organízame mañana con mis tareas y hábitos")).toMatchObject({
      openTasks: true,
      habits: true,
      agenda: false,
      preferences: true,
    });
    expect(selectAssistantContextNeeds("¿En qué estoy gastando más este mes?").finance).toBe(true);
    expect(selectAssistantContextNeeds("¿Qué tareas tengo hoy?").finance).toBe(false);
    expect(selectAssistantContextNeeds("¿Y por cuánto?", ["¿Cuánto subió el gasto en Alimentación?"]).finance).toBe(true);
    expect(selectAssistantContextNeeds("¿Y por cuánto?", ["¿Qué tareas tengo hoy?"]).finance).toBe(false);
  });

  it("no consulta datos personales opcionales cuando no son pertinentes", async () => {
    const database = {
      user: { findUnique: vi.fn().mockResolvedValue({ name: "Sergio", timezone: "Europe/Madrid" }) },
      habit: { findMany: vi.fn() },
      habitLog: { findMany: vi.fn() },
      project: { findMany: vi.fn() },
      task: { findMany: vi.fn(), count: vi.fn() },
      calendar: { findMany: vi.fn() },
      availabilityRule: { findMany: vi.fn() },
      userPreference: { findMany: vi.fn() },
    };

    const context = await buildAssistantContext(
      database as never,
      "user-1",
      new Date("2026-10-18T12:00:00.000Z"),
      { tasks: false, habits: false, projects: false, agenda: false, preferences: false },
    );

    expect(context.user.timezone).toBe("Europe/Madrid");
    expect(database.task.findMany).not.toHaveBeenCalled();
    expect(database.habit.findMany).not.toHaveBeenCalled();
    expect(database.project.findMany).not.toHaveBeenCalled();
    expect(database.calendar.findMany).not.toHaveBeenCalled();
    expect(database.userPreference.findMany).not.toHaveBeenCalled();
  });

  it("incluye totales deterministas y evita combinar divisas en el contexto financiero", async () => {
    const now = new Date("2026-10-18T12:00:00.000Z");
    const financeRows = [
      { operationDate: new Date("2026-10-03T00:00:00.000Z"), amount: { toNumber: () => -20 }, currency: "EUR", category: "Alimentación" },
      { operationDate: new Date("2026-10-02T00:00:00.000Z"), amount: { toNumber: () => 100 }, currency: "EUR", category: null },
      { operationDate: new Date("2026-09-02T00:00:00.000Z"), amount: { toNumber: () => -10 }, currency: "EUR", category: "Ocio" },
    ];
    const database = {
      user: { findUnique: vi.fn().mockResolvedValue({ name: "Sergio", timezone: "Europe/Madrid" }) },
      financeTransaction: { findMany: vi.fn().mockResolvedValue(financeRows) },
      financeBudget: { findMany: vi.fn().mockResolvedValue([]) },
    } as never;
    const context = await buildAssistantContext(database, "user-1", now, { finance: true });
    expect(context.finance).toMatchObject({
      available: true,
      currency: "EUR",
      currentMonth: { income: 100, expenses: 20, net: 80 },
      previousMonth: { income: 0, expenses: 10, net: -10 },
      categoryComparison: {
        currentFrom: "2026-10-01",
        currentTo: "2026-10-18",
        previousFrom: "2026-09-01",
        previousTo: "2026-09-18",
        comparison: expect.arrayContaining([
          { category: "Alimentación", current: 20, previous: 0, change: 20, changePercent: null },
          { category: "Ocio", current: 0, previous: 10, change: -10, changePercent: -100 },
        ]),
      },
    });

    (database as { financeTransaction: { findMany: ReturnType<typeof vi.fn> } }).financeTransaction.findMany.mockResolvedValue([
      ...financeRows,
      { operationDate: new Date("2026-10-04T00:00:00.000Z"), amount: { toNumber: () => -8 }, currency: "USD", category: "Ocio" },
    ]);
    const mixedCurrencyContext = await buildAssistantContext(database, "user-1", now, { finance: true });
    expect(mixedCurrencyContext.finance).toMatchObject({
      available: false,
      note: "Hay varias divisas; no se agregaron importes entre monedas.",
    });
  });

  it("limita los presupuestos enviados a Pepper e indica si la lista puede estar incompleta", async () => {
    const now = new Date("2026-10-18T12:00:00.000Z");
    const budgets = Array.from({ length: 22 }, (_, index) => ({
      category: `Categoría ${String(index + 1).padStart(2, "0")}`,
      currency: "EUR",
      monthlyLimit: { toNumber: () => 100 },
    }));
    const database = {
      user: { findUnique: vi.fn().mockResolvedValue({ name: "Sergio", timezone: "Europe/Madrid" }) },
      financeTransaction: { findMany: vi.fn().mockResolvedValue([
        { operationDate: new Date("2026-10-03T00:00:00.000Z"), amount: { toNumber: () => -20 }, currency: "EUR", category: "Alimentación" },
      ]) },
      financeBudget: { findMany: vi.fn().mockResolvedValue(budgets) },
    } as never;

    const context = await buildAssistantContext(database, "user-1", now, { finance: true });

    expect((database as { financeBudget: { findMany: ReturnType<typeof vi.fn> } }).financeBudget.findMany)
      .toHaveBeenCalledWith(expect.objectContaining({
        orderBy: [{ category: "asc" }, { currency: "asc" }],
        take: 21,
      }));
    expect(context.finance?.budgets).toHaveLength(20);
    expect(context.finance?.budgetsNote).toMatch(/20 primeros presupuestos/);
  });
});