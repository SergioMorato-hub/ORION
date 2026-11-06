import { apiRequest } from './authApi';

export interface FinanceImportResult {
  batchId: string;
  totalRows: number;
  imported: number;
  categorized: number;
  duplicates: number;
  errors: Array<{ row: number; reason: string }>;
  dateRange: { from: string; to: string } | null;
  status: 'success' | 'partial';
}

export interface FinanceTransaction {
  id: string;
  operationDate: string;
  valueDate: string;
  concept: string;
  amount: string;
  currency: string;
  balanceAfter: string | null;
  balanceCurrency: string | null;
  bankMovementId: string | null;
  officeCode: string | null;
  category: string | null;
  createdAt: string;
  categorySuggestion: string | null;
  categoryConfidence: number;
  categorySource: 'learned' | 'pattern' | 'user' | 'unknown';
}

export interface FinanceTransactionsResponse {
  items: FinanceTransaction[];
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
}

export interface FinanceInsights {
  currency: string | null;
  available?: boolean;
  note?: string;
  categories: Array<{ category: string; amount: number }>;
  recurring: Array<{ concept: string; averageAmount: number; occurrences: number; cadenceDays: number; confidence: number }>;
  anomalies: Array<{ category: string; current: number; monthlyBaseline: number; increase: number; increasePercent: number }>;
  forecast: { amount: number; actualToDate: number; elapsedDays: number; daysInMonth: number; confidence: 'low' } | null;
  possibleDuplicates: Array<{ date: string; amount: number; count: number; needsReview: true }>;
}

export interface FinanceBudget {
  id: string;
  category: string;
  currency: string;
  monthlyLimit: number;
  spent: number;
  remaining: number;
  percentUsed: number;
  estimate: number | null;
  daysElapsed: number;
  daysInMonth: number;
}

export interface FinanceSummary {
  currency: string | null;
  monthly: Array<{ month: string; income: number; expenses: number }>;
  balanceEvolution: Array<{ date: string; balance: number }>;
  topExpenses: Array<{ concept: string; amount: number; count: number }>;
  currentMonth: {
    income: number;
    expenses: number;
    net: number;
    previousNet: number;
    previousComparableNet: number;
    previousComparableExpenses: number;
    comparisonDays: number;
    changePercent: number | null;
  };
  dailyAverageExpense: number;
}

export type FinancePeriod = 'month' | '3m' | '12m' | 'all' | 'custom';
export type FinanceIncomeSource = 'salary' | 'income';

export interface FinanceAggregates {
  period: FinancePeriod;
  source: FinanceIncomeSource;
  currency: string | null;
  range: { from: string | null; to: string };
  totals: { income: number; salary: number; expenses: number; savings: number; net: number };
  flow: {
    income: number;
    destinations: number;
    deficit: number;
    unspent: number;
    savings: number;
    categories: Array<{ category: string; amount: number }>;
    salaryFlows: Array<{ category: string; amount: number }>;
    deficitFlows: Array<{ category: string; amount: number }>;
  };
  categories: Array<{ category: string; amount: number }>;
  categoryDetails: Array<{ category: string; amount: number }>;
  monthly: Array<{ month: string; income: number; salary: number; expenses: number; savings: number; net: number; current: boolean }>;
  monthlyTrend: Array<{ month: string; income: number; salary: number; expenses: number; savings: number; net: number }>;
  monthlyCategories: Array<Record<string, number | string>>;
  daily: Array<{ date: string; amount: number }>;
  topConcepts: Array<{ concept: string; amount: number; count: number }>;
  distribution: { needs: number; wants: number; savingsDebt: number };
  balanceEvolution: Array<{ date: string; balance: number; concept: string; amount: number }>;
}

export interface FinanceTransactionFilters {
  page: number;
  pageSize: number;
  from?: string;
  to?: string;
  q?: string;
  minAmount?: string;
  maxAmount?: string;
  category?: string;
}

function queryString(filters: FinanceTransactionFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  return params.toString();
}

export const financeApi = {
  import: (file: File) => {
    const body = new FormData();
    body.append('file', file);
    return apiRequest<FinanceImportResult>('/api/finance/import', { method: 'POST', body });
  },
  transactions: (filters: FinanceTransactionFilters) =>
    apiRequest<FinanceTransactionsResponse>(`/api/finance/transactions?${queryString(filters)}`),
  summary: () => apiRequest<FinanceSummary>('/api/finance/summary'),
  aggregates: (period: FinancePeriod, source: FinanceIncomeSource, range?: { from: string; to: string }) => {
    const params = new URLSearchParams({ period, source });
    if (range) {
      params.set('from', range.from);
      params.set('to', range.to);
    }
    return apiRequest<FinanceAggregates>(`/api/finance/aggregates?${params.toString()}`);
  },
  insights: () => apiRequest<FinanceInsights>('/api/finance/insights'),
  budgets: () => apiRequest<FinanceBudget[]>('/api/finance/budgets'),
  setBudget: (input: { category: string; currency: string; monthlyLimit: number }) =>
    apiRequest<FinanceBudget>('/api/finance/budgets', { method: 'PUT', body: JSON.stringify(input) }),
  setCategory: (id: string, category: string) =>
    apiRequest<{ id: string; category: string; learned: boolean }>(`/api/finance/transactions/${id}/category`, {
      method: 'PATCH',
      body: JSON.stringify({ category }),
    }),
};
