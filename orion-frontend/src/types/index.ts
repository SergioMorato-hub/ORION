export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'in_progress' | 'completed' | 'archived';
export type HabitFrequency = 'daily' | 'weekly';
export type ProjectStatus = 'active' | 'paused' | 'done';

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  color: string;
  status: ProjectStatus;
  createdAt: string;
}

export interface NewTaskInput {
  title: string;
  description: string | null;
  dueDate: string | null;
  dueTime: string | null;
  dueEndTime: string | null;
  priority: Priority;
  projectId: string | null;
  tags: string[];
  estimateMin: number | null;
  subtasks: Subtask[];
}

export interface Task extends NewTaskInput {
  id: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface Habit {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  frequency: HabitFrequency;
  target: number; // veces por semana (weekly) o 1 (daily)
  reminderTime: string | null;
  startDate: string;
  createdAt: string;
}

export interface HabitLog {
  habitId: string;
  date: string; // YYYY-MM-DD
}

export interface Goal {
  id: string;
  title: string;
  unit: string;
  target: number;
  current: number;
  linkedHabitId: string | null; // si existe, el progreso se calcula desde los registros del hábito
  deadline: string | null;
  color: string;
  createdAt: string;
}