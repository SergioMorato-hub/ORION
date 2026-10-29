import { NavLink } from 'react-router-dom';
import { BarChart3, CalendarDays, FolderKanban, Inbox, LayoutDashboard, Landmark, ListChecks, Plus, Repeat, Settings, Target } from 'lucide-react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { MoreMenu } from './MoreMenu';

const link = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex min-w-0 min-h-12 flex-col items-center justify-center gap-1 px-0 text-center text-[10px] font-medium leading-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
    isActive ? 'text-[var(--accent)]' : 'text-[var(--text-dim)]',
  );

export function MobileNav({ onAdd }: { onAdd: () => void }) {
  return createPortal(
    <nav aria-label="Navegación principal" className="surface-elevated fixed inset-x-0 bottom-0 z-30 grid grid-cols-7 items-center rounded-none border-x-0 border-b-0 px-1 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2 md:hidden">
      <NavLink to="/" end className={link}>
        <LayoutDashboard size={20} />
        <span className="max-w-full break-words">Control</span>
      </NavLink>
      <NavLink to="/calendario" className={link}>
        <CalendarDays size={20} />
        <span className="max-w-full break-words">Agenda</span>
      </NavLink>
      <NavLink to="/tareas" className={link}>
        <ListChecks size={20} />
        <span className="max-w-full break-words">Tareas</span>
      </NavLink>
      <NavLink to="/habitos" className={link}>
        <Repeat size={20} />
        <span className="max-w-full break-words">Hábitos</span>
      </NavLink>
      <NavLink to="/proyectos" className={link}>
        <FolderKanban size={20} />
        <span className="max-w-full break-words">Proyectos</span>
      </NavLink>
      <button
        type="button"
        onClick={onAdd}
        aria-label="Añadir"
        className="mx-auto grid h-10 w-10 place-items-center rounded-xl border border-[var(--accent-glow)] bg-[var(--accent-dim)] text-[var(--accent)] transition active:scale-95"
      >
        <Plus size={22} />
      </button>
      <MoreMenu
        mobile
        items={[
          { to: '/inbox', label: 'Bandeja', icon: Inbox },
          { to: '/finanzas', label: 'Finanzas', icon: Landmark },
          { to: '/estadisticas', label: 'Estadísticas', icon: BarChart3 },
          { to: '/objetivos', label: 'Objetivos', icon: Target },
          { to: '/ajustes', label: 'Ajustes', icon: Settings },
        ]}
      />
    </nav>,
    document.body,
  );
}