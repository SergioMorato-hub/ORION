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
];

const MORE_ITEMS: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/inbox', label: 'Bandeja', icon: Inbox },
  { to: '/finanzas', label: 'Finanzas', icon: Landmark },
  { to: '/estadisticas', label: 'Estadísticas', icon: BarChart3 },
  { to: '/objetivos', label: 'Objetivos', icon: Target },
];

export function Sidebar() {
  return (
    <nav aria-label="Navegación principal" className="app-sidebar hidden min-w-0 flex-1 items-center gap-2 md:flex">
      <NavLink to="/" end aria-label="ORION, centro de control" title="ORION · Control" className="app-brand">
        <OrionCore size={30} />
        ORION
      </NavLink>
      <div className="app-nav__links">
        {ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            aria-label={label}
            title={label}
            className={({ isActive }) =>
              `app-nav__link ${isActive ? 'is-active' : ''}`
            }
          >
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
        <MoreMenu items={MORE_ITEMS} />
      </div>
    </nav>
  );
}
