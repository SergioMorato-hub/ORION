export interface AuthUser {
  id: string;
  email: string;
  name: string;
  timezone: string;
  locale: string;
  avatar?: string | null;
  status?: string;
  createdAt?: string;
  lastLoginAt?: string | null;
}

export interface TelegramStatus {
  linked: boolean;
  username: string | null;
  linkedAt: string | null;
  pendingCodeExpiresAt: string | null;
  configured: boolean;
  botUsername: string;
  botUrl: string;
}

export interface TelegramLinkCode {
  code: string;
  command: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface WorkspaceSnapshot {
  tasks: RemoteTask[];
  projects: Array<{
    id: string;
    name: string;
    description: string | null;
    color: string | null;
    status: 'active' | 'paused' | 'archived';
    createdAt: string;
  }>;
  habits: Array<{
    id: string;
    name: string;
    description: string | null;
    frequency: string;
    target: number | null;
    preferredTime: string | null;
    icon: string;
    color: string;
    startDate: string;
    createdAt: string;
    logs: Array<{ date: string }>;
  }>;
  goals: Array<{
    id: string;
    title: string;
    unit: string | null;
    targetValue: number | null;
    currentValue: number | null;
    deadline: string | null;
    color: string;
    createdAt: string;
    links: Array<{ habitId: string | null; taskId?: string | null }>;
  }>;
}

export interface RemoteTask {
  id: string;
  title: string;
  description: string | null;
  status: 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'ARCHIVED';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  dueAt: string | null;
  endAt: string | null;
  estimatedDuration: number | null;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  tags: string[];
  subtasks: Array<{ id: string; title: string; done: boolean }>;
}

export interface CalendarResource {
  id: string;
  userId: string;
  provider: 'internal' | 'google' | 'outlook' | 'apple';
  name: string;
}

export interface CalendarEventResource {
  id: string;
  calendarId: string;
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  description?: string | null;
  location?: string | null;
  importSourceId?: string | null;
}

export type CalendarEventUpdate = Partial<Pick<
  CalendarEventResource,
  'title' | 'startAt' | 'endAt' | 'allDay' | 'description' | 'location'
>>;

export interface CalendarConflictResource {
  first: {
    id: string;
    title: string;
    startAt: string;
    endAt: string;
    kind: 'task' | 'event';
  };
  second: {
    id: string;
    title: string;
    startAt: string;
    endAt: string;
    kind: 'task' | 'event';
  };
}

export interface IcsImportIssue {
  externalUid: string | null;
  reason: string;
}

export interface IcsEventPreview {
  externalUid: string;
  recurrenceKey: string;
  recurrenceId: string | null;
  sequence: number;
  lastModified: string | null;
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  rrule: string | null;
  status: 'confirmed' | 'cancelled';
  contentHash: string;
}

export interface IcsImportSummary {
  created: number;
  updated: number;
  unchanged: number;
  stale: number;
  disappeared: number;
  possibleDuplicates: number;
}

export interface IcsImportPreview {
  source: { name: string; calendarName: string };
  range: { from: string; to: string; timezone: string };
  errors: IcsImportIssue[];
  warnings: IcsImportIssue[];
  summary: IcsImportSummary;
  eventsToCreate: IcsEventPreview[];
  eventsToUpdate: IcsEventPreview[];
  unchanged: IcsEventPreview[];
  stale: IcsEventPreview[];
  disappeared: IcsEventPreview[];
  possibleDuplicates: Array<{ incomingUid: string; existingEventId: string; title: string }>;
  localEditConflicts: Array<{ externalUid: string; recurrenceKey: string; fields: string[] }>;
}

export interface IcsImportResult {
  importSourceId: string;
  summary: IcsImportSummary;
  localEditConflicts: Array<{ externalUid: string; recurrenceKey: string; fields: string[] }>;
}

export interface IcsUndoResult {
  removed: number;
  restored: number;
  skipped: number;
  skippedEventIds: string[];
}

export type RecurringTaskInput = {
  idempotencyKey?: string;
  title: string;
  description?: string;
  projectId?: string;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  startDate: string;
  endDate: string;
  weekdays: Array<'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'>;
  startTime: string;
  endTime: string;
};

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

interface Envelope<T> {
  success: true;
  data: T;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

export type AssistantPreferenceKey =
  | 'assistant.response_style'
  | 'assistant.default_task_duration'
  | 'assistant.preferred_workout_time'
  | 'assistant.prefers_morning_work';
export type AssistantPreferenceValue = string | number | boolean;
export type AssistantPreference = {
  key: AssistantPreferenceKey;
  value: AssistantPreferenceValue;
  updatedAt: string;
};
export type AssistantRecommendation = {
  kind: 'overdue_task' | 'today_task' | 'high_priority_task';
  title: string;
  reason: string;
  source: 'persisted';
};
export type DashboardWidgetId = 'agenda' | 'habits' | 'pepper' | 'priorities' | 'tasks' | 'projects' | 'weekly';
export type DashboardLayout = {
  order: DashboardWidgetId[];
  sizes: Record<DashboardWidgetId, 'normal' | 'wide'>;
  iosStyle: boolean;
};

const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
const TOKEN_KEY = 'orion:auth:v1';
const LEGACY_TOKEN_KEY = 'momentum:auth:v1';
let currentTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function getTokens(): Tokens | null {
  try {
    let raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) {
      raw = localStorage.getItem(LEGACY_TOKEN_KEY);
      if (raw) {
        localStorage.setItem(TOKEN_KEY, raw);
        localStorage.removeItem(LEGACY_TOKEN_KEY);
      }
    }
    if (!raw) return null;
    const tokens: unknown = JSON.parse(raw);
    if (
      typeof tokens === 'object' &&
      tokens !== null &&
      'accessToken' in tokens &&
      typeof tokens.accessToken === 'string' &&
      'refreshToken' in tokens &&
      typeof tokens.refreshToken === 'string'
    ) {
      return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
    }
  } catch {
    clearTokens();
  }
  return null;
}

function saveTokens(tokens: Tokens) {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
}

export function clearTokens() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(LEGACY_TOKEN_KEY);
}

function errorMessage(body: unknown, fallback: string): string {
  if (typeof body !== 'object' || body === null || !('error' in body)) return fallback;
  const error = body.error;
  return typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
    ? error.message
    : fallback;
}

async function renewTokens(): Promise<boolean> {
  const current = getTokens();
  if (!current) return false;

  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current.refreshToken }),
    });
  } catch {
    throw new ApiError('No se pudo conectar con el servidor.', 0);
  }

  if (!response.ok) {
    clearTokens();
    return false;
  }

  const result = (await response.json()) as Envelope<Tokens>;
  saveTokens(result.data);
  return true;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: { authenticated?: boolean; retry?: boolean } = {},
): Promise<T> {
  const authenticated = options.authenticated ?? true;
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (authenticated) {
    const tokens = getTokens();
    if (tokens) headers.set('Authorization', `Bearer ${tokens.accessToken}`);
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError('No se pudo conectar con el servidor.', 0);
  }

  if (response.status === 401 && authenticated && options.retry !== false && getTokens()) {
    if (await renewTokens()) return request<T>(path, init, { ...options, retry: false });
    clearTokens();
    throw new ApiError('Tu sesión ha caducado. Inicia sesión de nuevo.', 401);
  }

  if (response.status === 204) return undefined as T;

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
    const details = typeof error === 'object' && error !== null && 'details' in error ? error.details : undefined;
    throw new ApiError(errorMessage(body, 'No se pudo completar la solicitud.'), response.status, code, details);
  }
  if (
    typeof body !== 'object' || body === null ||
    !('success' in body) || body.success !== true ||
    !('data' in body)
  ) {
    throw new ApiError('El servidor devolvió una respuesta no válida.', response.status);
  }
  return (body as Envelope<T>).data;
}

export const apiRequest = request;

async function authenticate(
  path: '/api/auth/login' | '/api/auth/register',
  payload: Record<string, string>,
): Promise<{ user: AuthUser } & Tokens> {
  const result = await request<{ user: AuthUser } & Tokens>(
    path,
    { method: 'POST', body: JSON.stringify(payload) },
    { authenticated: false },
  );
  saveTokens({ accessToken: result.accessToken, refreshToken: result.refreshToken });
  currentTimezone = result.user.timezone || currentTimezone;
  return result;
}

export const authApi = {
  login: (email: string, password: string) => authenticate('/api/auth/login', { email, password }),
  register: (name: string, email: string, password: string) =>
    authenticate('/api/auth/register', { name, email, password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', locale: 'es' }),
  readiness: () => request<{ status: string }>('/ready', {}, { authenticated: false }),
  me: () => request<AuthUser>('/api/me'),
  workspace: () => request<WorkspaceSnapshot>('/api/me/workspace'),
  timezone: () => currentTimezone,
  listCalendars: () => request<CalendarResource[]>('/api/calendar/calendars'),
  getOrCreatePersonalCalendar: async (userId: string) => {
    const calendars = await request<CalendarResource[]>('/api/calendar/calendars');
    const personal = calendars.find((calendar) =>
      calendar.provider === 'internal' && calendar.name.trim().toLocaleLowerCase() === 'personal',
    );
    const primary = personal
      ?? calendars.find((calendar) => calendar.provider === 'internal')
      ?? calendars[0];
    if (primary) return primary;
    return request<CalendarResource>('/api/calendar/calendars', {
      method: 'POST',
      body: JSON.stringify({ id: `orion-personal-${userId}`, name: 'Personal' }),
    });
  },
  listCalendarEvents: (from: string, to: string) => request<CalendarEventResource[]>(
    `/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  ),
  listCalendarConflicts: (from: string, to: string) => request<{
    from: string;
    to: string;
    conflicts: CalendarConflictResource[];
    conflictCount: number;
  }>(`/api/calendar/conflicts?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  previewCalendarIcsImport: (calendarId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<IcsImportPreview>(
      `/api/calendar/calendars/${encodeURIComponent(calendarId)}/import/preview`,
      { method: 'POST', body: form },
    );
  },
  confirmCalendarIcsImport: (calendarId: string, file: File, idempotencyKey: string) => {
    const form = new FormData();
    form.append('file', file);
    return request<IcsImportResult>(
      `/api/calendar/calendars/${encodeURIComponent(calendarId)}/import`,
      { method: 'POST', body: form, headers: { 'Idempotency-Key': idempotencyKey } },
    );
  },
  undoCalendarIcsImport: (calendarId: string, idempotencyKey: string) =>
    request<IcsUndoResult>(
      `/api/calendar/calendars/${encodeURIComponent(calendarId)}/import/${encodeURIComponent(idempotencyKey)}/undo`,
      { method: 'POST' },
    ),
  updateCalendarEvent: (id: string, input: CalendarEventUpdate) =>
    request<CalendarEventResource>(`/api/calendar/events/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  setUser: (user: AuthUser | null) => {
    if (user?.timezone) currentTimezone = user.timezone;
  },
  createTask: (input: {
    id: string;
    title: string;
    description?: string | null;
    projectId?: string | null;
    status?: RemoteTask['status'];
    priority?: RemoteTask['priority'];
    dueAt?: string | null;
    endAt?: string | null;
    estimatedDuration?: number | null;
    completedAt?: string | null;
    tags?: string[];
    subtasks?: Array<{ id: string; title: string; done: boolean }>;
  }) => request<RemoteTask>('/api/tasks', { method: 'POST', body: JSON.stringify(input) }),
  updateTask: (id: string, input: Record<string, unknown>) =>
    request<RemoteTask>(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  completeTask: (id: string) =>
    request<RemoteTask>(`/api/tasks/${id}/complete`, { method: 'POST', body: '{}' }),
  deleteTask: (id: string) => request<void>(`/api/tasks/${id}`, { method: 'DELETE' }),
  createProject: (input: { id: string; name: string; description?: string; color?: string; status?: 'active' | 'paused' | 'archived' }) =>
    request<WorkspaceSnapshot['projects'][number]>('/api/projects', { method: 'POST', body: JSON.stringify(input) }),
  updateProject: (id: string, input: Record<string, unknown>) =>
    request<WorkspaceSnapshot['projects'][number]>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteProject: (id: string, confirm = false) =>
    request<void>(`/api/projects/${encodeURIComponent(id)}?confirm=${confirm}`, { method: 'DELETE' }),
  createHabit: (input: {
    id: string;
    name: string;
    description?: string;
    frequency: string;
    target?: number;
    startDate?: string;
    preferredTime?: string | null;
    icon?: string;
    color?: string;
  }) => request<WorkspaceSnapshot['habits'][number]>('/api/habits', { method: 'POST', body: JSON.stringify(input) }),
  updateHabit: (id: string, input: Record<string, unknown>) =>
    request<WorkspaceSnapshot['habits'][number]>(`/api/habits/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteHabit: (id: string) => request<void>(`/api/habits/${id}`, { method: 'DELETE' }),
  logHabit: (id: string, date: string) =>
    request<{ date: string }>(`/api/habits/${id}/log`, { method: 'POST', body: JSON.stringify({ date }) }),
  deleteHabitLog: (id: string, date: string) =>
    request<void>(`/api/habits/${id}/log?date=${encodeURIComponent(date)}`, { method: 'DELETE' }),
  createGoal: (input: {
    id: string;
    title: string;
    targetValue?: number;
    currentValue?: number;
    unit?: string;
    deadline?: string | null;
    habitId?: string | null;
    color?: string;
  }) => request<WorkspaceSnapshot['goals'][number]>('/api/goals', { method: 'POST', body: JSON.stringify(input) }),
  updateGoal: (id: string, input: Record<string, unknown>) =>
    request<WorkspaceSnapshot['goals'][number]>(`/api/goals/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteGoal: (id: string) => request<void>(`/api/goals/${id}`, { method: 'DELETE' }),
  linkGoal: (id: string, habitId: string) =>
    request<{ id: string; habitId: string | null; taskId: string | null }>(`/api/goals/${id}/links`, {
      method: 'POST',
      body: JSON.stringify({ habitId }),
    }),
  unlinkGoal: (id: string, linkId: string) =>
    request<void>(`/api/goals/${id}/links/${linkId}`, { method: 'DELETE' }),
  createRecurringTasks: (input: RecurringTaskInput) =>
    request<{ rule: { id: string }; tasks: WorkspaceSnapshot['tasks'] }>('/api/tasks/recurring', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProfile: (name: string) =>
    request<AuthUser>('/api/me', { method: 'PATCH', body: JSON.stringify({ name }) }),
  dashboardLayout: () => request<DashboardLayout>('/api/me/dashboard-layout'),
  saveDashboardLayout: (layout: DashboardLayout) =>
    request<DashboardLayout>('/api/me/dashboard-layout', { method: 'PUT', body: JSON.stringify(layout) }),
  changePassword: (currentPassword: string, newPassword: string): Promise<void> =>
    request('/api/auth/password/change', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  logout: async () => {
    const tokens = getTokens();
    try {
      if (tokens) {
        await request('/api/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken: tokens.refreshToken }),
        });
      }
    } finally {
      clearTokens();
    }
  },
  clearTokens,
  hasTokens: () => getTokens() !== null,
  assistantMessages: (conversationId: string) =>
    request<Array<{ id: string; role: string; content: string; createdAt: string }>>(
      `/api/assistant/conversation/${conversationId}/messages`,
    ),
  sendAssistantMessage: (message: string, requestId: string, conversationId?: string) =>
    request<{ conversationId: string; response: string }>('/api/assistant/message', {
      method: 'POST',
      body: JSON.stringify({ message, requestId, ...(conversationId ? { conversationId } : {}) }),
    }),
  assistantPreferences: () => request<AssistantPreference[]>('/api/assistant/preferences'),
  setAssistantPreference: (key: AssistantPreferenceKey, value: AssistantPreferenceValue) =>
    request<AssistantPreference>('/api/assistant/preferences', {
      method: 'PUT',
      body: JSON.stringify({ key, value }),
    }),
  deleteAssistantPreference: (key: AssistantPreferenceKey) =>
    request<void>(`/api/assistant/preferences/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  assistantRecommendation: () =>
    request<{ recommendation: AssistantRecommendation | null; generatedAt: string }>('/api/assistant/recommendation'),
};

export const telegramApi = {
  status: () => request<TelegramStatus>('/api/integrations/telegram/status'),
  connect: () =>
    request<TelegramLinkCode>('/api/integrations/telegram/connect', { method: 'POST' }),
  disconnect: () =>
    request<void>('/api/integrations/telegram/connection', { method: 'DELETE' }),
};
