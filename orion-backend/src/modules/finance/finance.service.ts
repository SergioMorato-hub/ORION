import { Prisma } from "@prisma/client";
import { prisma } from "@/shared/database/prisma.js";
import { NotFoundError, ValidationError } from "@/shared/errors/app-error.js";
import type { ListTransactionsQuery } from "./finance.schemas.js";
import { classifyFinanceConcept, normalizeFinanceConcept } from "./finance-categorizer.js";
import {
  removeInFileDuplicates,
  type ParsedFinanceWorkbook,
} from "./finance.xlsx.js";
import { financeAggregatesResponseSchema, type FinanceAggregatesQuery } from "./finance.schemas.js";

function dateFromIso(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

function queryDateRange(query: ListTransactionsQuery) {
  const operationDate: Prisma.DateTimeFilter = {};
  if (query.from) operationDate.gte = dateFromIso(query.from);
  if (query.to) {
    const toExclusive = dateFromIso(query.to);
    toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
    operationDate.lt = toExclusive;
  }
  return Object.keys(operationDate).length > 0 ? operationDate : undefined;
}

export async function listTransactions(userId: string, query: ListTransactionsQuery) {
  const amount: Prisma.DecimalFilter = {};
  if (query.minAmount !== undefined) amount.gte = new Prisma.Decimal(query.minAmount);
  if (query.maxAmount !== undefined) amount.lte = new Prisma.Decimal(query.maxAmount);

  const where: Prisma.FinanceTransactionWhereInput = {
    userId,
    operationDate: queryDateRange(query),
    concept: query.q ? { contains: query.q, mode: "insensitive" } : undefined,
    amount: Object.keys(amount).length > 0 ? amount : undefined,
    category: query.category === "Sin categorizar"
      ? null
      : query.category === "Ahorro / inversión"
        ? { in: ["Ahorro", "Inversión", "Inversion", "Inversiones", "Ahorro e inversión", "Ahorro / inversión"] }
        : query.category,
  };
  const [transactions, total] = await prisma.$transaction([
    prisma.financeTransaction.findMany({
      where,
      orderBy: [{ operationDate: "desc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.financeTransaction.count({ where }),
  ]);
  const categoryRules = await prisma.financeCategoryRule.findMany({
    where: {
      userId,
      normalizedConcept: { in: [...new Set(transactions.map((transaction) => normalizeFinanceConcept(transaction.concept)))] },
    },
    select: { normalizedConcept: true, category: true },
  });
  return {
    items: transactions.map((transaction) => {
      const classification = classifyFinanceConcept(transaction.concept, categoryRules);
      const matchesSavedCategory = classification.category === transaction.category;
      return {
        ...transaction,
        categorySuggestion: transaction.category ? null : classification.category,
        categoryConfidence: transaction.category ? (matchesSavedCategory ? classification.confidence : 1) : classification.confidence,
        categorySource: transaction.category ? (matchesSavedCategory ? classification.source : "user") : classification.source,
      };
    }),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      pageCount: Math.ceil(total / query.pageSize),
    },
  };
}

export async function importTransactions(
  userId: string,
  fileName: string,
  parsed: ParsedFinanceWorkbook,
) {
  const { transactions, duplicates: inFileDuplicates } = removeInFileDuplicates(parsed.transactions);
  return prisma.$transaction(async (tx) => {
    const learnedRules = await tx.financeCategoryRule.findMany({
      where: {
        userId,
        normalizedConcept: { in: [...new Set(transactions.map((transaction) => normalizeFinanceConcept(transaction.concept)))] },
      },
      select: { normalizedConcept: true, category: true },
    });
    const batch = await tx.financeImportBatch.create({
      data: {
        userId,
        fileName,
        status: parsed.errors.length > 0 ? "partial" : "success",
        errorDetail: parsed.errors.length > 0 ? `${parsed.errors.length} filas no se pudieron importar.` : null,
      },
    });
    const result = transactions.length > 0
      ? await tx.financeTransaction.createMany({
        data: transactions.map((transaction) => {
          const classification = classifyFinanceConcept(transaction.concept, learnedRules);
          const category = classification.confidence >= 0.9 ? classification.category : null;
          return { ...transaction, category, userId, importBatchId: batch.id };
        }),
        skipDuplicates: true,
      })
      : { count: 0 };
    const databaseDuplicates = transactions.length - result.count;
    const duplicateCount = inFileDuplicates + databaseDuplicates;
    const categorized = await tx.financeTransaction.count({
      where: { userId, importBatchId: batch.id, category: { not: null } },
    });
    const status = parsed.errors.length > 0 ? "partial" : "success";
    await tx.financeImportBatch.update({
      where: { id: batch.id },
      data: {
        status,
        rowCount: result.count,
        errorDetail: parsed.errors.length > 0 ? `${parsed.errors.length} filas no se pudieron importar.` : null,
      },
    });
    return {
      batchId: batch.id,
      totalRows: parsed.totalRows,
      imported: result.count,
      categorized,
      duplicates: duplicateCount,
      errors: parsed.errors,
      dateRange: parsed.dateRange,
      status,
    };
  });
}

export async function correctTransactionCategory(userId: string, transactionId: string, category: string) {
  const normalizedCategory = category.trim();
  if (!normalizedCategory || normalizedCategory.length > 80) {
    throw new ValidationError("La categoría debe tener entre 1 y 80 caracteres.");
  }
  return prisma.$transaction(async (tx) => {
    const transaction = await tx.financeTransaction.findFirst({
      where: { id: transactionId, userId },
      select: { id: true, concept: true },
    });
    if (!transaction) throw new NotFoundError("Finance transaction");
    const normalizedConcept = normalizeFinanceConcept(transaction.concept);

    const updated = await tx.financeTransaction.update({
      where: { id: transaction.id },
      data: { category: normalizedCategory },
      select: { id: true, category: true },
    });
    if (normalizedConcept) {
      await tx.financeCategoryRule.upsert({
        where: { userId_normalizedConcept: { userId, normalizedConcept } },
        create: { userId, normalizedConcept, category: normalizedCategory },
        update: { category: normalizedCategory },
      });
    }
    return { ...updated, learned: Boolean(normalizedConcept) };
  });
}

export async function setFinanceBudget(
  userId: string,
  input: { category: string; currency: string; monthlyLimit: number },
) {
  const category = input.category.trim();
  if (!category || category.length > 80) throw new ValidationError("La categoría debe tener entre 1 y 80 caracteres.");
  return prisma.financeBudget.upsert({
    where: { userId_category_currency: { userId, category, currency: input.currency } },
    create: { userId, category, currency: input.currency, monthlyLimit: new Prisma.Decimal(input.monthlyLimit.toFixed(2)) },
    update: { monthlyLimit: new Prisma.Decimal(input.monthlyLimit.toFixed(2)) },
  });
}

export async function getFinanceBudgets(userId: string, now = new Date()) {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const endOfCurrentDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const [budgets, expenseGroups] = await Promise.all([
    prisma.financeBudget.findMany({ where: { userId }, orderBy: [{ currency: "asc" }, { category: "asc" }] }),
    prisma.financeTransaction.groupBy({
      by: ["category", "currency"],
      where: { userId, category: { not: null }, amount: { lt: 0 }, operationDate: { gte: monthStart, lt: endOfCurrentDay } },
      _sum: { amount: true },
    }),
  ]);
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsedDays = now.getUTCDate();
  return budgets.map((budget) => {
    const limit = budget.monthlyLimit.toNumber();
    const group = expenseGroups.find((item) => item.category === budget.category && item.currency === budget.currency);
    const spent = Math.abs(group?._sum.amount?.toNumber() ?? 0);
    const roundedSpent = Math.round((spent + Number.EPSILON) * 100) / 100;
    return {
      ...budget,
      monthlyLimit: limit,
      spent: roundedSpent,
      remaining: Math.round((limit - roundedSpent + Number.EPSILON) * 100) / 100,
      percentUsed: limit > 0 ? Math.round(roundedSpent / limit * 1_000) / 10 : 0,
      estimate: elapsedDays >= 5 ? Math.round((roundedSpent / elapsedDays * daysInMonth + Number.EPSILON) * 100) / 100 : null,
      daysElapsed: elapsedDays,
      daysInMonth,
    };
  });
}

export async function recordFailedImport(userId: string, fileName: string, detail: string) {
  return prisma.financeImportBatch.create({
    data: { userId, fileName, status: "error", errorDetail: detail },
  });
}

interface MonthlyAggregate {
  month: string;
  income: number;
  expenses: number;
}

interface ConceptAggregate {
  concept: string;
  amount: number;
  count: number;
}

export function calculateExpenseChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / previous) * 100;
}

type FinanceAggregateRow = {
  category: string | null;
  amount: number;
};

type FinanceMonthlyRow = {
  month: string;
  income: number;
  salary: number;
  expenses: number;
  savings: number;
  net: number;
};

function madridDate(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now).reduce<Record<string, string>>((result, part) => {
    if (part.type !== "literal") result[part.type] = part.value;
    return result;
  }, {});
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

function utcDate(year: number, month: number, day = 1) {
  return new Date(Date.UTC(year, month - 1, day));
}

export function getFinanceAggregateDateRange(
  period: FinanceAggregatesQuery["period"],
  now: Date,
  customRange?: Pick<FinanceAggregatesQuery, "from" | "to">,
) {
  const { year, month, day } = madridDate(now);
  if (period === "custom") {
    if (!customRange?.from || !customRange.to) {
      throw new Error("Custom finance aggregate periods require start and end dates.");
    }
    const [startYear, startMonth, startDay] = customRange.from.split("-").map(Number);
    const [endYear, endMonth, endDay] = customRange.to.split("-").map(Number);
    return {
      start: utcDate(startYear!, startMonth!, startDay!),
      end: utcDate(endYear!, endMonth!, endDay! + 1),
    };
  }
  const start = period === "month"
    ? utcDate(year, month)
    : period === "3m"
      ? utcDate(year, month - 2)
      : period === "12m"
        ? utcDate(year, month - 11)
        : undefined;
  return { start, end: utcDate(year, month, day + 1) };
}

function isSavingsCategory(category: string | null) {
  const normalized = category?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("es");
  return normalized === "ahorro" || normalized === "inversion" || normalized === "inversiones"
    || normalized === "ahorro e inversion" || normalized === "ahorro / inversion";
}

export function calculateFinanceFlow(
  salary: number,
  totalIncome: number,
  expenseCategories: Array<{ category: string; amount: number }>,
  savings: number,
  source: "salary" | "income",
) {
  const income = source === "income" ? totalIncome : salary;
  const savingCategory = { category: "Ahorro / inversión", amount: savings };
  const regularDestinations = [...expenseCategories, ...(savings > 0 ? [savingCategory] : [])];
  const spent = regularDestinations.reduce((total, item) => total + item.amount, 0);
  const deficit = Math.max(0, spent - income);
  const unspent = Math.max(0, income - spent);
  let availableIncome = income;
  const salaryFlows: Array<{ category: string; amount: number }> = [];
  const deficitFlows: Array<{ category: string; amount: number }> = [];
  for (const destination of regularDestinations) {
    const salaryAmount = Math.min(availableIncome, destination.amount);
    if (salaryAmount > 0) salaryFlows.push({ category: destination.category, amount: salaryAmount });
    availableIncome -= salaryAmount;
    if (destination.amount > salaryAmount) {
      deficitFlows.push({ category: destination.category, amount: destination.amount - salaryAmount });
    }
  }
  if (unspent > 0) salaryFlows.push({ category: "Ahorro / sin gastar", amount: unspent });
  return {
    income,
    destinations: spent,
    deficit,
    unspent,
    categories: expenseCategories,
    savings,
    salaryFlows,
    deficitFlows,
  };
}

export async function getFinanceAggregates(
  userId: string,
  query: FinanceAggregatesQuery,
  now = new Date(),
) {
  const latest = await prisma.financeTransaction.findFirst({
    where: { userId },
    orderBy: [{ operationDate: "desc" }, { createdAt: "desc" }],
    select: { currency: true },
  });
  const currency = latest?.currency ?? null;
  const { year, month, day } = madridDate(now);
  const { start: periodStart, end: periodEnd } = getFinanceAggregateDateRange(query.period, now, query);
  const where = Prisma.sql`
    "userId" = ${userId}
    ${currency ? Prisma.sql`AND currency = ${currency}` : Prisma.empty}
    ${periodStart ? Prisma.sql`AND "operationDate" >= ${periodStart}` : Prisma.empty}
    AND "operationDate" < ${periodEnd}
  `;
  const customDailyStart = query.period === "custom" && periodStart
    ? utcDate(
      periodEnd.getUTCFullYear(),
      periodEnd.getUTCMonth() + 1,
      periodEnd.getUTCDate() - 400,
    )
    : undefined;
  const dailyStart = query.period === "all"
    ? utcDate(year, month, day - 399)
    : customDailyStart && periodStart
      ? new Date(Math.max(customDailyStart.getTime(), periodStart.getTime()))
      : periodStart;
  const dailyWhere = dailyStart
    ? Prisma.sql`${where} AND "operationDate" >= ${dailyStart}`
    : where;

  if (!currency) {
    return financeAggregatesResponseSchema.parse({
      period: query.period,
      source: query.source,
      currency: null,
      range: { from: periodStart?.toISOString().slice(0, 10) ?? null, to: periodEnd.toISOString().slice(0, 10) },
      totals: { income: 0, salary: 0, expenses: 0, savings: 0, net: 0 },
      flow: { income: 0, destinations: 0, deficit: 0, unspent: 0, categories: [], savings: 0, salaryFlows: [], deficitFlows: [] },
      categories: [],
      categoryDetails: [],
      monthly: [],
      monthlyTrend: [],
      monthlyCategories: [],
      daily: [],
      topConcepts: [],
      distribution: { needs: 0, wants: 0, savingsDebt: 0 },
      balanceEvolution: [],
    });
  }

  const [incomeRows, expenseRows, monthlyRows, monthlyTrendRows, monthlyCategoryRows, dailyRows, conceptRows, balanceRows] = await Promise.all([
    prisma.$queryRaw<Array<{ category: string | null; amount: number }>>(Prisma.sql`
      SELECT category, COALESCE(SUM(amount), 0)::float8 AS amount
      FROM finance_transactions WHERE ${where} AND amount > 0
        AND (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
      GROUP BY category
    `),
    prisma.$queryRaw<FinanceAggregateRow[]>(Prisma.sql`
      SELECT category, COALESCE(SUM(-amount), 0)::float8 AS amount
      FROM finance_transactions
      WHERE ${where} AND amount < 0
        AND (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
      GROUP BY category
      ORDER BY SUM(-amount) DESC
    `),
    prisma.$queryRaw<FinanceMonthlyRow[]>(Prisma.sql`
      SELECT TO_CHAR(DATE_TRUNC('month', "operationDate"), 'YYYY-MM') AS month,
        COALESCE(SUM(CASE WHEN amount > 0 AND
          (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
          THEN amount ELSE 0 END), 0)::float8 AS income,
        COALESCE(SUM(CASE WHEN amount > 0 AND
          (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
          AND
          LOWER(COALESCE(category, '')) IN ('nómina', 'nomina', 'salario', 'ingresos')
          THEN amount ELSE 0 END), 0)::float8 AS salary,
        COALESCE(SUM(CASE WHEN amount < 0 AND
          (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
          AND LOWER(COALESCE(category, '')) NOT IN ('ahorro', 'inversión', 'inversion', 'inversiones', 'ahorro e inversión', 'ahorro e inversion', 'ahorro / inversion')
          THEN -amount ELSE 0 END), 0)::float8 AS expenses
        , COALESCE(SUM(CASE WHEN amount < 0 AND
          LOWER(COALESCE(category, '')) IN ('ahorro', 'inversión', 'inversion', 'inversiones', 'ahorro e inversión', 'ahorro e inversion', 'ahorro / inversion')
          THEN -amount ELSE 0 END), 0)::float8 AS savings,
        COALESCE(SUM(CASE WHEN
          (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
          THEN amount ELSE 0 END), 0)::float8 AS net
      FROM finance_transactions WHERE ${where}
      GROUP BY DATE_TRUNC('month', "operationDate")
      ORDER BY DATE_TRUNC('month', "operationDate")
    `),
    prisma.$queryRaw<Array<{ month: string; income: number; salary: number; expenses: number; savings: number; net: number }>>(Prisma.sql`
      SELECT TO_CHAR(DATE_TRUNC('month', "operationDate"), 'YYYY-MM') AS month,
        COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0)::float8 AS income,
        COALESCE(SUM(CASE WHEN amount > 0 AND
          LOWER(COALESCE(category, '')) IN ('nómina', 'nomina', 'salario', 'ingresos')
          THEN amount ELSE 0 END), 0)::float8 AS salary,
        COALESCE(SUM(CASE WHEN amount < 0 AND
          LOWER(COALESCE(category, '')) NOT IN ('ahorro', 'inversión', 'inversion', 'inversiones', 'ahorro e inversión', 'ahorro e inversion', 'ahorro / inversion')
          THEN -amount ELSE 0 END), 0)::float8 AS expenses,
        COALESCE(SUM(CASE WHEN amount < 0 AND
          LOWER(COALESCE(category, '')) IN ('ahorro', 'inversión', 'inversion', 'inversiones', 'ahorro e inversión', 'ahorro e inversion', 'ahorro / inversion')
          THEN -amount ELSE 0 END), 0)::float8 AS savings,
        COALESCE(SUM(amount), 0)::float8 AS net
      FROM finance_transactions
      WHERE "userId" = ${userId} AND currency = ${currency}
        AND "operationDate" >= ${utcDate(year, month - 11)} AND "operationDate" < ${periodEnd}
        AND (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
      GROUP BY DATE_TRUNC('month', "operationDate")
      ORDER BY DATE_TRUNC('month', "operationDate")
    `),
    prisma.$queryRaw<Array<{ month: string; category: string | null; amount: number }>>(Prisma.sql`
      SELECT TO_CHAR(DATE_TRUNC('month', "operationDate"), 'YYYY-MM') AS month, category,
        COALESCE(SUM(-amount), 0)::float8 AS amount
      FROM finance_transactions
      WHERE ${where} AND amount < 0
        AND (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
      GROUP BY DATE_TRUNC('month', "operationDate"), category
      ORDER BY DATE_TRUNC('month', "operationDate")
    `),
    prisma.$queryRaw<Array<{ date: string; amount: number }>>(Prisma.sql`
      SELECT TO_CHAR("operationDate", 'YYYY-MM-DD') AS date,
        COALESCE(SUM(-amount), 0)::float8 AS amount
      FROM finance_transactions
      WHERE ${dailyWhere} AND amount < 0
        AND (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
        AND LOWER(COALESCE(category, '')) NOT IN ('ahorro', 'inversión', 'inversion', 'inversiones', 'ahorro e inversión', 'ahorro e inversion', 'ahorro / inversion')
      GROUP BY "operationDate" ORDER BY "operationDate"
    `),
    prisma.$queryRaw<Array<{ concept: string; amount: number; count: number }>>(Prisma.sql`
      SELECT concept, COALESCE(SUM(-amount), 0)::float8 AS amount, COUNT(*)::int AS count
      FROM finance_transactions
      WHERE ${where} AND amount < 0
        AND (category IS NULL OR (LOWER(category) NOT LIKE '%transfer%' AND LOWER(category) NOT LIKE '%tarjeta%'))
        AND LOWER(COALESCE(category, '')) NOT IN ('ahorro', 'inversión', 'inversion', 'inversiones', 'ahorro e inversión', 'ahorro e inversion', 'ahorro / inversion')
      GROUP BY concept ORDER BY SUM(-amount) DESC LIMIT 200
    `),
    prisma.$queryRaw<Array<{ date: string; balance: number; concept: string; amount: number }>>(Prisma.sql`
      SELECT DISTINCT ON ("operationDate") TO_CHAR("operationDate", 'YYYY-MM-DD') AS date,
        "balanceAfter"::float8 AS balance, concept, amount::float8 AS amount
      FROM finance_transactions
      WHERE ${where} AND "balanceAfter" IS NOT NULL AND "balanceCurrency" = ${currency}
      ORDER BY "operationDate" DESC, "createdAt" DESC LIMIT 365
    `),
  ]);
  const income = incomeRows.reduce((total, item) => total + item.amount, 0);
  const salary = incomeRows
    .filter((item) => ["nomina", "salario", "ingresos"].includes(
      item.category?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("es") ?? "",
    ))
    .reduce((total, item) => total + item.amount, 0);
  const categoryDetails = expenseRows
    .filter((item) => !isSavingsCategory(item.category))
    .map((item) => ({ category: item.category ?? "Sin categorizar", amount: item.amount }));
  const savings = expenseRows
    .filter((item) => isSavingsCategory(item.category))
    .reduce((total, item) => total + item.amount, 0);
  const uncategorized = categoryDetails.find((item) => item.category === "Sin categorizar");
  const mainCategories = categoryDetails.filter((item) => item.category !== "Sin categorizar").slice(0, 6);
  const visibleNames = new Set([...mainCategories.map((item) => item.category), ...(uncategorized ? ["Sin categorizar"] : [])]);
  const otherAmount = categoryDetails
    .filter((item) => !visibleNames.has(item.category))
    .reduce((total, item) => total + item.amount, 0);
  const categories = [
    ...mainCategories,
    ...(uncategorized ? [uncategorized] : []),
    ...(otherAmount > 0 ? [{ category: "Otras", amount: otherAmount }] : []),
  ].sort((a, b) => b.amount - a.amount);
  const totalExpenses = categoryDetails.reduce((total, item) => total + item.amount, 0);
  const flow = calculateFinanceFlow(salary, income, categories, savings, query.source);
  const normalizeCategory = (category: string) => category.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
  const needs = new Set(["vivienda", "alimentacion", "transporte", "salud", "educacion", "servicios"]);
  const savingsDebt = new Set(["ahorro", "inversion", "ahorro e inversion", "deudas y prestamos", "deudas", "prestamos"]);
  const distribution = categoryDetails.reduce((result, item) => {
    const category = normalizeCategory(item.category);
    if (needs.has(category)) result.needs += item.amount;
    else if (savingsDebt.has(category)) result.savingsDebt += item.amount;
    else result.wants += item.amount;
    return result;
  }, { needs: 0, wants: 0, savingsDebt: savings });
  const savingsDebtCategories = categoryDetails
    .filter((item) => savingsDebt.has(normalizeCategory(item.category)))
    .reduce((total, item) => total + item.amount, 0) + savings;
  distribution.savingsDebt = savingsDebtCategories;
  const topCategories = categories
    .map((item) => item.category)
    .filter((category) => category !== "Otras" && category !== "Sin categorizar")
    .slice(0, 5);
  const hasUncategorized = monthlyCategoryRows.some((row) => row.category === null);
  const hasSavingsCategory = monthlyCategoryRows.some((row) => isSavingsCategory(row.category));
  const monthlyVisibleCategories = new Set([
    ...topCategories,
    ...(hasUncategorized ? ["Sin categorizar"] : []),
    ...(hasSavingsCategory ? ["Ahorro / inversión"] : []),
  ]);
  const categoryMonths = new Map<string, Record<string, number>>();
  for (const row of monthlyCategoryRows) {
    const category = row.category ?? "Sin categorizar";
    const key = isSavingsCategory(category)
      ? "Ahorro / inversión"
      : monthlyVisibleCategories.has(category) ? category : "Otras";
    const monthlyCategory = categoryMonths.get(row.month) ?? {};
    monthlyCategory[key] = (monthlyCategory[key] ?? 0) + row.amount;
    categoryMonths.set(row.month, monthlyCategory);
  }
  const currentMonthKey = `${year}-${String(month).padStart(2, "0")}`;
  const monthlyTrendMap = new Map(monthlyTrendRows.map((row) => [row.month, row]));
  const monthlyTrend = Array.from({ length: 12 }, (_, index) => {
    const date = utcDate(year, month - 11 + index);
    const monthKey = date.toISOString().slice(0, 7);
    return monthlyTrendMap.get(monthKey) ?? { month: monthKey, income: 0, salary: 0, expenses: 0, savings: 0, net: 0 };
  });
  const monthlySeries = query.period === "all" || query.period === "custom"
    ? monthlyRows
    : Array.from({ length: query.period === "month" ? 1 : query.period === "3m" ? 3 : 12 }, (_, index) => {
      const monthDate = utcDate(year, month - (query.period === "month" ? 0 : query.period === "3m" ? 2 : 11) + index);
      const monthKey = monthDate.toISOString().slice(0, 7);
      return monthlyRows.find((row) => row.month === monthKey) ?? {
        month: monthKey,
        income: 0,
        salary: 0,
        expenses: 0,
        savings: 0,
        net: 0,
      };
    });
  const monthlyCategoryKeys = new Set(monthlyCategoryRows.map((row) => {
    const category = row.category ?? "Sin categorizar";
    return isSavingsCategory(category) ? "Ahorro / inversión" : monthlyVisibleCategories.has(category) ? category : "Otras";
  }));
  const monthlyCategorySeries = monthlySeries.map((row) => ({
    month: row.month,
    ...Object.fromEntries([...monthlyCategoryKeys].map((key) => [key, categoryMonths.get(row.month)?.[key] ?? 0])),
  }));
  const concepts = new Map<string, { amount: number; count: number }>();
  for (const item of conceptRows) {
    const normalized = normalizeFinanceConcept(item.concept);
    if (!normalized) continue;
    const current = concepts.get(normalized) ?? { amount: 0, count: 0 };
    current.amount += item.amount;
    current.count += item.count;
    concepts.set(normalized, current);
  }

  return financeAggregatesResponseSchema.parse({
    period: query.period,
    source: query.source,
    currency,
    range: { from: periodStart?.toISOString().slice(0, 10) ?? null, to: periodEnd.toISOString().slice(0, 10) },
    totals: {
      income,
      salary,
      expenses: totalExpenses,
      savings,
      net: income - totalExpenses - savings,
    },
    flow,
    categories,
    categoryDetails,
    monthly: monthlySeries.map((row) => ({ ...row, current: row.month === currentMonthKey })),
    monthlyTrend,
    monthlyCategories: monthlyCategorySeries,
    daily: dailyRows,
    topConcepts: [...concepts].map(([concept, value]) => ({ concept, ...value }))
      .sort((a, b) => b.amount - a.amount).slice(0, 10),
    distribution,
    balanceEvolution: balanceRows.reverse().map((row) => ({
      date: row.date,
      balance: row.balance,
      concept: row.concept,
      amount: row.amount,
    })),
  });
}

export async function getFinanceSummary(userId: string, now = new Date()) {
  const latest = await prisma.financeTransaction.findFirst({
    where: { userId },
    orderBy: [{ operationDate: "desc" }, { createdAt: "desc" }],
    select: { currency: true },
  });
  const currency = latest?.currency ?? null;
  const currentMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const previousMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const firstMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  const currentPeriodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const previousMonthDays = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).getUTCDate();
  const comparablePreviousEnd = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth() - 1,
    Math.min(now.getUTCDate(), previousMonthDays) + 1,
  ));

  if (!currency) {
    return {
      currency: null,
      monthly: [],
      balanceEvolution: [],
      topExpenses: [],
      currentMonth: {
        income: 0,
        expenses: 0,
        net: 0,
        previousNet: 0,
        previousComparableNet: 0,
        previousComparableExpenses: 0,
        comparisonDays: 0,
        changePercent: null,
      },
      dailyAverageExpense: 0,
    };
  }

  const monthlyRows = await prisma.$queryRaw<MonthlyAggregate[]>(Prisma.sql`
    SELECT TO_CHAR(DATE_TRUNC('month', "operationDate"), 'YYYY-MM') AS month,
      COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0)::float8 AS income,
      COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0)::float8 AS expenses
    FROM finance_transactions
    WHERE "userId" = ${userId} AND currency = ${currency}
      AND "operationDate" >= ${firstMonth} AND "operationDate" < ${nextMonth}
    GROUP BY DATE_TRUNC('month', "operationDate")
    ORDER BY DATE_TRUNC('month', "operationDate") ASC
  `);
  const [comparison] = await prisma.$queryRaw<Array<{
    currentIncome: number;
    currentExpenses: number;
    previousIncome: number;
    previousExpenses: number;
  }>>(Prisma.sql`
    SELECT
      COALESCE(SUM(CASE WHEN "operationDate" >= ${currentMonth} AND "operationDate" < ${currentPeriodEnd} AND amount > 0 THEN amount ELSE 0 END), 0)::float8 AS "currentIncome",
      COALESCE(SUM(CASE WHEN "operationDate" >= ${currentMonth} AND "operationDate" < ${currentPeriodEnd} AND amount < 0 THEN -amount ELSE 0 END), 0)::float8 AS "currentExpenses",
      COALESCE(SUM(CASE WHEN "operationDate" >= ${previousMonth} AND "operationDate" < ${comparablePreviousEnd} AND amount > 0 THEN amount ELSE 0 END), 0)::float8 AS "previousIncome",
      COALESCE(SUM(CASE WHEN "operationDate" >= ${previousMonth} AND "operationDate" < ${comparablePreviousEnd} AND amount < 0 THEN -amount ELSE 0 END), 0)::float8 AS "previousExpenses"
    FROM finance_transactions
    WHERE "userId" = ${userId} AND currency = ${currency}
      AND (
        ("operationDate" >= ${currentMonth} AND "operationDate" < ${currentPeriodEnd})
        OR ("operationDate" >= ${previousMonth} AND "operationDate" < ${comparablePreviousEnd})
      )
  `);
  const monthlyMap = new Map(monthlyRows.map((row) => [row.month, row]));
  const monthly = Array.from({ length: 12 }, (_, index) => {
    const monthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + index, 1));
    const key = monthDate.toISOString().slice(0, 7);
    const row = monthlyMap.get(key);
    return { month: key, income: row?.income ?? 0, expenses: row?.expenses ?? 0 };
  });
  const previousMonthKey = previousMonth.toISOString().slice(0, 7);
  const previous = monthlyMap.get(previousMonthKey) ?? { month: previousMonthKey, income: 0, expenses: 0 };
  const currentIncome = comparison?.currentIncome ?? 0;
  const currentExpenses = comparison?.currentExpenses ?? 0;
  const previousComparableIncome = comparison?.previousIncome ?? 0;
  const previousComparableExpenses = comparison?.previousExpenses ?? 0;
  const previousNet = previous.income - previous.expenses;
  const previousComparableNet = previousComparableIncome - previousComparableExpenses;

  const [balances, topExpenses] = await Promise.all([
    prisma.financeTransaction.findMany({
      where: { userId, currency, balanceCurrency: currency, balanceAfter: { not: null } },
      select: { operationDate: true, balanceAfter: true },
      orderBy: [{ operationDate: "desc" }, { createdAt: "desc" }],
      take: 365,
    }),
    prisma.$queryRaw<ConceptAggregate[]>(Prisma.sql`
      SELECT concept, SUM(-amount)::float8 AS amount, COUNT(*)::int AS count
      FROM finance_transactions
      WHERE "userId" = ${userId} AND currency = ${currency} AND amount < 0
      GROUP BY concept
      ORDER BY SUM(-amount) DESC
      LIMIT 10
    `),
  ]);
  const balanceEvolution = balances.reverse().map((transaction) => ({
    date: transaction.operationDate.toISOString().slice(0, 10),
    balance: Number(transaction.balanceAfter),
  }));
  const elapsedDays = now.getUTCDate();

  return {
    currency,
    monthly,
    balanceEvolution,
    topExpenses,
    currentMonth: {
      income: currentIncome,
      expenses: currentExpenses,
      net: currentIncome - currentExpenses,
      previousNet,
      previousComparableNet,
      previousComparableExpenses,
      comparisonDays: Math.min(now.getUTCDate(), previousMonthDays),
      changePercent: calculateExpenseChange(currentExpenses, previousComparableExpenses),
    },
    dailyAverageExpense: currentExpenses / Math.max(elapsedDays, 1),
  };
}

type InsightTransaction = {
  operationDate: Date;
  concept: string;
  amount: Prisma.Decimal;
  category: string | null;
};

export async function getFinanceInsights(userId: string, now = new Date()) {
  const latest = await prisma.financeTransaction.findFirst({
    where: { userId },
    orderBy: [{ operationDate: "desc" }, { createdAt: "desc" }],
    select: { currency: true },
  });
  const currency = latest?.currency ?? null;
  if (!currency) return { currency: null, categories: [], recurring: [], anomalies: [], forecast: null, possibleDuplicates: [] };

  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const windowStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  const transactions = await prisma.financeTransaction.findMany({
    where: { userId, currency, operationDate: { gte: windowStart, lt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) } },
    orderBy: { operationDate: "asc" },
    take: 6_001,
    select: { operationDate: true, concept: true, amount: true, category: true },
  }) as InsightTransaction[];
  if (transactions.length > 6_000) {
    return { currency, available: false, note: "Hay más de 6.000 movimientos en el periodo; no se muestran agregados parciales.", categories: [], recurring: [], anomalies: [], forecast: null, possibleDuplicates: [] };
  }

  const amountOf = (item: InsightTransaction) => item.amount.toNumber();
  const roundCurrency = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;
  const expenses = transactions.filter((item) => amountOf(item) < 0);
  const categoryTotals = new Map<string, number>();
  for (const item of expenses) {
    const key = item.category ?? "Sin categorizar";
    categoryTotals.set(key, (categoryTotals.get(key) ?? 0) + Math.abs(amountOf(item)));
  }
  const categories = [...categoryTotals].map(([category, amount]) => ({ category, amount: roundCurrency(amount) }))
    .sort((a, b) => b.amount - a.amount).slice(0, 8);

  const recurringGroups = new Map<string, InsightTransaction[]>();
  for (const item of expenses) {
    const key = normalizeFinanceConcept(item.concept);
    if (!key) continue;
    recurringGroups.set(key, [...(recurringGroups.get(key) ?? []), item]);
  }
  const recurring = [...recurringGroups.entries()].flatMap(([concept, items]) => {
    if (items.length < 3) return [];
    const gaps = items.slice(1).map((item, index) =>
      (item.operationDate.getTime() - items[index]!.operationDate.getTime()) / 86_400_000,
    );
    const averageGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
    const stable = gaps.every((gap) => gap >= 24 && gap <= 38);
    return stable ? [{
      concept,
      averageAmount: roundCurrency(items.reduce((sum, item) => sum + Math.abs(amountOf(item)), 0) / items.length),
      occurrences: items.length,
      cadenceDays: Math.round(averageGap),
      confidence: 0.75,
    }] : [];
  }).sort((a, b) => b.averageAmount - a.averageAmount).slice(0, 5);

  const currentCategoryTotals = new Map<string, number>();
  const previousCategoryTotals = new Map<string, number>();
  const previousStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1));
  for (const item of expenses) {
    const category = item.category ?? "Sin categorizar";
    if (item.operationDate >= monthStart) {
      currentCategoryTotals.set(category, (currentCategoryTotals.get(category) ?? 0) + Math.abs(amountOf(item)));
    } else if (item.operationDate >= previousStart) {
      previousCategoryTotals.set(category, (previousCategoryTotals.get(category) ?? 0) + Math.abs(amountOf(item)));
    }
  }
  const anomalies = [...currentCategoryTotals].flatMap(([category, current]) => {
    const baseline = (previousCategoryTotals.get(category) ?? 0) / 3;
    const increase = current - baseline;
    return baseline >= 25 && increase >= 25 && current >= baseline * 1.3
      ? [{
        category,
        current: roundCurrency(current),
        monthlyBaseline: roundCurrency(baseline),
        increase: roundCurrency(increase),
        increasePercent: Math.round((increase / baseline) * 1_000) / 10,
      }]
      : [];
  }).sort((a, b) => b.increase - a.increase).slice(0, 5);

  const currentMonthExpenses = expenses
    .filter((item) => item.operationDate >= monthStart)
    .reduce((sum, item) => sum + Math.abs(amountOf(item)), 0);
  const elapsedDays = Math.max(now.getUTCDate(), 1);
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const forecast = elapsedDays >= 5
    ? { amount: roundCurrency(currentMonthExpenses / elapsedDays * daysInMonth), actualToDate: roundCurrency(currentMonthExpenses), elapsedDays, daysInMonth, confidence: "low" as const }
    : null;

  const duplicateGroups = new Map<string, number>();
  for (const item of transactions) {
    const amount = Math.abs(amountOf(item));
    if (amount === 0) continue;
    const key = `${item.operationDate.toISOString().slice(0, 10)}|${amount.toFixed(2)}|${normalizeFinanceConcept(item.concept)}`;
    duplicateGroups.set(key, (duplicateGroups.get(key) ?? 0) + 1);
  }
  const possibleDuplicates = [...duplicateGroups.entries()]
    .filter(([, count]) => count > 1)
    .slice(0, 10)
    .map(([key, count]) => {
      const [date, amount] = key.split("|");
      return { date, amount: Number(amount), count, needsReview: true as const };
    });
  return { currency, available: true, categories, recurring, anomalies, forecast, possibleDuplicates };
}
