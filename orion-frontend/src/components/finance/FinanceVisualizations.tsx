import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  Area,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  FinanceAggregates,
  FinanceIncomeSource,
  FinancePeriod,
} from '../../services/financeApi';

const categoryColors: Record<string, string> = {
  Vivienda: 'var(--chart-1)',
  Alimentación: 'var(--chart-2)',
  Transporte: 'var(--chart-3)',
  Ocio: 'var(--chart-4)',
  Salud: 'var(--chart-5)',
  Educación: 'var(--chart-6)',
  Servicios: 'var(--chart-1)',
  'Sin categorizar': 'var(--chart-neutral)',
  Otras: 'var(--chart-neutral)',
};
const fallbackCategoryColors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];

function categoryColor(category: string) {
  if (categoryColors[category]) return categoryColors[category];
  const hash = [...category].reduce((value, character) => (value * 31 + character.charCodeAt(0)) >>> 0, 7);
  return fallbackCategoryColors[hash % fallbackCategoryColors.length]!;
}

function formatCurrency(value: number, currency: string | null) {
  if (!currency) return '—';
  try {
    return new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function formatPercent(value: number, total: number) {
  return total > 0 ? `${Math.round((value / total) * 100)} %` : '—';
}

function formatAxisAmount(value: number) {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 }).format(value);
}

function formatMonth(month: string) {
  return new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
}

function previousDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function ChartTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: Array<Array<string>>;
}) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead><tr>{headers.map((header) => <th key={header} className="border-b border-[var(--border)] px-2 py-2 font-medium text-[var(--text-dim)]">{header}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={`${row[0]}-${index}`}>{row.map((cell, cellIndex) => <td key={cellIndex} className="border-b border-[var(--border)] px-2 py-2">{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function TableToggle({
  open,
  onClick,
}: {
  open: boolean;
  onClick: () => void;
}) {
  return <button type="button" aria-expanded={open} onClick={onClick} className="text-xs text-[var(--accent)] underline underline-offset-2">{open ? 'Ocultar tabla' : 'Ver como tabla'}</button>;
}

function ChartTooltip({ active, payload, currency }: { active?: boolean; payload?: Array<{ value?: number; name?: string; payload?: { concept?: string } }>; currency: string | null }) {
  if (!active || !payload?.length) return null;
  return <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elev-fallback)] px-3 py-2 text-xs shadow-lg">
    {payload.map((item) => <p key={item.name} className="text-[var(--text)]">{item.name}: {formatCurrency(Number(item.value ?? 0), currency)}{item.payload?.concept ? ` · ${item.payload.concept}` : ''}</p>)}
  </div>;
}

export function FinanceVisualizations({
  data,
  period,
  source,
  onPeriodChange,
  onCustomRangeChange,
  onSourceChange,
  onCategoryClick,
  loading,
  error,
  onRetry,
}: {
  data: FinanceAggregates | null;
  period: FinancePeriod;
  source: FinanceIncomeSource;
  loading: boolean;
  error: string | null;
  onPeriodChange: (period: FinancePeriod) => void;
  onCustomRangeChange: (range: { from: string; to: string }) => void;
  onSourceChange: (source: FinanceIncomeSource) => void;
  onCategoryClick: (category: string) => void;
  onRetry: () => void;
}) {
  const [tables, setTables] = useState<Record<string, boolean>>({});
  const [expandedOthers, setExpandedOthers] = useState(false);
  const [customRangeMode, setCustomRangeMode] = useState<'month' | 'range'>('month');
  const [rangeFromDraft, setRangeFromDraft] = useState('');
  const [rangeToDraft, setRangeToDraft] = useState('');
  const toggleTable = (key: string) => setTables((current) => ({ ...current, [key]: !current[key] }));

  useEffect(() => {
    if (!data?.range.from) return;
    setRangeFromDraft(data.range.from);
    setRangeToDraft(previousDate(data.range.to));
  }, [data?.range.from, data?.range.to]);

  if (error) return <section aria-label="Visualizaciones financieras" className="surface min-w-0 p-5"><p role="alert" className="text-sm text-[var(--err)]">No se pudieron cargar las visualizaciones: {error}</p><button type="button" onClick={onRetry} className="mt-2 text-xs text-[var(--accent)] underline">Reintentar</button></section>;
  if (loading || !data) return <section aria-label="Visualizaciones financieras" className="surface min-w-0 p-5"><p role="status" className="text-sm text-[var(--text-dim)]">Cargando agregados financieros…</p></section>;
  const { currency } = data;
  const periodLabel: Record<FinancePeriod, string> = { month: 'Este mes', '3m': '3 meses', '12m': '12 meses', all: 'Todo', custom: 'Personalizado' };
  const selectedPeriodLabel = period === 'custom' && data.range.from
    ? `${data.range.from} — ${previousDate(data.range.to)}`
    : periodLabel[period];
  const flowCategories = data.flow.categories;
  const maxFlow = Math.max(data.flow.income, data.flow.destinations, 1);
  const rowHeight = 28;
  const destinations = [
    ...flowCategories.map((item) => ({ ...item, label: item.category === 'Sin categorizar' ? 'Sin categorizar · Revisar' : item.category })),
    ...(data.flow.savings > 0 ? [{ category: 'Ahorro / inversión', label: 'Ahorro / inversión', amount: data.flow.savings }] : []),
    ...(data.flow.unspent > 0 ? [{ category: 'Saldo restante', label: 'Ahorro / sin gastar', amount: data.flow.unspent }] : []),
  ];
  const diagramHeight = Math.max(100, (destinations.length + 2) * rowHeight);
  const flowRows = destinations.map((item, index) => ({
    ...item,
    y: 25 + index * rowHeight,
    stroke: item.category === 'Sin categorizar' ? 'var(--chart-neutral)' : item.category === 'Ahorro / inversión' || item.category === 'Saldo restante' ? 'var(--chart-3)' : categoryColor(item.category),
    salaryAmount: data.flow.salaryFlows.find((flow) => flow.category === item.category)?.amount ?? 0,
    deficitAmount: data.flow.deficitFlows.find((flow) => flow.category === item.category)?.amount ?? 0,
  }));
  const monthlyRows = data.monthly.map((item) => ({
    ...item,
    monthLabel: `${formatMonth(item.month)}${item.current ? ' · en curso' : ''}`,
  }));
  const monthlyCategoryKeys = [...new Set(data.monthlyCategories.flatMap((item) => Object.keys(item).filter((key) => key !== 'month')))].slice(0, 8);
  const monthlySavingsRates = data.monthly.map((item) => ({
    month: item.month,
    rate: item.salary > 0 ? ((item.salary - item.expenses - item.savings) / item.salary) * 100 : 0,
  }));
  const distribution = [
    { name: 'Necesidades', amount: data.distribution.needs, target: 50, color: 'var(--chart-1)' },
    { name: 'Deseos', amount: data.distribution.wants, target: 30, color: 'var(--chart-4)' },
    { name: 'Ahorro / deuda', amount: data.distribution.savingsDebt, target: 20, color: 'var(--chart-3)' },
  ];
  const distributionTotal = data.flow.income;
  const distributionVisualTotal = Math.max(distributionTotal, distribution.reduce((total, item) => total + item.amount, 0));
  const categoryTotal = data.totals.expenses;
  const topCategories = data.categories.slice(0, 8);
  const categoryRows = (expandedOthers ? data.categoryDetails : topCategories).map((item) => [
    item.category,
    formatCurrency(item.amount, currency),
    formatPercent(item.amount, categoryTotal),
  ]);
  const dailyMax = Math.max(...data.daily.map((item) => item.amount), 1);
  const dayMap = new Map(data.daily.map((item) => [item.date, item.amount]));
  const rangeStart = data.range.from ? new Date(`${data.range.from}T00:00:00Z`) : data.daily[0] ? new Date(`${data.daily[0].date}T00:00:00Z`) : data.monthly[0] ? new Date(`${data.monthly[0].month}-01T00:00:00Z`) : new Date();
  const to = new Date(`${data.range.to}T00:00:00Z`);
  const calendarLimit = new Date(to);
  calendarLimit.setUTCDate(calendarLimit.getUTCDate() - 400);
  const from = period === 'custom' && rangeStart < calendarLimit ? calendarLimit : rangeStart;
  const calendarDays: Array<{ date: string; amount: number }> = [];
  for (const date = new Date(from); date < to && calendarDays.length < 400; date.setUTCDate(date.getUTCDate() + 1)) {
    const key = date.toISOString().slice(0, 10);
    calendarDays.push({ date: key, amount: dayMap.get(key) ?? 0 });
  }
  const summaryCategories = flowCategories.filter((item) => item.category !== 'Otras' && item.category !== 'Sin categorizar').slice(0, 3);
  const summaryText = data.flow.income > 0
    ? `De ${formatCurrency(data.flow.income, currency)}, ${summaryCategories.map((item) => `${formatPercent(item.amount, data.flow.income)} fue a ${item.category}`).join(', ') || 'no hay gastos categorizados destacados'}${data.flow.unspent > 0 ? ` y ${formatPercent(data.flow.unspent, data.flow.income)} quedó sin gastar` : ''}${data.flow.deficit > 0 ? `. Además, ${formatCurrency(data.flow.deficit, currency)} de gasto se cubrió con saldo previo` : ''}.`
    : 'No hay sueldo identificado en este periodo. Puedes cambiar a ingresos totales o revisar la categoría de tus ingresos.';

  return (
    <section aria-label="Visualizaciones financieras" className="finance-chart-enter space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--accent)]">Observatorio personal</p>
          <h2 className="mt-1 text-lg font-semibold">Tu dinero, explicado</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="finance-period">Periodo de los gráficos</label>
          <select id="finance-period" value={period} onChange={(event) => onPeriodChange(event.target.value as FinancePeriod)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)]">
            {(Object.keys(periodLabel) as FinancePeriod[]).map((key) => <option key={key} value={key}>{periodLabel[key]}</option>)}
          </select>
          {period === 'custom' && <>
            <label className="sr-only" htmlFor="finance-custom-mode">Tipo de periodo personalizado</label>
            <select id="finance-custom-mode" value={customRangeMode} onChange={(event) => setCustomRangeMode(event.target.value as 'month' | 'range')} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)]">
              <option value="month">Elegir mes</option>
              <option value="range">Elegir intervalo</option>
            </select>
            {customRangeMode === 'month' ? (
              <label className="sr-only" htmlFor="finance-custom-month">Mes de las gráficas</label>
            ) : null}
            {customRangeMode === 'month' ? (
              <input
                id="finance-custom-month"
                type="month"
                aria-label="Mes de las gráficas"
                value={data.range.from?.slice(0, 7) ?? ''}
                onChange={(event) => {
                  const value = event.target.value;
                  if (!value) return;
                  const [year, month] = value.split('-').map(Number);
                  const from = `${value}-01`;
                  const to = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
                  onCustomRangeChange({ from, to });
                }}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)]"
              />
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-[10px] text-[var(--text-dim)]">Desde
                  <input type="date" value={rangeFromDraft} max={rangeToDraft || undefined} onChange={(event) => setRangeFromDraft(event.target.value)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-xs text-[var(--text)]" />
                </label>
                <label className="grid gap-1 text-[10px] text-[var(--text-dim)]">Hasta
                  <input type="date" value={rangeToDraft} min={rangeFromDraft || undefined} onChange={(event) => setRangeToDraft(event.target.value)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-xs text-[var(--text)]" />
                </label>
                <button
                  type="button"
                  disabled={!rangeFromDraft || !rangeToDraft || rangeFromDraft > rangeToDraft}
                  onClick={() => onCustomRangeChange({ from: rangeFromDraft, to: rangeToDraft })}
                  className="rounded-lg bg-[var(--accent-dim)] px-3 py-2 text-xs text-[var(--accent)] disabled:opacity-50"
                >Aplicar</button>
              </div>
            )}
          </>}
          <label className="sr-only" htmlFor="finance-source">Origen de ingresos</label>
          <select id="finance-source" value={source} onChange={(event) => onSourceChange(event.target.value as FinanceIncomeSource)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)]">
            <option value="salary">Sueldo (Nómina / Ingresos)</option>
            <option value="income">Ingresos totales</option>
          </select>
        </div>
      </header>

      <article className="surface min-w-0 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-medium">¿A dónde fue tu sueldo?</h3>
            <p className="mt-1 text-xs text-[var(--text-dim)]">Flujos del periodo · {selectedPeriodLabel} · {currency ?? 'sin divisa'}</p>
          </div>
          <TableToggle open={Boolean(tables.flow)} onClick={() => toggleTable('flow')} />
        </div>
        <p className="mt-3 rounded-lg bg-[var(--surface-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--text-dim)]">
          Fórmula: sueldo = ingresos positivos de categorías Nómina, Salario o Ingresos. Los gastos excluyen transferencias y pagos de tarjeta; ahorro e inversión se muestran como destino. La categoría se puede cambiar en Movimientos.
        </p>
        {data.flow.income <= 0 && source === 'salary' ? (
          <div className="mt-4 rounded-lg border border-[var(--border)] p-4 text-sm text-[var(--text-dim)]">
            No se ha identificado sueldo en el periodo. Prueba «Ingresos totales» para explorar los demás ingresos.
          </div>
        ) : (
          <>
            <div className="mt-4 hidden md:block" role="group" aria-label="Diagrama de flujo de ingresos y destinos">
              <svg viewBox={`0 0 640 ${diagramHeight}`} className="h-auto max-h-[420px] w-full" role="group" aria-label={`Flujo de ${formatCurrency(data.flow.income, currency)} a gastos y ahorro`}>
                <text x="12" y="16" fill="var(--text)" fontSize="12">{source === 'salary' ? 'Sueldo' : 'Ingresos totales'}</text>
                <rect x="12" y="26" width="112" height={Math.max(14, (data.flow.income / maxFlow) * 48)} rx="5" fill="var(--accent)" opacity="0.8" />
                <text x="12" y="88" fill="var(--text-dim)" fontSize="10">{formatCurrency(data.flow.income, currency)}</text>
                {flowRows.map((item) => {
                  const salaryStrokeWidth = item.salaryAmount > 0 ? Math.max(2, (item.salaryAmount / maxFlow) * 48) : 0;
                  const deficitStrokeWidth = item.deficitAmount > 0 ? Math.max(2, (item.deficitAmount / maxFlow) * 48) : 0;
                  const selectDestination = () => {
                    if (item.category === 'Otras') setExpandedOthers(true);
                    else if (item.category !== 'Saldo restante') onCategoryClick(item.category);
                  };
                  const selectable = item.category !== 'Saldo restante';
                  return <g key={item.category} className={selectable ? 'cursor-pointer' : ''} role={selectable ? 'button' : undefined} tabIndex={selectable ? 0 : -1} aria-label={`${item.label}: ${formatCurrency(item.amount, currency)}, ${formatPercent(item.amount, data.flow.income)} del sueldo`} onClick={selectable ? selectDestination : undefined} onKeyDown={selectable ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectDestination(); } } : undefined}>
                    <title>{`${item.label}: ${formatCurrency(item.amount, currency)} · ${formatPercent(item.amount, data.flow.income)} del sueldo`}</title>
                    {salaryStrokeWidth > 0 && <path d={`M124 50 C240 50, 340 ${item.y + 8}, 468 ${item.y + 8}`} fill="none" stroke={item.stroke} strokeWidth={salaryStrokeWidth} opacity="0.34" />}
                    {deficitStrokeWidth > 0 && <path d={`M124 ${diagramHeight - 16} C240 ${diagramHeight - 16}, 340 ${item.y + 8}, 468 ${item.y + 8}`} fill="none" stroke="var(--warn)" strokeWidth={deficitStrokeWidth} opacity="0.75" />}
                    <rect x="468" y={item.y} width="12" height="16" rx="3" fill={item.stroke} />
                    <text x="490" y={item.y + 12} fill="var(--text)" fontSize="11">{item.label.slice(0, 18)} · {formatCurrency(item.amount, currency)}</text>
                  </g>;
                })}
                {data.flow.deficit > 0 && <g aria-label={`Déficit cubierto con saldo previo: ${formatCurrency(data.flow.deficit, currency)}`}>
                  <text x="12" y={diagramHeight - 4} fill="var(--warn)" fontSize="10">Saldo previo · {formatCurrency(data.flow.deficit, currency)}</text>
                </g>}
              </svg>
            </div>
            <ol className="mt-4 space-y-2 md:hidden" aria-label="Cascada de sueldo y destinos">
              <li className="flex justify-between rounded-lg bg-[var(--accent-dim)] px-3 py-2 text-sm"><span>Sueldo</span><strong className="font-mono">{formatCurrency(data.flow.income, currency)}</strong></li>
              {destinations.map((item) => <li key={item.category} className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3 py-2 text-xs">
                {item.category === 'Saldo restante' ? <span>{item.label}</span> : <button type="button" onClick={() => item.category === 'Otras' ? setExpandedOthers(true) : onCategoryClick(item.category)} className="text-left underline-offset-2 hover:underline">{item.label}</button>}<span className="shrink-0 font-mono">{formatCurrency(item.amount, currency)}</span>
              </li>)}
              {data.flow.deficit > 0 && <li className="flex justify-between rounded-lg bg-[var(--err-dim)] px-3 py-2 text-xs text-[var(--err)]"><span>Déficit cubierto con saldo previo</span><strong className="font-mono">{formatCurrency(data.flow.deficit, currency)}</strong></li>}
            </ol>
          </>
        )}
        {data.flow.income > 0 && <p className="mt-3 text-sm text-[var(--text-dim)]">{summaryText}</p>}
        {tables.flow && <ChartTable headers={['Destino', 'Importe', '% del sueldo']} rows={[...destinations.map((item) => [item.label, formatCurrency(item.amount, currency), formatPercent(item.amount, data.flow.income)]), ...(data.flow.deficit > 0 ? [['Déficit cubierto con saldo previo', formatCurrency(data.flow.deficit, currency), 'Saldo previo']] : [])]} />}
      </article>

      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">Guía orientativa 50 / 30 / 20</h3><p className="mt-1 text-xs text-[var(--text-dim)]">Distribución respecto al sueldo · no es una evaluación</p></div><TableToggle open={Boolean(tables.distribution)} onClick={() => toggleTable('distribution')} /></div>
          {distributionTotal > 0 ? <>
            <div className="relative mt-5 flex h-7 overflow-hidden rounded-lg" role="img" aria-label="Distribución porcentual del sueldo">
              {distribution.map((item) => <span key={item.name} aria-label={`${item.name}: ${formatPercent(item.amount, distributionTotal)}`} className="min-w-0" style={{ width: `${distributionVisualTotal ? item.amount / distributionVisualTotal * 100 : 0}%`, backgroundColor: item.color }} />)}
              {[50, 80, 100].map((mark) => <span key={mark} aria-hidden="true" className="absolute -top-1 h-9 border-l border-dashed border-[var(--text)]/70" style={{ left: `${mark}%` }} />)}
            </div>
            <ul className="mt-4 grid gap-2 sm:grid-cols-3">
              {distribution.map((item) => {
                const actual = item.amount / distributionTotal * 100;
                return <li key={item.name} className="flex items-start gap-2 text-xs">
                  <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                  <span>{item.name}: <strong className="font-mono">{actual.toFixed(0)}%</strong> / objetivo {item.target}% · {actual <= item.target ? 'dentro de la guía' : 'por encima de la guía'}</span>
                </li>;
              })}
            </ul>
            <p className="mt-3 text-[10px] text-[var(--text-faint)]">Clasificación inicial por categoría; úsala como referencia flexible, no como juicio financiero.</p>
            {data.flow.deficit > 0 && <p className="mt-2 text-[10px] text-[var(--warn)]">El gasto supera el sueldo; el resto se cubre con saldo previo y la barra se normaliza visualmente.</p>}
            {tables.distribution && <ChartTable headers={['Bloque', 'Importe', '% sueldo', 'Objetivo']} rows={distribution.map((item) => [item.name, formatCurrency(item.amount, currency), formatPercent(item.amount, distributionTotal), `${item.target}%`])} />}
          </> : <p className="mt-4 text-sm text-[var(--text-dim)]">No hay sueldo para comparar en este periodo. Cambia a ingresos totales para una referencia.</p>}
        </article>

        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">Tus categorías concentran el gasto</h3><p className="mt-1 text-xs text-[var(--text-dim)]">{selectedPeriodLabel} · {formatCurrency(categoryTotal, currency)}</p></div><TableToggle open={Boolean(tables.categories)} onClick={() => toggleTable('categories')} /></div>
          {categoryRows.length ? <ul className="mt-4 space-y-2">
            {(expandedOthers ? data.categoryDetails : topCategories).map((item) => <li key={item.category} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
              <button type="button" onClick={() => item.category === 'Otras' ? setExpandedOthers(true) : onCategoryClick(item.category)} className="flex min-w-0 items-center gap-2 text-left text-xs hover:underline">
                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: categoryColor(item.category) }} />
                <span className="truncate">{item.category}</span>
              </button><span className="font-mono text-xs">{formatCurrency(item.amount, currency)} · {formatPercent(item.amount, categoryTotal)}</span>
              <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface-subtle)]"><span className="block h-full rounded-full" style={{ width: `${categoryTotal ? Math.max(1, item.amount / categoryTotal * 100) : 0}%`, backgroundColor: categoryColor(item.category) }} /></span>
            </li>)}
            {data.categoryDetails.length > 7 && <li><button type="button" onClick={() => setExpandedOthers((value) => !value)} className="text-xs text-[var(--accent)] underline">{expandedOthers ? 'Mostrar resumen' : 'Ver detalle de Otras'}</button></li>}
          </ul> : <p className="mt-4 text-sm text-[var(--text-dim)]">No hay gastos para este periodo.</p>}
          {tables.categories && <ChartTable headers={['Categoría', 'Importe', '% del gasto']} rows={categoryRows} />}
          <p className="mt-3 text-[10px] text-[var(--text-faint)]">El detalle compara importes del periodo; el promedio de tres meses completos no está disponible en este agregado.</p>
        </article>

        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">Ingresos y gastos a lo largo del tiempo</h3><p className="mt-1 text-xs text-[var(--text-dim)]">{selectedPeriodLabel} · el mes actual está en curso cuando corresponda</p></div><TableToggle open={Boolean(tables.monthly)} onClick={() => toggleTable('monthly')} /></div>
          {monthlyRows.length ? <div className="mt-3 h-56 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyRows} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="monthLabel" tick={{ fill: 'var(--text-dim)', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatAxisAmount} tick={{ fill: 'var(--text-faint)', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTooltip currency={currency} />} />
                <Bar dataKey="income" name="Ingresos" fill="var(--chart-3)" radius={[3, 3, 0, 0]} />
                <Bar dataKey="expenses" name="Gastos" fill="var(--chart-5)" radius={[3, 3, 0, 0]} />
                <Line type="monotone" dataKey="net" name="Balance neto" stroke="var(--chart-6)" strokeWidth={2} dot={false} />
              </BarChart>
            </ResponsiveContainer>
          </div> : <p className="mt-4 text-sm text-[var(--text-dim)]">No hay movimientos mensuales en este periodo.</p>}
          {tables.monthly && <ChartTable headers={['Mes', 'Ingresos', 'Gastos', 'Balance', 'Estado']} rows={monthlyRows.map((item) => [item.month, formatCurrency(item.income, currency), formatCurrency(item.expenses, currency), formatCurrency(item.net, currency), item.current ? 'En curso' : 'Completo'])} />}
        </article>
      </div>

      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">El gasto diario revela tus rachas</h3><p className="mt-1 text-xs text-[var(--text-dim)]">Calendario · {selectedPeriodLabel}</p></div><TableToggle open={Boolean(tables.daily)} onClick={() => toggleTable('daily')} /></div>
          {calendarDays.length ? <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(18px,1fr))] gap-1">
            {calendarDays.map((item) => {
              const alpha = item.amount ? 0.18 + (item.amount / dailyMax) * 0.72 : 0.05;
              return <button key={item.date} type="button" onClick={() => onCategoryClick(`date:${item.date}`)} aria-label={`${item.date}: ${formatCurrency(item.amount, currency)}`} title={`${item.date}: ${formatCurrency(item.amount, currency)}`} className="aspect-square min-w-0 rounded-sm border border-[var(--border)] focus-visible:ring-2" style={{ backgroundColor: `rgb(var(--ok-rgb) / ${alpha})` }} />;
            })}
          </div> : <p className="mt-4 text-sm text-[var(--text-dim)]">No hay días en el periodo.</p>}
          {tables.daily && <ChartTable headers={['Fecha', 'Gasto']} rows={data.daily.map((item) => [item.date, formatCurrency(item.amount, currency)])} />}
        </article>

        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">Estos comercios concentran más cargos</h3><p className="mt-1 text-xs text-[var(--text-dim)]">Conceptos normalizados · {selectedPeriodLabel}</p></div><TableToggle open={Boolean(tables.concepts)} onClick={() => toggleTable('concepts')} /></div>
          {data.topConcepts.length ? <ul className="mt-4 space-y-2">
            {data.topConcepts.slice(0, 8).map((item, index) => <li key={item.concept} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-xs">
              <span className="truncate"><span className="mr-2 font-mono text-[var(--text-faint)]">{String(index + 1).padStart(2, '0')}</span>{item.concept}</span><span className="font-mono">{formatCurrency(item.amount, currency)}</span>
            </li>)}
          </ul> : <p className="mt-4 text-sm text-[var(--text-dim)]">Todavía no hay conceptos para comparar.</p>}
          {tables.concepts && <ChartTable headers={['Concepto normalizado', 'Importe', 'Movimientos']} rows={data.topConcepts.slice(0, 8).map((item) => [item.concept, formatCurrency(item.amount, currency), String(item.count)])} />}
        </article>
      </div>

      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">La composición del gasto cambia mes a mes</h3><p className="mt-1 text-xs text-[var(--text-dim)]">Seis categorías principales y Otras · {selectedPeriodLabel}</p></div><TableToggle open={Boolean(tables.monthlyCategories)} onClick={() => toggleTable('monthlyCategories')} /></div>
          {data.monthlyCategories.length ? <div className="mt-3 h-56 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.monthlyCategories} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="month" tickFormatter={formatMonth} tick={{ fill: 'var(--text-dim)', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatAxisAmount} tick={{ fill: 'var(--text-faint)', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTooltip currency={currency} />} />
                {monthlyCategoryKeys.map((category) => <Bar key={category} dataKey={category} name={category} stackId="expense" fill={categoryColor(category)} />)}
              </BarChart>
            </ResponsiveContainer>
          </div> : <p className="mt-4 text-sm text-[var(--text-dim)]">No hay composición mensual suficiente para mostrar.</p>}
          {tables.monthlyCategories && <ChartTable headers={['Mes', ...monthlyCategoryKeys]} rows={data.monthlyCategories.map((item) => [String(item.month), ...monthlyCategoryKeys.map((category) => formatCurrency(Number(item[category] ?? 0), currency))])} />}
        </article>

        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">Tu saldo sigue la trayectoria de tus movimientos</h3><p className="mt-1 text-xs text-[var(--text-dim)]">Saldo bancario informado · {selectedPeriodLabel}</p></div><TableToggle open={Boolean(tables.balance)} onClick={() => toggleTable('balance')} /></div>
          {data.balanceEvolution.length ? <div className="mt-3 h-56 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.balanceEvolution} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="date" tickFormatter={(value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}`} tick={{ fill: 'var(--text-dim)', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatAxisAmount} tick={{ fill: 'var(--text-faint)', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTooltip currency={currency} />} />
                <Area type="monotone" dataKey="balance" name="Saldo" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.12} />
                <Line type="monotone" dataKey="balance" name="Saldo" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div> : <p className="mt-4 text-sm text-[var(--text-dim)]">No hay saldos bancarios informados en este periodo.</p>}
          {tables.balance && <ChartTable headers={['Fecha', 'Saldo', 'Movimiento']} rows={data.balanceEvolution.slice(0, 50).map((item) => [item.date, formatCurrency(item.balance, currency), `${item.concept}: ${formatCurrency(item.amount, currency)}`])} />}
        </article>

        <article className="surface min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3"><div><h3 className="font-medium">Tu tasa de ahorro también evoluciona</h3><p className="mt-1 text-xs text-[var(--text-dim)]">Ahorro estimado / sueldo · últimos meses y mes en curso</p></div><TableToggle open={Boolean(tables.savingsRate)} onClick={() => toggleTable('savingsRate')} /></div>
          {monthlySavingsRates.length ? <div className="mt-3 h-24 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlySavingsRates} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
                <XAxis dataKey="month" tickFormatter={formatMonth} tick={{ fill: 'var(--text-faint)', fontSize: 9 }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(value) => `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(Number(value))}%`} contentStyle={{ background: 'var(--surface-elev-fallback)', borderColor: 'var(--border-strong)', borderRadius: 10 }} />
                <Line type="monotone" dataKey="rate" name="Tasa de ahorro" stroke="var(--chart-3)" strokeWidth={2} dot={false} activeDot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div> : <p className="mt-4 text-sm text-[var(--text-dim)]">Aún no hay ingresos salariales.</p>}
          {tables.savingsRate && <ChartTable headers={['Mes', 'Tasa de ahorro']} rows={monthlySavingsRates.map((item) => [item.month, `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(item.rate)}%`])} />}
        </article>
      </div>
    </section>
  );
}
