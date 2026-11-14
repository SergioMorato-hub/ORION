import { loadDb } from './storage';

describe('storage branding migration', () => {
  beforeEach(() => localStorage.clear());

  it('moves the previous shared workspace data to the ORION key', () => {
    const previousData = {
      user: { name: 'Sergio' },
      projects: [{ id: 'project-1', name: 'ORION' }],
      tasks: [{ id: 'task-1', title: 'Keep this task' }],
      habits: [],
      habitLogs: [],
      goals: [],
    };
    localStorage.setItem('momentum:v1', JSON.stringify(previousData));

    const database = loadDb();

    expect(database.tasks.map(({ id }) => id)).toEqual(['task-1']);
    expect(database.projects.map(({ id }) => id)).toEqual(['project-1']);
    expect(localStorage.getItem('orion:v1')).toBeTruthy();
  });

  it('migrates user-specific workspaces without merging users', () => {
    localStorage.setItem('momentum:v1:user:user-1', JSON.stringify({
      user: { name: 'Sergio' },
      projects: [],
      tasks: [{ id: 'private-task', title: 'User one task' }],
      habits: [],
      habitLogs: [],
      goals: [],
    }));

    const database = loadDb('orion:v1:user:user-1');

    expect(database.tasks.map(({ id }) => id)).toEqual(['private-task']);
    expect(localStorage.getItem('orion:v1:user:user-1')).toBeTruthy();
    expect(localStorage.getItem('orion:v1:user:user-2')).toBeNull();
  });
});
