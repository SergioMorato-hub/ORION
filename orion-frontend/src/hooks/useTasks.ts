import { useDb } from './useDb';

export const useTasks = () => useDb().tasks;