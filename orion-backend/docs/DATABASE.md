# ORION — Base de datos

PostgreSQL vía Prisma. Todas las entidades de usuario llevan `userId` y toda query de aplicación debe ir scoped por él (ver SECURITY.md).

## Diagrama conceptual

```
User ──┬── ExternalAccount (telegram, whatsapp, google...)
       ├── Session
       ├── Conversation ── Message
       ├── Task ── Project
       ├── Habit ── HabitLog
       ├── Goal
       ├── Reminder
       ├── CalendarEvent ── Calendar
       ├── AvailabilityRule
       ├── UserPreference (memoria estructurada del asistente)
       ├── InboundMessage
       └── OutboundMessage
```

## Entidades

### User
```
id, email (unique), passwordHash, name, timezone, locale, avatar,
status (active|suspended|deleted), createdAt, updatedAt, lastLoginAt
```
Password siempre con Argon2id. `timezone` es IANA (`Europe/Madrid`), nunca offset fijo.

### Session
```
id, userId, tokenHash, device, ip, userAgent, expiresAt, revokedAt, createdAt
```
Solo el hash del refresh token se almacena.

### ExternalAccount
```
id, userId, provider (telegram|whatsapp|google|apple|github),
providerUserId, metadata (JSONB), createdAt, updatedAt
UNIQUE(provider, providerUserId)
```
Permite vincular N identidades externas a un mismo `User`. Es la pieza que resuelve "¿de quién es este mensaje de WhatsApp?".

### Conversation
```
id, userId, channel (telegram|whatsapp|web), title, status (active|archived),
createdAt, updatedAt
```

### Message
```
id, conversationId, userId, channel, externalMessageId, role (user|assistant|system|tool),
content, messageType (text|command|tool_result), metadata (JSONB), createdAt
```
Es el historial de **conversación visible/semántica**, distinto de `InboundMessage` (que es la capa de transporte/ingestión cruda — ver RELIABILITY.md). `Message` se genera *a partir de* un `InboundMessage` ya procesado.

### Project
```
id, userId, name, description, color, status (active|archived), createdAt, updatedAt
```
`ProjectMember` se deja modelado pero sin uso activo:
```
ProjectMember: id, projectId, userId, role (owner|member), createdAt
```

### Task
```
id, userId, projectId (nullable), title, description,
status (TODO|IN_PROGRESS|COMPLETED|ARCHIVED),
priority (LOW|MEDIUM|HIGH|URGENT),
dueAt (timestamptz, nullable), estimatedDuration (minutes, nullable),
completedAt, recurringRuleId (nullable → RecurringRule),
createdAt, updatedAt
INDEX(userId, status, dueAt)
```

### RecurringRule
```
id, rrule (texto RFC 5545, ej. "FREQ=WEEKLY;BYDAY=MO,WE,FR"),
humanReadable, timezone, startDate, endDate (nullable)
```
Se usa RFC 5545 (el mismo estándar de iCal) en vez de strings ad-hoc tipo `"daily"`, para poder representar cualquier recurrencia sin rediseñar el esquema después.

### Habit
```
id, userId, name, description, frequency (RecurringRule o estructura simple ej. "4x/week"),
target (numeric, nullable — ej. 8 vasos), unit (nullable — ej. "vasos"),
startDate, active, preferredTime (nullable), createdAt, updatedAt
```

### HabitLog
```
id, habitId, date, completedAt, value (numeric, nullable — para hábitos cuantificables)
UNIQUE(habitId, date)
```

### Goal
```
id, userId, title, description, targetValue (nullable), currentValue (nullable),
unit (nullable), deadline (nullable), status (active|completed|abandoned),
createdAt, updatedAt
```
`GoalLink` opcional para relacionar un Goal con Tasks/Habits concretos:
```
GoalLink: id, goalId, taskId (nullable), habitId (nullable)
```

### Reminder
```
id, userId, taskId (nullable), title, remindAt (timestamptz),
status (PENDING|SENT|FAILED|CANCELLED), channelPreference (nullable),
createdAt, updatedAt
```

### Calendar / CalendarEvent
```
Calendar: id, userId, provider (internal|google|outlook|apple), externalCalendarId (nullable), name
CalendarEvent: id, calendarId, title, description (nullable), location (nullable),
  startAt, endAt, allDay, recurrenceRule (nullable), source (internal|external),
  externalEventId (nullable), metadata (JSONB)
```
`provider = internal` cubre eventos creados dentro de ORION sin integración externa aún.

`CalendarImportSource` representa una fuente ICS persistente asociada a un
usuario y calendario. `CalendarEvent` conserva la fuente, UID externo,
`recurrenceKey` (vacía para evento único; instante original UTC para cada
ocurrencia recurrente), secuencia, hash de contenido y campos editados
localmente. La identidad importada es única por
`(userId, importSourceId, externalUid, recurrenceKey)`. `CalendarImportSnapshot` guarda el resultado idempotente y el before-image para
deshacer importaciones, con clave única de petición y retención de 30 días. La
ventana recurrente predeterminada es de 90 días anteriores y 365 días futuros
en hora local. Consulta [ICS_IMPORT.md](./ICS_IMPORT.md) para los límites y
reglas de conciliación.

### AvailabilityRule
```
id, userId, dayOfWeek (0-6), startTime, endTime, type (working|lunch|blocked),
createdAt, updatedAt
```
Usado por `PlanningEngine`.

### UserPreference (memoria estructurada del asistente — ver ASSISTANT.md)
```
id, userId, key (ej. "preferred_workout_time"), value (JSONB), updatedAt
UNIQUE(userId, key)
```
Clave-valor tipado, **no** texto libre de conversación. Ejemplos de `key`: `prefers_morning_work`, `preferred_workout_time`, `default_task_duration`.

### InboundMessage / OutboundMessage
Ver RELIABILITY.md para el detalle completo (son el corazón del diseño offline-first).

## Índices y constraints críticos

- `User.email` UNIQUE
- `ExternalAccount(provider, providerUserId)` UNIQUE — identificación de usuario por canal
- `InboundMessage(provider, externalMessageId)` UNIQUE — idempotencia de entrada
- `Task(userId, status, dueAt)` — listados "hoy", "overdue"
- `HabitLog(habitId, date)` UNIQUE — evita doble registro del mismo día
- Todas las FK a `userId` con `ON DELETE CASCADE` o soft-delete según política de retención (a decidir en SECURITY.md/RGPD si aplica)

## Migraciones

Prisma Migrate. `npx prisma migrate deploy` en despliegue, `npx prisma db seed` con datos realistas (un usuario demo, tareas, hábitos y un par de conversaciones de ejemplo) para desarrollo.
