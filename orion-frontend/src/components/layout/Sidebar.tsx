import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  CalendarDays,
  FolderKanban,
  Landmark,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Repeat,
  Target,
  type LucideIcon,
} from 'lucide-react';
import { OrionCore } from '../common/OrionCore';
import { MoreMenu } from './MoreMenu';

const ITEMS: { to: string; label: string; icon: LucideIcon; end?: boolean }[] = [
  { to: '/', label: 'Control', icon: LayoutDashboard, end: true },
  { to: '/calendario', label: 'Agenda', icon: CalendarDays },
  { to: '/tareas', label: 'Tareas', icon: ListChecks },
  { to: '/habitos', label: 'Hábitos', icon: Repeat },
  { to: '/proyectos', label: 'Proyectos', icon: FolderKanban },
  { to: '/objetivos', label: 'Objetivos', icon: Target },
];

const MORE_ITEMS: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/inbox', label: 'Bandeja', icon: Inbox },
  { to: '/finanzas', label: 'Finanzas', icon: Landmark },
  { to: '/estadisticas', label: 'Estadísticas', icon: BarChart3 },
];

export function Sidebar() {
  return (
    <nav aria-label="Navegación principal" className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain md:flex">
      <NavLink to="/" end aria-label="ORION, centro de control" className="mr-3 flex shrink-0 items-center gap-2 rounded-lg px-1 py-1 text-[13px] font-semibold tracking-[0.14em] text-[var(--text)]">
        <OrionCore size={30} />
        ORION
      </NavLink>
      <div className="flex min-w-max items-center gap-0.5">
        {ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            aria-label={label}
            title={label}
            className={({ isActive }) =>
              `inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                isActive
                  ? 'bg-[var(--accent-dim)] text-[var(--accent)]'
                  : 'text-[var(--text-dim)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
              }`
            }
          >
            <Icon size={14} />
            <span className="hidden 2xl:inline">{label}</span>
          </NavLink>
        ))}
        <MoreMenu items={MORE_ITEMS} />
      </div>
    </nav>
  );
}
