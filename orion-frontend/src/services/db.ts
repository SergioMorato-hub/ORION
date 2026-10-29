import { loadDb, saveDb, type Database } from './storage';

let db: Database = loadDb();
let activeStorageKey = 'momentum:v1';
const listeners = new Set<() => void>();

export const dbStore = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => db,
};

export const getDb = () => db;

export function activateUser(userId: string, name: string) {
  activeStorageKey = `momentum:v1:user:${userId}`;
  db = loadDb(activeStorageKey, name);
  listeners.forEach((listener) => listener());
}

export function clearActiveUser() {
  activeStorageKey = 'momentum:v1:logged-out';
  db = loadDb(activeStorageKey, '');
  listeners.forEach((listener) => listener());
}

export function commit(next: Database) {
  db = next;
  saveDb(db, activeStorageKey);
  listeners.forEach((listener) => listener());
}

export function setUserName(name: string) {
  commit({ ...db, user: { name } });
}

export function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}