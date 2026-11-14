import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage } from './DashboardPage';

const mocks = vi.hoisted(() => ({
  dashboardLayout: vi.fn(),
  saveDashboardLayout: vi.fn(),
  listCalendarEvents: vi.fn(),
  workspaceSyncState: 'ready' as 'loading' | 'ready' | 'error',
}));

vi.mock('../components/layout/AppShell', () => ({
  useOpenNewTask: () => vi.fn(),
}));

vi.mock('../components/assistant/PepperConversationProvider', () => ({
  usePepperConversation: () => ({
    messages: [],
    conversationId: null,
    busy: false,
    loadingHistory: false,
    error: null,
    connectionLost: false,
    retryRequest: null,
    lastAssistantResponse: null,
    elapsedSeconds: 0,
    status: 'En reposo',
    coreState: 'idle',
    send: vi.fn().mockResolvedValue(undefined),
    resetConversation: vi.fn(),
  }),
}));

vi.mock('../hooks/useDb', () => ({
  useDb: () => ({ projects: [], habits: [], goals: [], habitLogs: [] }),
}));

vi.mock('../hooks/useTasks', () => ({
  useTasks: () => [],
}));

vi.mock('../hooks/useWorkspaceSyncState', () => ({
  useWorkspaceSyncState: () => mocks.workspaceSyncState,
}));

vi.mock('../app/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1', name: 'Test User', timezone: 'UTC' } }),
}));

vi.mock('../services/authApi', async () => {
  const actual = await vi.importActual<typeof import('../services/authApi')>('../services/authApi');
  return {
    ...actual,
    authApi: {
      ...actual.authApi,
      dashboardLayout: mocks.dashboardLayout,
      saveDashboardLayout: mocks.saveDashboardLayout,
      listCalendarEvents: mocks.listCalendarEvents,
    },
  };
});

const defaultLayout = {
  order: ['agenda', 'pepper', 'habits', 'tasks', 'projects', 'priorities', 'weekly'],
  sizes: { agenda: 'normal', habits: 'normal', pepper: 'normal', priorities: 'normal', tasks: 'normal', projects: 'normal', weekly: 'normal' },
  iosStyle: false,
};

function renderDashboard() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe('DashboardPage', () => {
  beforeEach(() => {
    mocks.workspaceSyncState = 'ready';
    mocks.dashboardLayout.mockResolvedValue(defaultLayout);
    mocks.saveDashboardLayout.mockImplementation(async (layout: unknown) => layout);
    mocks.listCalendarEvents.mockResolvedValue([]);
  });

  it('shows clear empty states for the agenda and pulse', async () => {
    renderDashboard();

    expect(await screen.findByText('Agenda despejada')).toBeInTheDocument();
    expect(screen.getByText(/Aún no hay datos para calcular el pulso/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Tareas: 0/0' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Hábitos: 0/0' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Objetivos: 0%' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Alertas: 0/0' })).toBeInTheDocument();
  });

  it('shows loading states while dashboard data is being fetched', () => {
    mocks.workspaceSyncState = 'loading';
    mocks.listCalendarEvents.mockReturnValue(new Promise(() => undefined));
    mocks.dashboardLayout.mockReturnValue(new Promise(() => undefined));
    renderDashboard();

    expect(screen.getAllByRole('status').some((status) => /Cargando (agenda|datos reales)/i.test(status.textContent ?? ''))).toBe(true);
    expect(screen.queryByText('Agenda despejada')).not.toBeInTheDocument();
    expect(screen.queryByText(/Aún no hay datos para calcular el pulso/i)).not.toBeInTheDocument();
  });

  it('renders actual calendar events in the vertical agenda', async () => {
    const startAt = new Date(Date.now() + 60 * 60 * 1_000).toISOString();
    const endAt = new Date(Date.now() + 2 * 60 * 60 * 1_000).toISOString();
    mocks.listCalendarEvents.mockResolvedValue([{
      id: 'event-1',
      calendarId: 'calendar-1',
      title: 'Revisión de proyecto',
      startAt,
      endAt,
      allDay: false,
    }]);

    renderDashboard();

    expect(await screen.findByText('Revisión de proyecto')).toBeInTheDocument();
    expect(screen.getByLabelText(/Agenda vertical de hoy/i)).toBeInTheDocument();
    expect(mocks.listCalendarEvents).toHaveBeenCalledWith(expect.any(String), expect.any(String));
  });

  it('shows a saved layout until the user confirms restoring defaults', async () => {
    const savedLayout = {
      ...defaultLayout,
      order: ['weekly', 'pepper', 'agenda', 'habits', 'tasks', 'projects', 'priorities'],
    };
    mocks.dashboardLayout.mockResolvedValue(savedLayout);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { container } = renderDashboard();

    await waitFor(() => {
      expect(container.querySelector('.dashboard-grid > [data-widget-id="weekly"]')).toBeInTheDocument();
    });
    expect(container.querySelector('.dashboard-grid')?.firstElementChild).toHaveAttribute('data-widget-id', 'weekly');
    expect(mocks.saveDashboardLayout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Personalizar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restablecer disposición' }));

    await waitFor(() => expect(mocks.saveDashboardLayout).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledWith('¿Restablecer la disposición por defecto?');
    expect(mocks.saveDashboardLayout.mock.calls[0]?.[0]).toMatchObject(defaultLayout);
  });

  it('surfaces an event loading error without presenting it as an empty agenda', async () => {
    mocks.listCalendarEvents.mockRejectedValue(new Error('Calendario no disponible'));
    renderDashboard();

    expect(await screen.findByRole('alert')).toHaveTextContent('Calendario no disponible');
    expect(screen.getByText('Sin tareas locales')).toBeInTheDocument();
  });
});
