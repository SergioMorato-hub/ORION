import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { NavLink } from 'react-router-dom';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';

type MoreMenuItem = { to: string; label: string; icon: LucideIcon };
type MenuPosition = { top: number; left: number };

export function MoreMenu({ items, mobile = false }: { items: MoreMenuItem[]; mobile?: boolean }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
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
          ? `flex min-w-0 min-h-12 flex-col items-center justify-center gap-1 px-0 text-center text-[10px] font-medium leading-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${open ? 'text-[var(--accent)]' : 'text-[var(--text-dim)]'}`
          : `inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${open ? 'bg-[var(--accent-dim)] text-[var(--accent)]' : 'text-[var(--text-dim)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'}`}
      >
        <MoreHorizontal size={mobile ? 20 : 14} />
        <span className={mobile ? '' : 'hidden 2xl:inline'}>Más</span>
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
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${
                  isActive ? 'bg-[var(--accent-dim)] text-[var(--accent)]' : 'text-[var(--text-dim)] hover:bg-[var(--surface-hover)]'
                }`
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
