import { describe, expect, it } from "vitest";
import {
  financeAggregatesEnvelopeSchema,
  financeAggregatesQuerySchema,
  financeBudgetInputSchema,
  financeCategoryInputSchema,
} from "./finance.schemas.js";

describe("finance input schemas", () => {
  it("accepts positive cent-precision budgets in an uppercase ISO-like currency", () => {
    expect(financeBudgetInputSchema.parse({
      category: " Alimentación ",
      currency: "EUR",
      monthlyLimit: "125.50",
    })).toMatchObject({ category: "Alimentación", currency: "EUR", monthlyLimit: 125.5 });
  });

  it("rejects invalid currencies, non-positive values, and excess precision", () => {
    expect(financeBudgetInputSchema.safeParse({ category: "Ocio", currency: "eur", monthlyLimit: 20 }).success).toBe(false);
    expect(financeBudgetInputSchema.safeParse({ category: "Ocio", currency: "EUR", monthlyLimit: 0 }).success).toBe(false);
    expect(financeBudgetInputSchema.safeParse({ category: "Ocio", currency: "EUR", monthlyLimit: 20.001 }).success).toBe(false);
  });

  it("requires a non-empty category correction", () => {
    expect(financeCategoryInputSchema.safeParse({ category: "  " }).success).toBe(false);
    expect(financeCategoryInputSchema.parse({ category: " Salud " }).category).toBe("Salud");
  });

  it("applies stable aggregate query defaults and rejects unsupported periods", () => {
    expect(financeAggregatesQuerySchema.parse({})).toEqual({ period: "month", source: "salary" });
    expect(financeAggregatesQuerySchema.safeParse({ period: "week" }).success).toBe(false);
  });

  it("requires a valid inclusive date range for custom aggregate periods", () => {
    expect(financeAggregatesQuerySchema.parse({
      period: "custom",
      source: "income",
      from: "2025-12-15",
      to: "2026-01-03",
    })).toMatchObject({ period: "custom", from: "2025-12-15", to: "2026-01-03" });
    expect(financeAggregatesQuerySchema.safeParse({ period: "custom", from: "2026-01-01" }).success).toBe(false);
    expect(financeAggregatesQuerySchema.safeParse({
      period: "custom",
      from: "2026-02-01",
      to: "2026-01-31",
    }).success).toBe(false);
  });

  it("locks the aggregate endpoint envelope and response shape", () => {
    const response = {
      success: true,
      data: {
        period: "month",
        source: "salary",
        currency: "EUR",
        range: { from: "2026-05-01", to: "2026-05-11" },
        totals: { income: 2100, salary: 2100, expenses: 1150, savings: 0, net: 950 },
        flow: {
          income: 2100,
          destinations: 1150,
          deficit: 0,
          unspent: 950,
          savings: 0,
          categories: [{ category: "Vivienda", amount: 800 }],
          salaryFlows: [{ category: "Vivienda", amount: 800 }, { category: "Ahorro / sin gastar", amount: 950 }],
          deficitFlows: [],
        },
        categories: [{ category: "Vivienda", amount: 800 }],
        categoryDetails: [{ category: "Vivienda", amount: 800 }],
        monthly: [{ month: "2026-05", income: 2100, salary: 2100, expenses: 1150, savings: 0, net: 950, current: true }],
        monthlyTrend: [{ month: "2026-05", income: 2100, salary: 2100, expenses: 1150, savings: 0, net: 950 }],
        monthlyCategories: [{ month: "2026-05", Vivienda: 800 }],
        daily: [{ date: "2026-05-10", amount: 50 }],
        topConcepts: [{ concept: "super mercado", amount: 50, count: 1 }],
        distribution: { needs: 800, wants: 350, savingsDebt: 0 },
        balanceEvolution: [{ date: "2026-05-10", balance: 5000, concept: "Compra", amount: -50 }],
      },
    };
    expect(financeAggregatesEnvelopeSchema.parse(response)).toEqual(response);
    expect(financeAggregatesEnvelopeSchema.safeParse({
      success: true,
      data: { period: "month", source: "salary" },
    }).success).toBe(false);
  });
});
