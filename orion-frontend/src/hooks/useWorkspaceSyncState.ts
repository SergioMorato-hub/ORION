import { useSyncExternalStore } from 'react';
import { workspaceSyncStore } from '../services/db';

export const useWorkspaceSyncState = () =>
  useSyncExternalStore(workspaceSyncStore.subscribe, workspaceSyncStore.getSnapshot);
