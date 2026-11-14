import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useLocation } from 'react-router-dom';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';

type MoreMenuItem = { to: string; label: string; icon: LucideIcon };
type MenuPosition = { top: number; left: number };

export function MoreMenu({ items, mobile = false }: { items: MoreMenuItem[]; mobile?: boolean }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const { pathname } = useLocation();
  const itemActive = items.some(({ to }) => pathname === to || pathname.startsWith(`${to}/`));
  const menuHeight = items.length * 44 + 16;

  function updatePosition() {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const bounds = trigger.getBoundingClientRect();
    const menuWidth = 208;
    const left = Math.max(8, Math.min(bounds.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top = mobile
      ? Math.max(8, bounds.top - menuHeight - 8)
      : Math.min(bounds.bottom + 8, window.innerHeight - menuHeight - 8);
    setPosition({ top, left });
  }

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    if (open) {
      setOpen(false);
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const menuWidth = 208;
    const left = Math.max(8, Math.min(bounds.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top = mobile
      ? Math.max(8, bounds.top - menuHeight - 8)
      : Math.min(bounds.bottom + 8, window.innerHeight - menuHeight - 8);
    setPosition({ top, left });
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (triggerRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, menuHeight, mobile]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Más"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title="Más opciones"
        onClick={toggle}
        className={mobile
          ? `mobile-nav__item ${open || itemActive ? 'is-active' : ''}`
          : `app-nav__more ${open || itemActive ? 'is-active' : ''}`}
      >
        <MoreHorizontal size={mobile ? 20 : 14} />
        <span className={mobile ? '' : 'app-nav__more-label'}>Más</span>
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Más opciones"
          className="surface-elevated more-menu fixed z-[60] w-52 p-2"
          style={{ top: position.top, left: position.left }}
        >
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              role="menuitem"
              title={label}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `more-menu__item ${isActive ? 'is-active' : ''}`
              }
            >
              <Icon size={16} />
              {label}
            </NavLink>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
