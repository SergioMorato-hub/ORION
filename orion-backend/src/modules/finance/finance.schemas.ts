import { z } from "zod/v4";

const dateFilter = z.string().date().optional();

export const listTransactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  from: dateFilter,
  to: dateFilter,
  q: z.string().trim().max(200).optional(),
  minAmount: z.coerce.number().finite().optional(),
  maxAmount: z.coerce.number().finite().optional(),
  category: z.string().trim().max(80).optional(),
}).refine((query) =>
  query.minAmount === undefined || query.maxAmount === undefined || query.minAmount <= query.maxAmount,
{
  message: "El importe mínimo no puede superar al máximo.",
  path: ["maxAmount"],
});

export type ListTransactionsQuery = z.infer<typeof listTransactionsQuerySchema>;

export const financeAggregatesQuerySchema = z.object({
  period: z.enum(["month", "3m", "12m", "all", "custom"]).default("month"),
  source: z.enum(["salary", "income"]).default("salary"),
  from: dateFilter,
  to: dateFilter,
}).refine((query) =>
  query.period !== "custom" || (query.from !== undefined && query.to !== undefined),
{
  message: "El periodo personalizado requiere una fecha de inicio y otra de fin.",
  path: ["from"],
}).refine((query) =>
  query.from === undefined || query.to === undefined || query.from <= query.to,
{
  message: "La fecha de inicio no puede superar a la fecha de fin.",
  path: ["to"],
});

export type FinanceAggregatesQuery = z.infer<typeof financeAggregatesQuerySchema>;

const financeAggregateCategorySchema = z.object({
  category: z.string(),
  amount: z.number(),
});

export const financeAggregatesResponseSchema = z.object({
  period: z.enum(["month", "3m", "12m", "all", "custom"]),
  source: z.enum(["salary", "income"]),
  currency: z.string().nullable(),
  range: z.object({ from: z.string().nullable(), to: z.string() }),
  totals: z.object({
    income: z.number(),
    salary: z.number(),
    expenses: z.number(),
    savings: z.number(),
    net: z.number(),
  }),
  flow: z.object({
    income: z.number(),
    destinations: z.number(),
    deficit: z.number(),
    unspent: z.number(),
    savings: z.number(),
    categories: z.array(financeAggregateCategorySchema),
    salaryFlows: z.array(financeAggregateCategorySchema),
    deficitFlows: z.array(financeAggregateCategorySchema),
  }),
  categories: z.array(financeAggregateCategorySchema),
  categoryDetails: z.array(financeAggregateCategorySchema),
  monthly: z.array(z.object({
    month: z.string(),
    income: z.number(),
    salary: z.number(),
    expenses: z.number(),
    savings: z.number(),
    net: z.number(),
    current: z.boolean(),
  })),
  monthlyTrend: z.array(z.object({
    month: z.string(),
    income: z.number(),
    salary: z.number(),
    expenses: z.number(),
    savings: z.number(),
    net: z.number(),
  })),
  monthlyCategories: z.array(z.record(z.string(), z.union([z.number(), z.string()]))),
  daily: z.array(z.object({ date: z.string(), amount: z.number() })),
  topConcepts: z.array(z.object({ concept: z.string(), amount: z.number(), count: z.number() })),
  distribution: z.object({ needs: z.number(), wants: z.number(), savingsDebt: z.number() }),
  balanceEvolution: z.array(z.object({
    date: z.string(),
    balance: z.number(),
    concept: z.string(),
    amount: z.number(),
  })),
});

export const financeAggregatesEnvelopeSchema = z.object({
  success: z.literal(true),
  data: financeAggregatesResponseSchema,
});

export const financeTransactionParamsSchema = z.object({ id: z.string().uuid() });
export const financeCategoryInputSchema = z.object({
  category: z.string().trim().min(1).max(80),
}).strict();
export const financeBudgetInputSchema = z.object({
  category: z.string().trim().min(1).max(80),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  monthlyLimit: z.coerce.number().finite().positive().max(100_000_000),
}).strict().refine(({ monthlyLimit }) =>
  Math.abs(monthlyLimit * 100 - Math.round(monthlyLimit * 100)) < 1e-8,
{
  message: "El límite mensual admite como máximo dos decimales.",
  path: ["monthlyLimit"],
});

export const financeTransactionRowSchema = z.object({
  operationDate: z.date(),
  valueDate: z.date(),
  concept: z.string().trim().min(1).max(500),
  amount: z.string().regex(/^-?\d{1,16}(?:\.\d{1,2})?$/),
  currency: z.string().trim().min(1).max(10),
  balanceAfter: z.string().regex(/^-?\d{1,16}(?:\.\d{1,2})?$/).nullable(),
  balanceCurrency: z.string().trim().min(1).max(10).nullable(),
  bankMovementId: z.string().trim().min(1).max(120),
  officeCode: z.string().trim().max(120).nullable(),
});

export type FinanceTransactionRow = z.infer<typeof financeTransactionRowSchema>;
