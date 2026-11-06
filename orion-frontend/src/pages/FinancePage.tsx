import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  FileSpreadsheet,
  LoaderCircle,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { ApiError } from '../services/authApi';
import {
  financeApi,
  type FinanceAggregates,
  type FinanceBudget,
  type FinanceImportResult,
  type FinanceInsights,
  type FinanceIncomeSource,
  type FinancePeriod,
  type FinanceSummary,
  type FinanceTransactionsResponse,
} from '../services/financeApi';
import { FinanceVisualizations } from '../components/finance/FinanceVisualizations';

type ImportState = 'idle' | 'parsing' | 'importing' | 'complete' | 'error';

const emptyTransactions: FinanceTransactionsResponse = {
  items: [],
  pagination: { page: 1, pageSize: 25, total: 0, pageCount: 0 },
};

const financeCategories = [
  'Alimentación', 'Transporte', 'Vivienda', 'Servicios', 'Salud',
  'Ocio', 'Compras', 'Ingresos', 'Transferencias', 'Otros',
];

function formatCurrency(value: number, currency: string | null) {
  if (!currency) return '—';
  try {
    return new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(value));
}

function currentMonthRange() {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth() + 1;
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { from, to };
}

function Panel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`surface min-w-0 p-4 sm:p-5 ${className}`}>{children}</section>;
}

function Kpi({
  label,
  value,
  tone,
  icon: Icon,
  trend,
}: {
  label: string;
  value: string;
  tone?: 'income' | 'expense';
  icon: typeof ArrowUpRight;
  trend?: number[];
}) {
  const toneClass = tone === 'income' ? 'text-[var(--ok)]' : tone === 'expense' ? 'text-[var(--err)]' : 'text-[var(--text)]';
  const trendPoints = trend && trend.length > 1
    ? trend.map((value, index) => {
      const minimum = Math.min(...trend);
      const maximum = Math.max(...trend);
      const x = (index / (trend.length - 1)) * 100;
      const y = maximum === minimum ? 10 : 18 - ((value - minimum) / (maximum - minimum)) * 16;
      return `${x},${y}`;
    }).join(' ')
    : null;
  return (
    <div className="surface min-w-0 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs uppercase tracking-[0.12em] text-[var(--text-dim)]">{label}</p>
        <Icon size={16} className={toneClass} aria-hidden="true" />
      </div>
      <p className={`mt-3 truncate font-mono text-xl font-medium tabular-nums sm:text-2xl ${toneClass}`}>{value}</p>
      {trendPoints && <svg viewBox="0 0 100 20" preserveAspectRatio="none" role="img" aria-label={`${label}: tendencia de los últimos doce meses`} className="mt-2 h-5 w-full">
        <polyline fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" points={trendPoints} className={toneClass} />
      </svg>}
    </div>
  );
}

export function FinancePage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [aggregates, setAggregates] = useState<FinanceAggregates | null>(null);
  const [insights, setInsights] = useState<FinanceInsights | null>(null);
  const [budgets, setBudgets] = useState<FinanceBudget[]>([]);
  const [transactions, setTransactions] = useState(emptyTransactions);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [importState, setImportState] = useState<ImportState>('idle');
  const [importResult, setImportResult] = useState<FinanceImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [period, setPeriod] = useState<FinancePeriod>('month');
  const [chartRange, setChartRange] = useState(currentMonthRange);
  const [incomeSource, setIncomeSource] = useState<FinanceIncomeSource>('salary');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [budgetCategory, setBudgetCategory] = useState(financeCategories[0]!);
  const [budgetLimit, setBudgetLimit] = useState('');
  const [budgetError, setBudgetError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoadError(null);
    setLoading(true);
    try {
      const filters = {
        page,
        pageSize: 25,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(search.trim() ? { q: search.trim() } : {}),
        ...(minAmount ? { minAmount } : {}),
        ...(maxAmount ? { maxAmount } : {}),
        ...(selectedCategory ? { category: selectedCategory } : {}),
      };
      const [nextSummary, nextTransactions, nextInsights, nextBudgets, nextAggregates] = await Promise.all([
        financeApi.summary(),
        financeApi.transactions(filters),
        financeApi.insights(),
        financeApi.budgets(),
        financeApi.aggregates(period, incomeSource, period === 'custom' ? chartRange : undefined),
      ]);
      setSummary(nextSummary);
      setTransactions(nextTransactions);
      setInsights(nextInsights);
      setBudgets(nextBudgets);
      setAggregates(nextAggregates);
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'No se han podido cargar los datos financieros.');
    } finally {
      setLoading(false);
    }
  }, [chartRange, from, incomeSource, maxAmount, minAmount, page, period, search, selectedCategory, to]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setImportResult(null);
    setImportError(null);
    setImportState('parsing');
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setImportError('Selecciona un archivo .xls o .xlsx.');
      setImportState('error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setImportError('El archivo supera el límite de 10 MB.');
      setImportState('error');
      return;
    }
    setImportState('importing');
    try {
      const result = await financeApi.import(file);
      setImportResult(result);
      setImportState('complete');
      setPage(1);
      await loadData();
    } catch (error) {
      setImportError(error instanceof ApiError ? error.message : 'No se ha podido importar el extracto.');
      setImportState('error');
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void handleFile(event.dataTransfer.files[0]);
  };

  const updateCategory = async (id: string, category: string) => {
    try {
      await financeApi.setCategory(id, category);
      await loadData();
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'No se pudo guardar la categoría.');
    }
  };

  const saveBudget = async () => {
    const amount = Number(budgetLimit);
    if (!currency || !Number.isFinite(amount) || amount <= 0) {
      setBudgetError('Indica una divisa disponible y un límite mensual mayor que cero.');
      return;
    }
    setBudgetError(null);
    try {
      await financeApi.setBudget({ category: budgetCategory, currency, monthlyLimit: amount });
      setBudgetLimit('');
      await loadData();
    } catch (error) {
      setBudgetError(error instanceof ApiError ? error.message : 'No se pudo guardar el presupuesto.');
    }
  };

  const currency = summary?.currency ?? null;
  const monthlyTrend = aggregates?.monthlyTrend ?? [];
  const periodTitle: Record<FinancePeriod, string> = { month: 'este mes', '3m': '3 meses', '12m': '12 meses', all: 'todo el periodo', custom: 'periodo personalizado' };
  const noData = !loading && !loadError && transactions.pagination.total === 0 && !search && !from && !to && !minAmount && !maxAmount && !selectedCategory;
  const busy = importState === 'parsing' || importState === 'importing';

  return (
    <div className="space-y-6 pb-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-[var(--accent)]">Centro financiero</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Finanzas</h1>
          <p className="mt-1 text-sm text-[var(--text-dim)]">Movimientos, saldo y evolución de tus cuentas.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs text-[var(--text-dim)] transition hover:text-[var(--text)]"
        >
          <RefreshCw size={14} /> Actualizar
        </button>
      </header>

      <Panel>
        <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="font-medium">Importar extracto</h2>
            <p className="mt-1 text-sm text-[var(--text-dim)]">Arrastra un Excel .xls o .xlsx o selecciónalo desde tu dispositivo. Máximo 10 MB.</p>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(event) => {
              void handleFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent-dim)] px-4 py-2.5 text-sm font-medium text-[var(--accent)] transition hover:bg-[var(--accent-glow)] disabled:opacity-50"
          >
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Upload size={16} />}
            Elegir archivo
          </button>
        </div>
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`mt-4 flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center transition ${
            dragging ? 'border-[var(--accent)] bg-[var(--accent-dim)]' : 'border-[var(--border-strong)] bg-[var(--surface-subtle)]'
          }`}
        >
          <FileSpreadsheet size={18} className="text-[var(--accent)]" />
          <p className="text-xs text-[var(--text-dim)]">
            {importState === 'parsing' ? 'Validando archivo…'
              : importState === 'importing' ? 'Subiendo y procesando el extracto…'
                : importState === 'complete' ? 'Importación completada'
                  : 'Suelta aquí tu extracto bancario'}
          </p>
        </div>
        {importState === 'complete' && importResult && (
          <div role="status" className="surface-elevated mt-4 space-y-3 p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-[var(--ok)]">
              <Activity size={16} /> Informe de importación
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <ReportValue label="Filas revisadas" value={String(importResult.totalRows)} />
              <ReportValue label="Importadas" value={String(importResult.imported)} />
              <ReportValue label="Categorizadas automáticamente" value={String(importResult.categorized)} />
              <ReportValue label="Duplicadas omitidas" value={String(importResult.duplicates)} />
              <ReportValue label="Con errores" value={String(importResult.errors.length)} />
            </div>
            {importResult.dateRange && (
              <p className="font-mono text-[11px] text-[var(--text-dim)]">
                Rango: {importResult.dateRange.from} — {importResult.dateRange.to}
              </p>
            )}
            {importResult.errors.length > 0 && (
              <ul className="max-h-32 space-y-1 overflow-auto border-t border-[var(--border)] pt-2 text-xs text-[var(--err)]">
                {importResult.errors.map((error) => <li key={`${error.row}-${error.reason}`}>Fila {error.row}: {error.reason}</li>)}
              </ul>
            )}
          </div>
        )}
        {importState === 'error' && importError && (
          <div role="alert" className="mt-3 rounded-lg border border-[var(--err)]/30 bg-[var(--err-dim)] px-4 py-3 text-sm text-[var(--err)]">
            {importError}
          </div>
        )}
      </Panel>

      {loadError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-[var(--err)]/30 bg-[var(--err-dim)] px-4 py-3 text-sm text-[var(--err)]">
          {loadError}
          <button type="button" onClick={() => void loadData()} className="shrink-0 underline">Reintentar</button>
        </div>
      )}

      <section aria-label="Indicadores financieros" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`Ingresos · ${periodTitle[period]}`} value={formatCurrency(aggregates?.totals.income ?? 0, currency)} tone="income" icon={ArrowDownLeft} trend={monthlyTrend.map((month) => month.income)} />
        <Kpi label={`Gastos · ${periodTitle[period]}`} value={formatCurrency(aggregates?.totals.expenses ?? 0, currency)} tone="expense" icon={ArrowUpRight} trend={monthlyTrend.map((month) => month.expenses)} />
        <Kpi label={`Balance neto · ${periodTitle[period]}`} value={formatCurrency(aggregates?.totals.net ?? 0, currency)} icon={Activity} trend={monthlyTrend.map((month) => month.net)} />
        <div className="surface min-w-0 p-4 sm:p-5">
          <p className="text-xs uppercase tracking-[0.12em] text-[var(--text-dim)]">Gasto vs. mismos días del mes anterior</p>
          <p className="mt-3 font-mono text-xl font-medium tabular-nums sm:text-2xl">
            {summary?.currentMonth.changePercent === null || !summary
              ? '—'
              : `${summary.currentMonth.changePercent >= 0 ? '+' : ''}${summary.currentMonth.changePercent.toFixed(1)}%`}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-dim)]">
            {summary?.currentMonth.comparisonDays
              ? `Hasta el día ${summary.currentMonth.comparisonDays} · `
              : 'Sin referencia del mes anterior · '}
            Media diaria: {formatCurrency(summary?.dailyAverageExpense ?? 0, currency)}
          </p>
        </div>
      </section>

      <FinanceVisualizations
        data={aggregates}
        period={period}
        source={incomeSource}
        loading={loading}
        error={loadError}
        onPeriodChange={setPeriod}
        onCustomRangeChange={(range) => setChartRange(range)}
        onSourceChange={setIncomeSource}
        onRetry={() => void loadData()}
        onCategoryClick={(category) => {
          if (category.startsWith('date:')) {
            const date = category.slice(5);
            setFrom(date);
            setTo(date);
            setSelectedCategory('');
          } else {
            setSelectedCategory(category);
          }
          setPage(1);
        }}
      />

      {insights && currency && (
        <Panel>
          <div className="mb-4">
            <h2 className="font-medium">Señales en tus movimientos</h2>
            <p className="text-xs text-[var(--text-dim)]">Cálculos sobre movimientos importados en {currency}; las previsiones son estimaciones, no saldos bancarios.</p>
          </div>
          {insights.available === false ? <p className="text-sm text-[var(--text-dim)]">{insights.note ?? 'No hay datos suficientes para calcular señales fiables.'}</p> : <div className="grid gap-5 lg:grid-cols-3">
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--text-dim)]">Gasto por categoría · 12 meses</h3>
              {insights.categories.length ? <ul className="mt-2 space-y-2">
                {insights.categories.slice(0, 5).map((item) => <li key={item.category} className="flex justify-between gap-3 text-sm">
                  <span className="truncate text-[var(--text-dim)]">{item.category}</span><span className="shrink-0 font-mono tabular-nums">{formatCurrency(item.amount, currency)}</span>
                </li>)}
              </ul> : <p className="mt-2 text-xs text-[var(--text-faint)]">Aún no hay gastos categorizados.</p>}
            </div>
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--text-dim)]">Cambios observados</h3>
              {insights.anomalies.length ? <ul className="mt-2 space-y-2">
                {insights.anomalies.map((item) => <li key={item.category} className="text-sm">
                  <span>{item.category}: </span><span className="font-mono text-[var(--err)]">+{formatCurrency(item.increase, currency)}</span>
                  <span className="text-xs text-[var(--text-dim)]"> frente al promedio mensual de 3 meses completos</span>
                </li>)}
              </ul> : <p className="mt-2 text-xs text-[var(--text-faint)]">Sin aumentos relevantes detectados con los datos disponibles.</p>}
            </div>
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--text-dim)]">Recurrencias y previsión</h3>
              {insights.recurring.length ? <ul className="mt-2 space-y-1.5">
                {insights.recurring.slice(0, 3).map((item) => <li key={item.concept} className="text-sm">
                  <span className="block truncate">{item.concept}</span>
                  <span className="font-mono text-xs text-[var(--text-dim)]">{formatCurrency(item.averageAmount, currency)} · cada ~{item.cadenceDays} días · indicio</span>
                </li>)}
              </ul> : <p className="mt-2 text-xs text-[var(--text-faint)]">Se necesitan al menos 3 cargos similares para detectar una posible recurrencia.</p>}
              {insights.forecast && <p className="mt-3 border-t border-[var(--border)] pt-2 text-xs text-[var(--text-dim)]">
                Estimación lineal de cierre: <span className="font-mono">{formatCurrency(insights.forecast.amount, currency)}</span> · confianza baja, basada en {insights.forecast.elapsedDays} días observados.
              </p>}
            </div>
          </div>}
          {insights.possibleDuplicates.length > 0 && <p className="mt-4 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-dim)]">
            {insights.possibleDuplicates.length} grupo(s) con misma fecha, importe y concepto normalizado podrían merecer revisión; no se han eliminado movimientos.
          </p>}
        </Panel>
      )}

      <Panel>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-medium">Presupuestos mensuales</h2>
            <p className="text-xs text-[var(--text-dim)]">Límites definidos por ti; el gasto usa movimientos categorizados del mes actual.</p>
          </div>
          <span className="font-mono text-[11px] text-[var(--text-faint)]">{currency ?? 'Importa movimientos para elegir divisa'}</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <label className="text-[11px] text-[var(--text-dim)]">Categoría
            <select value={budgetCategory} onChange={(event) => setBudgetCategory(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-xs text-[var(--text)]">
              {[...financeCategories, 'Sin categorizar'].map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-[var(--text-dim)]">Límite mensual
            <input type="number" min="0.01" step="0.01" value={budgetLimit} onChange={(event) => setBudgetLimit(event.target.value)} placeholder="0,00" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-xs text-[var(--text)]" />
          </label>
          <button type="button" disabled={!currency || !budgetLimit} onClick={() => void saveBudget()} className="self-end rounded-lg bg-[var(--accent-dim)] px-4 py-2 text-xs font-medium text-[var(--accent)] disabled:opacity-40">
            Guardar límite
          </button>
        </div>
        {budgetError && <p role="alert" className="mt-2 text-xs text-[var(--err)]">{budgetError}</p>}
        {budgets.length ? <ul className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {budgets.map((budget) => {
            const exceeded = budget.percentUsed > 100;
            return <li key={budget.id} className="surface-elevated p-3">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate font-medium">{budget.category}</span>
                <span className={`font-mono tabular-nums ${exceeded ? 'text-[var(--err)]' : 'text-[var(--text)]'}`}>
                  {formatCurrency(budget.spent, budget.currency)} / {formatCurrency(budget.monthlyLimit, budget.currency)}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[rgb(var(--text-rgb)/0.1)]">
                <div className={`h-full rounded-full ${exceeded ? 'bg-[var(--err)]' : 'bg-[var(--accent)]'}`} style={{ width: `${Math.min(budget.percentUsed, 100)}%` }} />
              </div>
              <p className="mt-2 text-[11px] text-[var(--text-dim)]">
                {budget.remaining >= 0 ? `Restan ${formatCurrency(budget.remaining, budget.currency)}` : `Exceso ${formatCurrency(Math.abs(budget.remaining), budget.currency)}`}
                {budget.estimate !== null && ` · estimación de cierre ${formatCurrency(budget.estimate, budget.currency)} (confianza baja)`}
              </p>
            </li>;
          })}
        </ul> : <p className="mt-4 text-xs text-[var(--text-faint)]">Aún no has definido límites por categoría.</p>}
      </Panel>

      {noData && <Panel className="py-8 text-center">
        <FileSpreadsheet size={24} className="mx-auto text-[var(--accent)]" />
        <h2 className="mt-3 font-medium">Tu panel financiero está listo</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-[var(--text-dim)]">Importa un extracto .xls o .xlsx para descubrir el destino de tus ingresos y la evolución de tus movimientos.</p>
      </Panel>}

      <Panel>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-medium">Movimientos</h2>
            <p className="text-xs text-[var(--text-dim)]">{transactions.pagination.total} registros</p>
          </div>
          <span className="font-mono text-[11px] text-[var(--text-faint)]">PÁGINA {page}</span>
        </div>
        {selectedCategory && <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--accent-dim)] px-3 py-2 text-xs">
          <span>Filtrando por: <strong>{selectedCategory}</strong></span>
          <button type="button" onClick={() => { setSelectedCategory(''); setPage(1); }} className="text-[var(--accent)] underline">Quitar filtro</button>
        </div>}
        <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
          <label className="text-[11px] text-[var(--text-dim)]">Desde<input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-xs text-[var(--text)]" /></label>
          <label className="text-[11px] text-[var(--text-dim)]">Hasta<input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-xs text-[var(--text)]" /></label>
          <label className="text-[11px] text-[var(--text-dim)]">Concepto<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Buscar…" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-xs text-[var(--text)]" /></label>
          <label className="text-[11px] text-[var(--text-dim)]">Importe mínimo<input type="number" step="0.01" value={minAmount} onChange={(event) => { setMinAmount(event.target.value); setPage(1); }} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-xs text-[var(--text)]" /></label>
          <label className="text-[11px] text-[var(--text-dim)]">Importe máximo<input type="number" step="0.01" value={maxAmount} onChange={(event) => { setMaxAmount(event.target.value); setPage(1); }} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-xs text-[var(--text)]" /></label>
        </div>
        {loading ? <p role="status" className="py-8 text-center text-sm text-[var(--text-dim)]">Cargando movimientos…</p> :
          transactions.items.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                  <thead><tr className="border-b border-[var(--border-strong)] text-[10px] uppercase tracking-[0.12em] text-[var(--text-faint)]">
                    <th className="pb-2 font-medium">Fecha</th><th className="pb-2 font-medium">Concepto</th><th className="pb-2 font-medium">Categoría</th><th className="pb-2 font-medium">Oficina</th><th className="pb-2 text-right font-medium">Saldo</th><th className="pb-2 text-right font-medium">Importe</th>
                  </tr></thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {transactions.items.map((item) => {
                      const amount = Number(item.amount);
                      return (
                        <tr key={item.id} className="hover:bg-[var(--surface-hover)]">
                          <td className="whitespace-nowrap py-3 pr-3 font-mono text-xs tabular-nums text-[var(--text-dim)]">{formatDate(item.operationDate)}</td>
                          <td className="max-w-0 truncate py-3 pr-3 text-[var(--text)]" title={item.concept}>{item.concept}</td>
                          <td className="py-2 pr-3">
                            <select
                              aria-label={`Categoría de ${item.concept}`}
                              value={item.category ?? ''}
                              onChange={(event) => void updateCategory(item.id, event.target.value)}
                              className="max-w-36 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)]"
                            >
                              <option value="" disabled>
                                {item.category
                                  ? item.category
                                  : item.categorySuggestion
                                    ? `Sugerencia: ${item.categorySuggestion} (${Math.round(item.categoryConfidence * 100)}%)`
                                    : 'Sin categorizar'}
                              </option>
                              {item.category && !financeCategories.includes(item.category) && <option value={item.category}>{item.category}</option>}
                              {financeCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                            </select>
                          </td>
                          <td className="py-3 pr-3 font-mono text-xs text-[var(--text-faint)]">{item.officeCode ?? '—'}</td>
                          <td className="whitespace-nowrap py-3 pr-3 text-right font-mono text-xs tabular-nums text-[var(--text-dim)]">{item.balanceAfter === null ? '—' : formatCurrency(Number(item.balanceAfter), item.balanceCurrency)}</td>
                          <td className={`whitespace-nowrap py-3 text-right font-mono text-xs tabular-nums ${amount < 0 ? 'text-[var(--err)]' : amount > 0 ? 'text-[var(--ok)]' : 'text-[var(--text)]'}`}>{formatCurrency(amount, item.currency)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs text-[var(--text-dim)]">
                <span>{transactions.pagination.total} movimientos</span>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 disabled:opacity-40">Anterior</button>
                  <button type="button" disabled={page >= transactions.pagination.pageCount} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 disabled:opacity-40">Siguiente</button>
                </div>
              </div>
            </>
          ) : <p className="py-8 text-center text-sm text-[var(--text-dim)]">No hay movimientos que coincidan con los filtros.</p>}
      </Panel>
    </div>
  );
}

function ReportValue({ label, value }: { label: string; value: string }) {
  return <div><p className="text-[var(--text-faint)]">{label}</p><p className="mt-1 font-mono text-sm tabular-nums text-[var(--text)]">{value}</p></div>;
}
