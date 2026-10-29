import { useSyncExternalStore } from 'react';
import { dbStore } from '../services/db';

export const useDb = () => useSyncExternalStore(dbStore.subscribe, dbStore.getSnapshot);