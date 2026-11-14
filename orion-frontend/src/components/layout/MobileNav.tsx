import { NavLink } from 'react-router-dom';
import { BarChart3, CalendarDays, FolderKanban, Inbox, LayoutDashboard, Landmark, ListChecks, Plus, Repeat, Settings, Target } from 'lucide-react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { MoreMenu } from './MoreMenu';

const link = ({ isActive }: { isActive: boolean }) =>
  cn(
    'mobile-nav__item',
    isActive && 'is-active',
  );

export function MobileNav({ onAdd }: { onAdd: () => void }) {
  return createPortal(
    <nav aria-label="Navegación principal" className="mobile-nav fixed z-50 md:hidden">
      <NavLink to="/" end aria-label="Control" title="Control" className={link}>
        <LayoutDashboard size={19} aria-hidden="true" />
        <span>Control</span>
      </NavLink>
      <NavLink to="/calendario" aria-label="Agenda" title="Agenda" className={link}>
        <CalendarDays size={19} aria-hidden="true" />
        <span>Agenda</span>
      </NavLink>
      <NavLink to="/tareas" aria-label="Tareas" title="Tareas" className={link}>
        <ListChecks size={19} aria-hidden="true" />
        <span>Tareas</span>
      </NavLink>
      <NavLink to="/habitos" aria-label="Hábitos" title="Hábitos" className={link}>
        <Repeat size={19} aria-hidden="true" />
        <span>Hábitos</span>
      </NavLink>
      <NavLink to="/proyectos" aria-label="Proyectos" title="Proyectos" className={link}>
        <FolderKanban size={19} aria-hidden="true" />
        <span aria-hidden="true">Proy.</span>
      </NavLink>
      <button
        type="button"
        onClick={onAdd}
        aria-label="Añadir"
        title="Añadir"
        className="mobile-nav__item mobile-nav__add"
      >
        <Plus size={21} aria-hidden="true" />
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