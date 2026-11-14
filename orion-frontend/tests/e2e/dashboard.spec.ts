import { expect, test, type Page } from 'playwright/test';

type Theme = 'day' | 'night';
type DataMode = 'empty' | 'examples';

const layout = {
  order: ['agenda', 'pepper', 'habits', 'tasks', 'projects', 'priorities', 'weekly'],
  sizes: { agenda: 'normal', habits: 'normal', pepper: 'normal', priorities: 'normal', tasks: 'normal', projects: 'normal', weekly: 'normal' },
  iosStyle: false,
};

function workspaceFor(dataMode: DataMode, today: string) {
  if (dataMode === 'empty') return { tasks: [], projects: [], habits: [], goals: [] };

  const createdAt = `${today}T08:00:00.000Z`;
  return {
    tasks: [
      {
        id: 'e2e-task-open',
        title: 'Preparar resumen matinal',
        description: null,
        status: 'TODO',
        priority: 'HIGH',
        dueAt: `${today}T10:00:00.000Z`,
        endAt: `${today}T10:45:00.000Z`,
        estimatedDuration: 45,
        projectId: 'e2e-project',
        createdAt,
        updatedAt: createdAt,
        completedAt: null,
        tags: [],
        subtasks: [],
      },
      {
        id: 'e2e-task-done',
        title: 'Revisar notas del proyecto',
        description: null,
        status: 'COMPLETED',
        priority: 'MEDIUM',
        dueAt: `${today}T12:00:00.000Z`,
        endAt: null,
        estimatedDuration: 20,
        projectId: 'e2e-project',
        createdAt,
        updatedAt: createdAt,
        completedAt: `${today}T11:00:00.000Z`,
        tags: [],
        subtasks: [],
      },
    ],
    projects: [
      {
        id: 'e2e-project',
        name: 'Proyecto Aurora',
        description: 'Proyecto de ejemplo para validar el dashboard.',
        color: '#8a3fd1',
        status: 'active',
        createdAt,
      },
    ],
    habits: [
      {
        id: 'e2e-habit',
        name: 'Lectura breve',
        description: 'Un hábito de ejemplo.',
        frequency: 'daily',
        target: 1,
        preferredTime: null,
        icon: 'book-open',
        color: '#0e8566',
        startDate: `${today}T00:00:00.000Z`,
        createdAt,
        logs: [{ date: `${today}T00:00:00.000Z` }],
      },
    ],
    goals: [
      {
        id: 'e2e-goal',
        title: 'Leer doce libros',
        unit: 'libros',
        targetValue: 12,
        currentValue: 4,
        deadline: null,
        color: '#b85a08',
        createdAt,
        links: [],
      },
    ],
  };
}

async function prepareDashboard(page: Page, theme: Theme, dataMode: DataMode, viewport: { width: number; height: number }) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  const workspace = workspaceFor(dataMode, today);
  await page.setViewportSize(viewport);
  await page.addInitScript((storedTheme) => {
    localStorage.setItem('orion:theme', storedTheme);
    localStorage.setItem('orion:auth:v1', JSON.stringify({ accessToken: 'e2e-access', refreshToken: 'e2e-refresh' }));
  }, theme);
  await page.route('**/ready', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: { status: 'ready' } }),
  }));
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path === '/api/me'
      ? { id: 'e2e-user', email: 'e2e@example.test', name: 'Pepper Test', timezone: 'Europe/Madrid', locale: 'es' }
      : path === '/api/me/workspace'
        ? workspace
        : path === '/api/me/dashboard-layout'
          ? layout
          : [];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data }),
    });
  });
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  await expect(page.getByText('Centro de mando')).toBeVisible();
  if (dataMode === 'empty') {
    await expect(page.getByText('Agenda despejada')).toBeVisible();
    await expect(page.getByText(/Aún no hay datos para calcular el pulso/i)).toBeVisible();
  } else {
    await expect(page.locator('[data-widget-id="agenda"]').getByText('Preparar resumen matinal')).toBeVisible();
    await expect(page.locator('[data-widget-id="projects"]').getByText('Proyecto Aurora')).toBeVisible();
    await expect(page.getByText('Lectura breve')).toBeVisible();
  }
  await page.waitForTimeout(2_800);
}

async function expectEqualHeights(page: Page, selector: string) {
  const heights = await page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().height),
  );
  expect(heights.length).toBeGreaterThan(1);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
}

for (const [name, viewport] of Object.entries({
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
})) {
  for (const theme of ['night', 'day'] as const) {
    for (const dataMode of ['empty', 'examples'] as const) {
      test(`${theme} · ${name} · ${dataMode} dashboard screenshot and layout checks`, async ({ page }, testInfo) => {
        await prepareDashboard(page, theme, dataMode, viewport);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

        if (theme === 'day') {
          const greetingColor = await page.getByRole('heading', { level: 1 }).evaluate((element) => getComputedStyle(element).color);
          const agendaLinkColor = await page.getByRole('link', { name: 'Ver agenda' }).evaluate((element) => getComputedStyle(element).color);
          expect(greetingColor).toBe('rgb(42, 26, 63)');
          expect(agendaLinkColor).toBe('rgb(154, 74, 5)');
        }

        if (name === 'desktop') {
          await expectEqualHeights(page, '[data-dashboard-row="metrics"] [data-dashboard-card]');
          await expectEqualHeights(page, '.dashboard-grid > [data-dashboard-row="primary"]');
          await expectEqualHeights(page, '.dashboard-grid > [data-dashboard-row="secondary"]');

          const gridBounds = await page.locator('.dashboard-grid').evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return { left: rect.left, right: rect.right, viewport: document.documentElement.clientWidth };
          });
          expect(Math.abs(gridBounds.left - (gridBounds.viewport - gridBounds.right))).toBeLessThanOrEqual(1);
          expect(await page.locator('.dashboard-grid').evaluate((element) =>
            getComputedStyle(element).gridTemplateColumns.split(' ').length,
          )).toBe(12);
        } else {
          const pepperTop = await page.locator('[data-widget-id="pepper"]').evaluate((element) => element.getBoundingClientRect().top);
          const summaryTop = await page.getByLabel('Resumen de hoy').evaluate((element) => element.getBoundingClientRect().top);
          expect(pepperTop).toBeLessThan(summaryTop);

          const widgetWidths = await page.locator('[data-widget-id]').evaluateAll((elements) =>
            elements.map((element) => element.getBoundingClientRect().width),
          );
          expect(Math.max(...widgetWidths) - Math.min(...widgetWidths)).toBeLessThanOrEqual(1);
          const mobileGridMargins = await page.locator('[data-widget-id="pepper"]').evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return { left: rect.left, right: rect.right, viewport: document.documentElement.clientWidth };
          });
          expect(Math.abs(mobileGridMargins.left - (mobileGridMargins.viewport - mobileGridMargins.right))).toBeLessThanOrEqual(1);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

          const mobileItems = page.locator('.mobile-nav__item');
          await expect(mobileItems).toHaveCount(7);
          const navRects = await mobileItems.evaluateAll((elements) =>
            elements.map((element) => {
              const rect = element.getBoundingClientRect();
              return { width: rect.width, height: rect.height };
            }),
          );
          expect(Math.max(...navRects.map(({ width }) => width)) - Math.min(...navRects.map(({ width }) => width))).toBeLessThanOrEqual(1);
          expect(navRects.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);

          await page.locator('.mobile-nav a[aria-label="Control"]').focus();
          await page.keyboard.press('Tab');
          await expect(page.locator('.mobile-nav a[aria-label="Agenda"]')).toBeFocused();
          await page.locator('.mobile-nav a[aria-label="Proyectos"]').focus();
          await page.keyboard.press('Tab');
          await expect(page.locator('.mobile-nav button[aria-label="Añadir"]')).toBeFocused();
          await page.keyboard.press('Tab');
          const moreButton = page.locator('.mobile-nav button[aria-label="Más"]');
          await expect(moreButton).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(page.getByRole('menu', { name: 'Más opciones' })).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(moreButton).toBeFocused();
          await moreButton.evaluate((element) => element.blur());

          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await page.waitForTimeout(100);
          const scrollBounds = await page.evaluate(() => {
            const lastPanel = document.querySelector<HTMLElement>('[data-widget-id="weekly"]');
            const nav = document.querySelector<HTMLElement>('.mobile-nav');
            if (!lastPanel || !nav) throw new Error('No se encontró el último panel o la navegación móvil.');
            return {
              panelBottom: lastPanel.getBoundingClientRect().bottom,
              navTop: nav.getBoundingClientRect().top,
            };
          });
          expect(scrollBounds.panelBottom).toBeLessThan(scrollBounds.navTop);
          await page.evaluate(() => window.scrollTo(0, 0));
        }

        await page.screenshot({
          path: testInfo.outputPath(`orion-${theme}-${name}-${dataMode}.png`),
          fullPage: true,
        });
      });
    }
  }
}

test('desktop navigation fits intermediate widths without horizontal overflow', async ({ page }) => {
  await prepareDashboard(page, 'night', 'empty', { width: 1440, height: 900 });

  for (const width of [768, 900, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>('.app-header');
      const sidebar = document.querySelector<HTMLElement>('.app-sidebar');
      const links = document.querySelector<HTMLElement>('.app-nav__links');
      const actions = document.querySelector<HTMLElement>('.app-header__actions');
      if (!header || !sidebar || !links || !actions) throw new Error('No se encontró un grupo de navegación de escritorio.');
      return {
        page: document.documentElement.scrollWidth > window.innerWidth,
        header: header.scrollWidth > header.clientWidth + 1,
        sidebar: sidebar.scrollWidth > sidebar.clientWidth + 1,
        links: links.scrollWidth > links.clientWidth + 1,
        actions: actions.scrollWidth > actions.clientWidth + 1,
      };
    });
    expect(overflow, `Desbordamiento con ancho ${width}px`).toEqual({
      page: false,
      header: false,
      sidebar: false,
      links: false,
      actions: false,
    });

    if (width === 1440) {
      const controlHeights = await page.locator(
        '.app-nav__link, .app-nav__more, .app-header__icon, .theme-switcher, .app-header__add',
      ).evaluateAll((elements) => elements
        .filter((element) => element.getBoundingClientRect().width > 0)
        .map((element) => element.getBoundingClientRect().height));
      expect(Math.max(...controlHeights) - Math.min(...controlHeights)).toBeLessThanOrEqual(1);
    }
  }
});

test('Pepper orbits keep their position across animation loops', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await prepareDashboard(page, 'night', 'empty', { width: 1440, height: 900 });
  const animationChecks = await page.locator(
      '.pepper-reactor .pepper-wave__rotation, .pepper-reactor .pepper-wave__counter-rotation, .pepper-reactor .orion-core__orbit',
  ).evaluateAll((elements) => {
      const keyframes = Array.from(document.styleSheets)
        .flatMap((sheet) => Array.from(sheet.cssRules))
        .filter((rule): rule is CSSKeyframesRule => rule instanceof CSSKeyframesRule);

      return {
        durations: elements.map((element) => Number.parseFloat(getComputedStyle(element).animationDuration) * 1000),
        keyframes: ['core-orbit-forward', 'core-orbit-reverse'].map((name) => {
          const rule = keyframes.find((candidate) => candidate.name === name);
          if (!rule) throw new Error(`No se encontró el keyframe ${name}.`);
          return Array.from(rule.cssRules).map((frame) => frame.style.transform);
        }),
      };
  });

  expect(animationChecks.durations.sort((a, b) => a - b)).toEqual([
      24_000, 32_000, 100_000, 130_000,
  ]);
  expect(animationChecks.keyframes).toEqual([
      ['rotate(-28deg) scaleY(0.46)', 'rotate(332deg) scaleY(0.46)'],
      ['rotate(36deg) scaleY(0.55)', 'rotate(396deg) scaleY(0.55)'],
  ]);
});
