import { useSyncExternalStore } from 'react';

export interface Toast {
  id: string;
  message: string;
  tone: 'success' | 'info' | 'error';
}

let toasts: Toast[] = [];
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const emit = () => listeners.forEach((l) => l());

export function dismissToast(id: string) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function toast(message: string, tone: Toast['tone'] = 'success') {
  const id = Math.random().toString(36).slice(2);
  toasts = [...toasts, { id, message, tone }];
  emit();
  setTimeout(() => dismissToast(id), 3200);
}

export function observeMutation(operation: Promise<unknown>) {
  void operation.catch(() => undefined);
}

export function useToasts() {
  return useSyncExternalStore(subscribe, () => toasts);
}