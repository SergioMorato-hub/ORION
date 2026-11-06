import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  findFirst: vi.fn(),
  financeFindFirst: vi.fn(),
  financeFindMany: vi.fn(),
  financeGroupBy: vi.fn(),
  budgetFindMany: vi.fn(),
  budgetUpsert: vi.fn(),
  update: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock("@/shared/database/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
    financeTransaction: {
      findFirst: mocks.financeFindFirst,
      findMany: mocks.financeFindMany,
      groupBy: mocks.financeGroupBy,
    },
    financeBudget: {
      findMany: mocks.budgetFindMany,
      upsert: mocks.budgetUpsert,
    },
  },
}));

import { NotFoundError } from "@/shared/errors/app-error.js";
import {
  calculateFinanceFlow,
  calculateExpenseChange,
  getFinanceAggregateDateRange,
  getFinanceAggregates,
  correctTransactionCategory,
  getFinanceBudgets,
  getFinanceInsights,
  setFinanceBudget,
} from "./finance.service.js";

const tx = {
  financeTransaction: {
    findFirst: mocks.findFirst,
    update: mocks.update,
  },
  financeCategoryRule: { upsert: mocks.upsert },
};

describe("correctTransactionCategory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transaction.mockImplementation(async (callback) => callback(tx));
    mocks.findFirst.mockResolvedValue({ id: "transaction-1", concept: "COMPRA CAFÉ CENTRAL 123" });
    mocks.update.mockResolvedValue({ id: "transaction-1", category: "Alimentación" });
    mocks.financeFindFirst.mockResolvedValue(null);
    mocks.financeFindMany.mockResolvedValue([]);
    mocks.financeGroupBy.mockResolvedValue([]);
    mocks.budgetFindMany.mockResolvedValue([]);
  });

  describe("calculateExpenseChange", () => {
    it("returns the expense change and leaves an undefined zero baseline unreported", () => {
      expect(calculateExpenseChange(150, 100)).toBe(50);
      expect(calculateExpenseChange(50, 100)).toBe(-50);
      expect(calculateExpenseChange(0, 0)).toBe(0);
      expect(calculateExpenseChange(12, 0)).toBeNull();
    });

    describe("calculateFinanceFlow", () => {
      it("balances spending against salary and exposes a separate prior-balance deficit", () => {
        const categories = [{ category: "Vivienda", amount: 700 }, { category: "Alimentación", amount: 300 }];
        const flow = calculateFinanceFlow(900, 1_200, categories, 0, "salary");
        expect(flow.income + flow.deficit).toBe(flow.destinations);
        expect(flow).toMatchObject({ income: 900, deficit: 100, unspent: 0 });
        expect(flow.salaryFlows.reduce((sum, item) => sum + item.amount, 0)).toBe(900);
        expect(flow.deficitFlows.reduce((sum, item) => sum + item.amount, 0)).toBe(100);
      });

      it("uses Europe/Madrid calendar boundaries across DST and a local month change", () => {
        const dstDay = getFinanceAggregateDateRange("month", new Date("2026-03-29T01:30:00.000Z"));
        expect(dstDay.start?.toISOString()).toBe("2026-03-01T00:00:00.000Z");
        expect(dstDay.end.toISOString()).toBe("2026-03-30T00:00:00.000Z");

        const localMonthChange = getFinanceAggregateDateRange("12m", new Date("2026-03-31T22:30:00.000Z"));
        expect(localMonthChange.start?.toISOString()).toBe("2025-05-01T00:00:00.000Z");
        expect(localMonthChange.end.toISOString()).toBe("2026-04-02T00:00:00.000Z");
      });

      it("includes both selected dates in a custom range", () => {
        const range = getFinanceAggregateDateRange("custom", new Date("2026-05-10T12:00:00.000Z"), {
          from: "2025-12-15",
          to: "2026-01-03",
        });
        expect(range.start?.toISOString()).toBe("2025-12-15T00:00:00.000Z");
        expect(range.end.toISOString()).toBe("2026-01-04T00:00:00.000Z");
      });

      it("returns a stable, zero-valued aggregate contract when the user has no transactions", async () => {
        const result = await getFinanceAggregates("user-1", { period: "month", source: "salary" }, new Date("2026-05-10T12:00:00.000Z"));
        expect(result).toMatchObject({
          period: "month",
          source: "salary",
          currency: null,
          totals: { income: 0, salary: 0, expenses: 0, savings: 0, net: 0 },
          flow: { income: 0, destinations: 0, deficit: 0, unspent: 0, salaryFlows: [], deficitFlows: [] },
          categories: [],
          monthly: [],
          balanceEvolution: [],
        });
      });

      it("reports unspent salary and permits switching to total income", () => {
        const categories = [{ category: "Vivienda", amount: 300 }];
        const salaryFlow = calculateFinanceFlow(1_000, 1_200, categories, 100, "salary");
        const totalIncomeFlow = calculateFinanceFlow(1_000, 1_200, categories, 100, "income");
        expect(salaryFlow).toMatchObject({ income: 1_000, destinations: 400, deficit: 0, unspent: 600 });
        expect(salaryFlow.salaryFlows.reduce((sum, item) => sum + item.amount, 0)).toBe(1_000);
        expect(totalIncomeFlow.income + totalIncomeFlow.deficit).toBe(totalIncomeFlow.destinations + totalIncomeFlow.unspent);
      });

      it("does not invent salary for a zero-salary period", () => {
        expect(calculateFinanceFlow(0, 0, [], 0, "salary")).toMatchObject({
          income: 0,
          destinations: 0,
          deficit: 0,
          unspent: 0,
        });
      });
    });
  });

  it("persists the correction and a normalized user-specific learning rule", async () => {
    const result = await correctTransactionCategory("user-1", "transaction-1", " Alimentación ");

    expect(result).toEqual({ id: "transaction-1", category: "Alimentación", learned: true });
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { id: "transaction-1", userId: "user-1" },
      select: { id: true, concept: true },
    });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "transaction-1" },
      data: { category: "Alimentación" },
      select: { id: true, category: true },
    });
    expect(mocks.upsert).toHaveBeenCalledWith({
      where: { userId_normalizedConcept: { userId: "user-1", normalizedConcept: "cafe central" } },
      create: { userId: "user-1", normalizedConcept: "cafe central", category: "Alimentación" },
      update: { category: "Alimentación" },
    });
  });

  it("persists a category correction without learning an empty normalized concept", async () => {
    mocks.findFirst.mockResolvedValue({ id: "transaction-1", concept: "Compra tarjeta" });
    mocks.update.mockResolvedValueOnce({ id: "transaction-1", category: "Ocio" });

    const result = await correctTransactionCategory("user-1", "transaction-1", "Ocio");

    expect(result).toEqual({ id: "transaction-1", category: "Ocio", learned: false });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "transaction-1" },
      data: { category: "Ocio" },
      select: { id: true, category: true },
    });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("does not reveal or update a transaction owned by another user", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await expect(correctTransactionCategory("user-2", "transaction-1", "Alimentación")).rejects.toBeInstanceOf(NotFoundError);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("calculates recurring charges, category changes, and a conservative linear estimate", async () => {
    const expense = (day: string, amount: number, concept: string, category: string) => ({
      operationDate: new Date(`${day}T00:00:00.000Z`),
      amount: { toNumber: () => -amount },
      concept,
      category,
    });
    mocks.financeFindFirst.mockResolvedValue({ currency: "EUR" });
    mocks.financeFindMany.mockResolvedValue([
      expense("2026-01-20", 12, "NETFLIX 001", "Servicios"),
      expense("2026-02-20", 12, "NETFLIX 002", "Servicios"),
      expense("2026-03-20", 12, "NETFLIX 003", "Servicios"),
      expense("2026-02-05", 100, "ALIMENTOS FEB", "Alimentación"),
      expense("2026-03-05", 100, "ALIMENTOS MAR", "Alimentación"),
      expense("2026-04-05", 100, "ALIMENTOS ABR", "Alimentación"),
      expense("2026-05-01", 50, "ALIMENTOS MAY 1", "Alimentación"),
      expense("2026-05-05", 150, "ALIMENTOS MAY 2", "Alimentación"),
    ]);

    const result = await getFinanceInsights("user-1", new Date("2026-05-10T12:00:00.000Z"));
    expect(result.categories[0]).toEqual({ category: "Alimentación", amount: 500 });
    expect(result.recurring).toContainEqual(expect.objectContaining({
      concept: "netflix",
      occurrences: 3,
      confidence: 0.75,
    }));
    expect(result.anomalies).toContainEqual(expect.objectContaining({
      category: "Alimentación",
      current: 200,
      monthlyBaseline: 100,
      increase: 100,
    }));
    expect(result.forecast).toMatchObject({ amount: 620, actualToDate: 200, confidence: "low" });
  });

  it("upserts a budget scoped to the authenticated user and computes current-month progress", async () => {
    mocks.budgetUpsert.mockResolvedValue({ id: "budget-1", userId: "user-1" });
    await setFinanceBudget("user-1", { category: "Alimentación", currency: "EUR", monthlyLimit: 100 });
    expect(mocks.budgetUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_category_currency: { userId: "user-1", category: "Alimentación", currency: "EUR" } },
      create: expect.objectContaining({ userId: "user-1", category: "Alimentación", currency: "EUR" }),
    }));

    mocks.budgetFindMany.mockResolvedValue([{
      id: "budget-1",
      userId: "user-1",
      category: "Alimentación",
      currency: "EUR",
      monthlyLimit: { toNumber: () => 100 },
    }]);
    mocks.financeGroupBy.mockResolvedValue([{
      category: "Alimentación",
      currency: "EUR",
      _sum: { amount: { toNumber: () => -25 } },
    }]);
    const result = await getFinanceBudgets("user-1", new Date("2026-05-10T12:00:00.000Z"));
    expect(result[0]).toMatchObject({
      monthlyLimit: 100,
      spent: 25,
      remaining: 75,
      percentUsed: 25,
      estimate: 77.5,
    });
  });
});
