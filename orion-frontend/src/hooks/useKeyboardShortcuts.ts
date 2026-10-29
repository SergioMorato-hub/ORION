import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

interface Options {
  onNewTask: () => void;
  onSearch: () => void;
}

const ROUTES: Record<string, string> = {
  d: '/',
  i: '/inbox',
  t: '/tareas',
  h: '/habitos',
  o: '/objetivos',
  e: '/estadisticas',
  p: '/proyectos',
  c: '/calendario',
};

export function useKeyboardShortcuts({ onNewTask, onSearch }: Options) {
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onSearch();
        return;
      }

      const el = e.target as HTMLElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable;
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === '/') {
        e.preventDefault();
        onSearch();
      } else if (key === 'n') {
        onNewTask();
      } else if (ROUTES[key]) {
        navigate(ROUTES[key]);
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, onNewTask, onSearch]);
}