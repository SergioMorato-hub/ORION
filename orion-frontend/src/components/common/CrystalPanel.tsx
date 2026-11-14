import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

interface CrystalPanelProps {
  children: ReactNode;
  title?: string;
  className?: string;
  headerAction?: ReactNode;
  as?: 'section' | 'div';
}

export function CrystalPanel({ children, title, className, headerAction, as: Component = 'section' }: CrystalPanelProps) {
  return (
    <Component className={cn('crystal-panel', className)}>
      {(title || headerAction) && (
        <header className="crystal-panel__header">
          {title && <span className="panel-title">{title}</span>}
          {headerAction}
        </header>
      )}
      {children}
    </Component>
  );
}
