import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Plus, Search, Sparkles, UserRound } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTheme } from '../../hooks/useTheme';
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts';
import { useAuth } from '../../app/AuthProvider';
import { ApiError, authApi } from '../../services/authApi';
import { Sidebar } from './Sidebar';
import { MobileNav } from './MobileNav';
import { ThemeSwitcher } from './ThemeSwitcher';
import { Toaster } from '../common/Toaster';
import { QuickAdd } from '../search/QuickAdd';
import { CommandPalette } from '../search/CommandPalette';
import { HabitForm } from '../habits/HabitForm';
import { ProjectForm } from '../projects/ProjectForm';
import { GoalForm } from '../goals/GoalForm';
import { WorkspaceSync } from '../common/WorkspaceSync';
import { AssistantChat } from '../assistant/AssistantChat';
import { PepperConversationProvider } from '../assistant/PepperConversationProvider';
import { OrionCore } from '../common/OrionCore';
import { Starfield } from '../common/Starfield';
import { TaskForm } from '../tasks/TaskForm';

type CreateKind = 'habit' | 'project' | 'goal';

const ShellContext = createContext<{ openNewTask: () => void }>({ openNewTask: () => {} });
export const useOpenNewTask = () => useContext(ShellContext).openNewTask;

export function AppShell({ children }: { children: ReactNode }) {
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [taskFormOpen, setTaskFormOpen] = useState(false);
  const [createKind, setCreateKind] = useState<CreateKind | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [entryActive, setEntryActive] = useState(() => sessionStorage.getItem('orion:dashboard-entry-seen') !== '1');
  const [now, setNow] = useState(() => new Date());
  const [systemStatus, setSystemStatus] = useState<{ ready: boolean | null; message: string | null }>({
    ready: null,
    message: null,
  });
  const { mode, setMode } = useTheme();
  const { user } = useAuth();
  const location = useLocation();

  useEffect(() => {
    if (!entryActive) return;
    sessionStorage.setItem('orion:dashboard-entry-seen', '1');
    const timer = window.setTimeout(() => setEntryActive(false), 2_700);
    return () => window.clearTimeout(timer);
  }, [entryActive]);

  const openNewTask = useCallback(() => setQuickAddOpen(true), []);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  useKeyboardShortcuts({ onNewTask: openNewTask, onSearch: openSearch });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let mounted = true;
    const checkReadiness = async () => {
      try {
        await authApi.readiness();
        if (mounted) setSystemStatus({ ready: true, message: null });
      } catch (reason) {
        if (mounted) {
          setSystemStatus({
            ready: false,
            message: reason instanceof ApiError ? reason.message : 'No se pudo comprobar el estado del servidor.',
          });
        }
      }
    };
    void checkReadiness();
    const timer = window.setInterval(() => void checkReadiness(), 30_000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);

  const date = new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: user?.timezone || undefined,
  }).format(now);
  const time = new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: user?.timezone || undefined,
  }).format(now);

  return (
    <PepperConversationProvider>
      <ShellContext.Provider value={{ openNewTask }}>
      <div className={`orion-atmosphere min-h-dvh antialiased ${entryActive ? 'is-entering' : ''}`}>
        <Starfield />
        <div className="constellation-overlay" aria-hidden="true">
          <svg viewBox="0 0 640 220" preserveAspectRatio="xMidYMid meet">
            <path d="M52 142 L176 102 L276 120 L358 52 L470 82 L587 46" />
            <path d="M52 142 L278 170 L358 52 L470 82 L540 168" />
            <path d="M278 170 L470 82" />
            <circle cx="52" cy="142" r="3.2" className="orion-star warn" />
            <circle cx="358" cy="52" r="3.5" className="orion-star acc" />
            <circle cx="470" cy="82" r="3.5" className="orion-star acc" />
            <circle cx="278" cy="170" r="2.8" className="orion-star glow" />
            <circle cx="176" cy="102" r="2.3" className="orion-star" />
            <circle cx="276" cy="120" r="2.3" className="orion-star" />
            <circle cx="587" cy="46" r="2.3" className="orion-star" />
            <circle cx="540" cy="168" r="2.3" className="orion-star" />
          </svg>
        </div>
        <div className="atmosphere-grain" aria-hidden="true" />

        <div>
          <header className="app-header surface-elevated sticky top-0 z-30">
            <div className="app-header__mobile-brand md:hidden">
              <div className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--accent-dim)] text-[var(--accent)]">
                <OrionCore size={28} />
              </div>
              <span className="font-semibold tracking-[0.16em]">ORION</span>
            </div>
            <Sidebar />
            <div className="app-header__telemetry hidden xl:flex">
              <div className="app-header__clock">
                <p className="font-mono text-sm tabular-nums tracking-wide">{time}</p>
                <p className="truncate text-xs capitalize text-[var(--text-dim)]">{date}</p>
              </div>
              <div
                role="status"
                aria-live="polite"
                title={systemStatus.message ?? undefined}
                className={`app-header__system-status ${
                  systemStatus.ready === true
                    ? 'text-[var(--ok)]'
                    : systemStatus.ready === false
                      ? 'text-[var(--warn-text)]'
                      : 'text-[var(--text-dim)]'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${
                  systemStatus.ready === true
                    ? 'bg-[var(--ok)]'
                    : systemStatus.ready === false
                      ? 'bg-[var(--warn)]'
                      : 'animate-pulse bg-[var(--text-faint)]'
                }`} />
                {systemStatus.ready === true
                  ? 'Sistema en línea'
                  : systemStatus.ready === false
                    ? 'Sistema no disponible'
                    : 'Conectando…'}
              </div>
            </div>
            <div className="app-header__actions">
              <button
                type="button"
                onClick={() => setAssistantOpen((open) => !open)}
                aria-label="Hablar con Pepper"
                title="Hablar con Pepper"
                className="app-header__icon app-header__assistant"
              >
                <Sparkles size={17} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={openSearch}
                aria-label="Buscar (Ctrl/Cmd + K)"
                title="Buscar (Ctrl/Cmd + K)"
                className="app-header__icon"
              >
                <Search size={17} aria-hidden="true" />
              </button>
              <NavLink
                to="/ajustes"
                aria-label="Cuenta y ajustes"
                title="Cuenta y ajustes"
                className={({ isActive }) => `app-header__icon app-header__account ${isActive ? 'is-active' : ''}`}
              >
                <UserRound size={17} aria-hidden="true" />
              </NavLink>
              <div className="app-header__theme">
                <ThemeSwitcher mode={mode} onChange={setMode} />
              </div>
              <button type="button" onClick={openNewTask} className="app-header__add hidden lg:inline-flex">
                <Plus size={16} aria-hidden="true" />
                Añadir
              </button>
            </div>
          </header>

          <main key={location.pathname} className="app-main mx-auto min-w-0 w-full max-w-[1500px] px-4 pt-4 md:px-8 md:pt-6">
            <div className="route-enter">{children}</div>
          </main>
        </div>

        <MobileNav onAdd={openNewTask} />
        <WorkspaceSync />
        {assistantOpen && <AssistantChat onClose={() => setAssistantOpen(false)} />}

        {quickAddOpen && (
          <QuickAdd
            onClose={() => setQuickAddOpen(false)}
            onSelectDetails={() => {
              setQuickAddOpen(false);
              setTaskFormOpen(true);
            }}
            onSelectKind={(kind) => {
              setQuickAddOpen(false);
              setCreateKind(kind);
            }}
          />
        )}
        {taskFormOpen && <TaskForm onClose={() => setTaskFormOpen(false)} />}
        {createKind === 'habit' && <HabitForm onClose={() => setCreateKind(null)} />}
        {createKind === 'project' && <ProjectForm onClose={() => setCreateKind(null)} />}
        {createKind === 'goal' && <GoalForm onClose={() => setCreateKind(null)} />}
        {searchOpen && <CommandPalette onClose={() => setSearchOpen(false)} />}

        <Toaster />
      </div>
      </ShellContext.Provider>
    </PepperConversationProvider>
  );
}