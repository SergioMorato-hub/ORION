import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from 'playwright/test';

type Theme = 'day' | 'night';
type Size = 'desktop' | 'mobile';
type DataMode = 'empty' | 'examples';

const viewports: Record<Size, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

const routes = [
  { path: '/', name: 'control', heading: 'Centro de mando' },
  { path: '/calendario', name: 'agenda', heading: 'Agenda' },
  { path: '/tareas', name: 'tareas', heading: 'Tareas' },
  { path: '/habitos', name: 'habitos', heading: 'Hábitos' },
  { path: '/proyectos', name: 'proyectos', heading: 'Proyectos' },
  { path: '/finanzas', name: 'finanzas', heading: 'Finanzas' },
  { path: '/inbox', name: 'bandeja', heading: 'Bandeja de entrada' },
  { path: '/estadisticas', name: 'estadisticas', heading: 'Estadísticas' },
  { path: '/objetivos', name: 'objetivos', heading: 'Objetivos' },
  { path: '/ajustes', name: 'ajustes', heading: 'Ajustes' },
] as const;

const emptySummary = {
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

const emptyAggregates = {
  period: 'month',
  source: 'salary',
  currency: null,
  range: { from: null, to: '2026-11-07' },
  totals: { income: 0, salary: 0, expenses: 0, savings: 0, net: 0 },
  flow: { income: 0, destinations: 0, deficit: 0, unspent: 0, savings: 0, categories: [], salaryFlows: [], deficitFlows: [] },
  categories: [],
  categoryDetails: [],
  monthly: [],
  monthlyTrend: [],
  monthlyCategories: [],
  daily: [],
  topConcepts: [],
  distribution: { needs: 0, wants: 0, savingsDebt: 0 },
  balanceEvolution: [],
};

const filledSummary = {
  currency: 'EUR',
  monthly: [{ month: '2026-11', income: 2400, expenses: 860 }],
  balanceEvolution: [{ date: '2026-11-07', balance: 1540 }],
  topExpenses: [{ concept: 'Compra mercado', amount: 42.5, count: 1 }],
  currentMonth: {
    income: 2400,
    expenses: 860,
    net: 1540,
    previousNet: 1320,
    previousComparableNet: 980,
    previousComparableExpenses: 740,
    comparisonDays: 7,
    changePercent: 57.1,
  },
  dailyAverageExpense: 122.86,
};

const filledAggregates = {
  ...emptyAggregates,
  currency: 'EUR',
  totals: { income: 2400, salary: 2400, expenses: 860, savings: 200, net: 1540 },
  flow: {
    income: 2400,
    destinations: 1060,
    deficit: 0,
    unspent: 1340,
    savings: 200,
    categories: [{ category: 'Alimentación', amount: 360 }, { category: 'Vivienda', amount: 500 }],
    salaryFlows: [],
    deficitFlows: [],
  },
  categories: [{ category: 'Alimentación', amount: 360 }, { category: 'Vivienda', amount: 500 }],
  categoryDetails: [{ category: 'Alimentación', amount: 360 }, { category: 'Vivienda', amount: 500 }],
  monthly: [{ month: '2026-11', income: 2400, salary: 2400, expenses: 860, savings: 200, net: 1540, current: true }],
  monthlyTrend: [{ month: '2026-11', income: 2400, salary: 2400, expenses: 860, savings: 200, net: 1540 }],
  monthlyCategories: [{ month: '2026-11', Alimentación: 360, Vivienda: 500 }],
  daily: [{ date: '2026-11-07', amount: 42.5 }],
  topConcepts: [{ concept: 'Compra mercado', amount: 42.5, count: 1 }],
  distribution: { needs: 860, wants: 0, savingsDebt: 200 },
  balanceEvolution: [{ date: '2026-11-07', balance: 1540, concept: 'Balance', amount: 1540 }],
};

function exampleWorkspace(today: string) {
  const yesterday = new Date(`${today}T00:00:00.000Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const createdAt = `${today}T08:00:00.000Z`;
  return {
    tasks: [
      {
        id: 'visual-task-completed',
        title: 'Revisar notas del proyecto',
        description: null,
        status: 'COMPLETED',
        priority: 'MEDIUM',
        dueAt: `${today}T09:00:00.000Z`,
        endAt: `${today}T09:30:00.000Z`,
        estimatedDuration: 30,
        projectId: 'visual-project',
        createdAt,
        updatedAt: createdAt,
        completedAt: `${today}T10:00:00.000Z`,
        tags: [],
        subtasks: [],
      },
      {
        id: 'visual-task-open',
        title: 'Preparar resumen matinal',
        description: null,
        status: 'TODO',
        priority: 'HIGH',
        dueAt: `${today}T13:00:00.000Z`,
        endAt: `${today}T13:45:00.000Z`,
        estimatedDuration: 45,
        projectId: 'visual-project',
        createdAt,
        updatedAt: createdAt,
        completedAt: null,
        tags: [],
        subtasks: [],
      },
    ],
    projects: [{
      id: 'visual-project',
      name: 'Proyecto Aurora',
      description: 'Proyecto visual de prueba.',
      color: '#7a35c4',
      status: 'active',
      createdAt,
    }],
    habits: [{
      id: 'visual-habit',
      name: 'Lectura breve',
      description: 'Un hábito de ejemplo.',
      frequency: 'daily',
      target: 1,
      preferredTime: null,
      icon: 'book-open',
      color: '#0b7a5e',
      startDate: `${today}T00:00:00.000Z`,
      createdAt,
      logs: [{ date: `${yesterday.toISOString().slice(0, 10)}T00:00:00.000Z` }, { date: `${today}T00:00:00.000Z` }],
    }],
    goals: [{
      id: 'visual-goal',
      title: 'Leer doce libros',
      unit: 'libros',
      targetValue: 12,
      currentValue: 4,
      deadline: null,
      color: '#9a4a05',
      createdAt,
      links: [],
    }],
  };
}

async function prepare(page: Page, theme: Theme, size: Size, dataMode: DataMode = 'empty') {
  await page.setViewportSize(viewports[size]);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  const workspace = dataMode === 'examples' ? exampleWorkspace(today) : { tasks: [], projects: [], habits: [], goals: [] };
  await page.addInitScript((storedTheme) => {
    localStorage.setItem('orion:theme', storedTheme);
    localStorage.setItem('orion:auth:v1', JSON.stringify({ accessToken: 'visual-test', refreshToken: 'visual-test' }));
    sessionStorage.setItem('orion:dashboard-entry-seen', '1');
  }, theme);
  await page.route('**/ready', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: { status: 'ready' } }),
  }));
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path === '/api/me') {
      data = { id: 'visual-user', email: 'visual@example.test', name: 'Pepper Test', timezone: 'Europe/Madrid', locale: 'es' };
    } else if (path === '/api/me/workspace') {
      data = workspace;
    } else if (path === '/api/me/dashboard-layout') {
      data = { order: ['agenda', 'pepper', 'habits', 'tasks', 'projects', 'priorities', 'weekly'], sizes: {}, iosStyle: false };
    } else if (path === '/api/finance/summary') {
      data = dataMode === 'examples' ? filledSummary : emptySummary;
    } else if (path === '/api/finance/transactions') {
      data = dataMode === 'examples'
        ? {
          items: [{
            id: 'visual-transaction',
            operationDate: today,
            valueDate: today,
            concept: 'Compra mercado',
            amount: '-42.50',
            currency: 'EUR',
            balanceAfter: '1540.00',
            balanceCurrency: 'EUR',
            bankMovementId: null,
            officeCode: null,
            category: 'Alimentación',
            createdAt: `${today}T08:00:00.000Z`,
            categorySuggestion: null,
            categoryConfidence: 1,
            categorySource: 'user',
          }],
          pagination: { page: 1, pageSize: 25, total: 1, pageCount: 1 },
        }
        : { items: [], pagination: { page: 1, pageSize: 25, total: 0, pageCount: 0 } };
    } else if (path === '/api/finance/insights') {
      data = dataMode === 'examples'
        ? { currency: 'EUR', categories: [{ category: 'Alimentación', amount: 360 }], recurring: [], anomalies: [], forecast: null, possibleDuplicates: [] }
        : { currency: null, categories: [], recurring: [], anomalies: [], forecast: null, possibleDuplicates: [] };
    } else if (path === '/api/finance/aggregates') {
      data = dataMode === 'examples' ? filledAggregates : emptyAggregates;
    } else if (path === '/api/calendar/conflicts') {
      data = { conflicts: [] };
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data }),
    });
  });
}

async function openRoute(page: Page, path: string, heading: string) {
  await page.goto(`http://127.0.0.1:4173${path}`, { waitUntil: 'networkidle' });
  await expect(page.locator('main')).toBeVisible();
  const marker = heading === 'Centro de mando'
    ? page.getByText(heading)
    : page.getByRole('heading', { name: heading, exact: true });
  await expect(marker).toBeVisible();
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
}

async function scanContrast(page: Page, theme: Theme, size: Size, state: string) {
  const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  const failures = results.violations.flatMap((violation) => violation.nodes.map((node) => ({
    rule: violation.id,
    target: node.target.join(', '),
    summary: node.failureSummary?.replace(/\s+/g, ' ').trim() ?? '',
  })));
  console.log(`[axe:${theme}:${size}:${state}] ${failures.length} color-contrast incumplimientos`);
  for (const failure of failures) console.log(`[axe:${state}] ${failure.target} — ${failure.summary}`);
  expect(failures, `${theme}/${size}/${state} color-contrast`).toEqual([]);
}

for (const theme of ['day', 'night'] as const) {
  for (const size of ['desktop', 'mobile'] as const) {
    test(`${theme} · ${size} · rutas y estados visuales`, async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      await prepare(page, theme, size);
      await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });

      for (const route of routes) {
        await openRoute(page, route.path, route.heading);
        await capture(page, testInfo, `${theme}-${size}-${route.name}`);
        await scanContrast(page, theme, size, route.name);

        if (route.name === 'agenda') {
          for (const mode of ['Semana', 'Día', 'Mes'] as const) {
            await page.getByRole('button', { name: mode, exact: true }).click();
            await capture(page, testInfo, `${theme}-${size}-agenda-${mode.toLowerCase()}`);
            await scanContrast(page, theme, size, `agenda-${mode.toLowerCase()}`);
          }
        }

      }

      await openRoute(page, '/', 'Centro de mando');
      await page.getByRole('button', { name: 'Más' }).click();
      await expect(page.getByRole('menu', { name: 'Más opciones' })).toBeVisible();
      await capture(page, testInfo, `${theme}-${size}-menu-mas`);
      await scanContrast(page, theme, size, 'menu-mas');

      const addKinds = [
        { label: 'Tarea', name: 'añadir-tarea' },
        { label: 'Hábito', name: 'añadir-habito', heading: 'Nuevo hábito' },
        { label: 'Proyecto', name: 'añadir-proyecto', heading: 'Nuevo proyecto' },
        { label: 'Objetivo', name: 'añadir-objetivo', heading: 'Nuevo objetivo' },
      ] as const;

      for (const [index, kind] of addKinds.entries()) {
        await openRoute(page, '/tareas', 'Tareas');
        if (size === 'desktop') await page.getByRole('button', { name: 'Nueva tarea' }).click();
        else await page.getByRole('button', { name: 'Añadir' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        if (index > 0) {
          await page.getByRole('radio', { name: kind.label, exact: true }).click();
          await expect(page.getByRole('heading', { name: kind.heading, exact: true })).toBeVisible();
        }
        await capture(page, testInfo, `${theme}-${size}-${kind.name}`);
        await scanContrast(page, theme, size, kind.name);
      }
    });
  }
}

for (const theme of ['day', 'night'] as const) {
  for (const size of ['desktop', 'mobile'] as const) {
    test(`${theme} · ${size} · contenido y contraste`, async ({ page }, testInfo) => {
      test.setTimeout(60_000);
      await prepare(page, theme, size, 'examples');

      await openRoute(page, '/calendario', 'Agenda');
      await page.getByRole('button', { name: 'Día', exact: true }).click();
      await expect(page.locator('button[title="Revisar notas del proyecto"]').first()).toBeVisible();
      await capture(page, testInfo, `${theme}-${size}-agenda-completada`);
      await scanContrast(page, theme, size, 'agenda-completada');

      await openRoute(page, '/tareas', 'Tareas');
      await page.getByRole('tab', { name: 'Completadas' }).click();
      await expect(page.getByText('Revisar notas del proyecto')).toBeVisible();
      await capture(page, testInfo, `${theme}-${size}-tarea-completada`);
      await scanContrast(page, theme, size, 'tarea-completada');

      await openRoute(page, '/habitos', 'Hábitos');
      await expect(page.getByText('Lectura breve')).toBeVisible();
      await capture(page, testInfo, `${theme}-${size}-racha-habitos`);
      await scanContrast(page, theme, size, 'racha-habitos');

      await openRoute(page, '/finanzas', 'Finanzas');
      await expect(page.getByRole('cell', { name: 'Compra mercado' })).toBeVisible();
      await capture(page, testInfo, `${theme}-${size}-finanzas-graficos`);
      await scanContrast(page, theme, size, 'finanzas-graficos');
    });
  }
}
