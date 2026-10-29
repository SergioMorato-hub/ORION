import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Plus, Search, Sparkles, UserRound } from 'lucide-react';
import { NavLink } from 'react-router-dom';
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
import { OrionCore } from '../common/OrionCore';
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
  const [now, setNow] = useState(() => new Date());
  const [systemStatus, setSystemStatus] = useState<{ ready: boolean | null; message: string | null }>({
    ready: null,
    message: null,
  });
  const { mode, setMode } = useTheme();
  const { user } = useAuth();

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
    <ShellContext.Provider value={{ openNewTask }}>
      <div className="orion-atmosphere min-h-dvh antialiased">
        <div className="atmosphere-grain" aria-hidden="true" />

        <div>
          <header className="surface-elevated sticky top-0 z-30 flex min-h-[64px] items-center justify-between gap-2 rounded-none border-x-0 border-t-0 px-3 py-2 sm:px-4 md:gap-3 md:px-6">
            <div className="flex items-center gap-2.5 md:hidden">
              <div className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--accent-dim)] text-[var(--accent)]">
                <OrionCore size={28} />
              </div>
              <span className="font-semibold tracking-[0.16em]">ORION</span>
            </div>
            <Sidebar />
            <div className="hidden min-w-0 items-baseline gap-3 xl:flex">
              <p className="font-mono text-lg tabular-nums tracking-wide">{time}</p>
              <p className="truncate text-[13px] capitalize text-[var(--text-dim)]">{date}</p>
            </div>
            <div className="flex items-center gap-1 sm:gap-2">
              <div
                role="status"
                aria-live="polite"
                title={systemStatus.message ?? undefined}
                className={`hidden shrink-0 items-center gap-2 text-xs xl:flex ${
                  systemStatus.ready === true
                    ? 'text-[var(--ok)]'
                    : systemStatus.ready === false
                      ? 'text-[var(--warn)]'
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
              <button
                type="button"
                onClick={() => setAssistantOpen((open) => !open)}
                aria-label="Hablar con Pepper"
                title="Hablar con Pepper"
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--accent)] transition hover:bg-[var(--accent-dim)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:h-9 sm:w-9"
              >
                <Sparkles size={17} />
              </button>
              <button
                type="button"
                onClick={openSearch}
                aria-label="Buscar (Ctrl/Cmd + K)"
                title="Buscar (Ctrl/Cmd + K)"
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--text-dim)] transition hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:h-9 sm:w-9"
              >
                <Search size={17} />
              </button>
              <NavLink
                to="/ajustes"
                aria-label="Cuenta y ajustes"
                title="Cuenta y ajustes"
                className="hidden h-9 w-9 place-items-center rounded-lg text-[var(--text-dim)] transition hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] md:grid"
              >
                <UserRound size={17} />
              </NavLink>
              <div className="hidden md:block">
                <ThemeSwitcher mode={mode} onChange={setMode} />
              </div>
              <div className="md:hidden">
                <ThemeSwitcher mode={mode} onChange={setMode} />
              </div>
              <button type="button" onClick={openNewTask} className="btn-primary hidden lg:inline-flex">
                <Plus size={16} />
                Añadir
              </button>
            </div>
          </header>

          <main className="mx-auto min-w-0 w-full max-w-[1500px] px-4 pb-28 pt-4 md:px-8 md:pb-12 md:pt-6">{children}</main>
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
  );
}