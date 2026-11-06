# ORION — API

API REST sobre Fastify. Documentación autogenerada vía OpenAPI/Swagger a partir de los schemas Zod (plugin `fastify-type-provider-zod` + `@fastify/swagger`).

## Formato de respuesta estándar

```json
{ "success": true, "data": { } }
```
```json
{ "success": false, "error": { "code": "TASK_NOT_FOUND", "message": "Task not found" } }
```
Códigos de error consistentes por dominio: `AUTH_INVALID_CREDENTIALS`, `AUTH_TOKEN_EXPIRED`, `TASK_NOT_FOUND`, `VALIDATION_ERROR`, `FORBIDDEN`, `RATE_LIMITED`, `CONFIRMATION_REQUIRED`, etc.

## Autenticación

`Authorization: Bearer <accessToken>`. Access token de vida corta (15 min), refresh token de vida larga (30 días) rotado en cada uso y revocable vía `Session`.

```
POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/refresh
POST   /api/auth/logout
POST   /api/auth/password/forgot
POST   /api/auth/password/reset
GET    /api/me
PATCH  /api/me
GET    /api/me/sessions
DELETE /api/me/sessions/:id
```

## Tasks
```
GET    /api/tasks                 ?status=&projectId=&dueBefore=&dueAfter=
POST   /api/tasks
POST   /api/tasks/recurring       { title, startDate, endDate, weekdays, startTime, endTime, ... }
GET    /api/tasks/:id
PATCH  /api/tasks/:id
DELETE /api/tasks/:id
POST   /api/tasks/:id/complete
POST   /api/tasks/bulk-delete       { ids, confirm? }
GET    /api/tasks/today
GET    /api/tasks/overdue
```
`POST /api/tasks/recurring` crea una tarea por cada fecha seleccionada entre `startDate` y `endDate` (ambas inclusivas), usando la zona horaria de la cuenta y la hora local indicada.

## Projects
```
GET    /api/projects
POST   /api/projects
GET    /api/projects/:id
PATCH  /api/projects/:id
DELETE /api/projects/:id
```

## Habits
```
GET    /api/habits
POST   /api/habits
PATCH  /api/habits/:id
DELETE /api/habits/:id
POST   /api/habits/:id/log          { date, value? }
GET    /api/habits/:id/logs
GET    /api/habits/:id/streak
```

## Goals
```
GET    /api/goals
POST   /api/goals
GET    /api/goals/:id
PATCH  /api/goals/:id
DELETE /api/goals/:id
POST   /api/goals/:id/links         { taskId? | habitId? }
DELETE /api/goals/:id/links/:linkId
```

## Reminders
```
GET    /api/reminders               ?status=
POST   /api/reminders
GET    /api/reminders/:id
PATCH  /api/reminders/:id
POST   /api/reminders/:id/cancel
DELETE /api/reminders/:id
```

## Calendar
```
GET    /api/calendar/calendars
POST   /api/calendar/calendars     { id, name }
GET    /api/calendar/events        ?from=<ISO instant>&to=<ISO instant>
POST   /api/calendar/events       { id, calendarId, title, startAt, endAt, allDay? }
PATCH  /api/calendar/events/:id
DELETE /api/calendar/events/:id
GET    /api/calendar/conflicts     ?from=<ISO instant>&to=<ISO instant>
POST   /api/calendar/calendars/:calendarId/import/preview  multipart file (.ics)
POST   /api/calendar/calendars/:calendarId/import          multipart file (.ics), Idempotency-Key UUID
POST   /api/calendar/calendars/:calendarId/import/:requestKey/undo
```
Las consultas usan el rango semiabierto `[from, to)` en instantes con zona horaria explícita (por ejemplo, ISO 8601 con `Z` o `+01:00`) y admiten como máximo 367 días para incluir años bisiestos y el cambio horario. Devuelven eventos que intersectan el rango, aunque comiencen antes o terminen después. `POST /calendars` crea calendarios internos y `POST /events` crea eventos. Ambos exigen un `id` estable generado por el cliente: los reintentos con el mismo ID no duplican filas; reutilizar el ID de otro usuario o de otro calendario da `409`.

El análisis y la confirmación ICS requieren autenticación y solo aceptan calendarios
propios del usuario. Ambos endpoints vuelven a analizar el archivo recibido; la
confirmación nunca confía en un preview calculado por el cliente. Cada ruta limita
las peticiones a 6 por usuario cada 15 minutos y el fichero a 8 MiB (además del
límite multipart global de 10 MiB). La confirmación exige `Idempotency-Key` con
UUID: un reintento con la misma clave y el mismo archivo devuelve el resultado
anterior; reutilizarla con contenido distinto responde `409`. El preview informa
altas, actualizaciones, eventos obsoletos, ausencias, posibles duplicados y
conflictos con campos editados localmente. La confirmación aplica altas y cambios
en una transacción y crea un snapshot de deshacer con retención de 30 días. No
borra automáticamente eventos desaparecidos ni actualiza versiones ICS obsoletas.
El endpoint `undo` acepta la clave UUID usada en la confirmación; restaura o
elimina solo eventos que no hayan cambiado después de la importación y devuelve
los IDs que conservó por cambios posteriores.
Las reglas de recurrencia y ventana están en [ICS_IMPORT.md](./ICS_IMPORT.md).

`GET /conflicts` compara eventos no marcados `allDay` con tareas abiertas que tienen `dueAt` y `endAt`. Incluye recurrencias porque sus ocurrencias ya están materializadas como tareas. No interpreta eventos de todo el día ni tareas sin fin como bloques horarios. Devuelve cada pareja que se solapa según `startA < endB && startB < endA`; los intervalos contiguos no generan conflicto. Todos los recursos se limitan al usuario autenticado. La fecha final de eventos debe ser posterior a la inicial; los intervalos que atraviesan medianoche se guardan como instantes y se aceptan si el fin sigue siendo posterior al inicio.

En el frontend, una tarea no recurrente con hora final anterior o igual a la inicial se interpreta como una tarea que termina al día siguiente y se serializa con un `endAt` posterior. Si tiene hora inicial y estimación pero no hora final explícita, la duración estimada se convierte en `endAt`; las tareas sin duración siguen sin contar como bloques horarios. Las tareas recurrentes mantienen la validación de hora final posterior dentro del mismo día.

`PATCH /events/:id` compara atómicamente los valores actuales del evento antes de escribir. Si otro dispositivo lo modificó entre lectura y escritura, responde `409 CALENDAR_EVENT_MODIFIED` en lugar de sobrescribir el cambio silenciosamente.

## Planning
```
POST   /api/planning/plan-day       { date }       → genera/propone el plan del día
GET    /api/planning/availability
PUT    /api/planning/availability
```

## Analytics
```
GET    /api/analytics/overview
GET    /api/analytics/tasks
GET    /api/analytics/habits
GET    /api/analytics/productivity  ?groupBy=day|week|project
```

## Finanzas

Todas las rutas requieren autenticación y solo devuelven datos del usuario autenticado.
Los extractos se procesan localmente en la API; no se envían a servicios externos.

```
POST   /api/finance/import          multipart/form-data: file (.xls o .xlsx, máximo 10 MB)
GET    /api/finance/transactions     ?page=&pageSize=&from=&to=&q=&minAmount=&maxAmount=&category=
GET    /api/finance/summary
GET    /api/finance/aggregates       ?period=month|3m|12m|all|custom&source=salary|income
GET    /api/finance/insights
GET    /api/finance/budgets
PUT    /api/finance/budgets          { category, currency, monthlyLimit }
PATCH  /api/finance/transactions/:id/category   { category }
```

La importación admite libros Excel `.xls` y `.xlsx`, identifica la cabecera por nombre, acepta metadatos previos y asocia
las columnas repetidas `Divisa` con `Importe` y `Saldo` por proximidad. Las filas
inválidas se notifican sin descartar las válidas; un extracto sin cabecera reconocible
se rechaza. La respuesta de importación incluye filas revisadas/importadas,
duplicados omitidos, errores por fila y rango de fechas. Los duplicados se omiten
mediante una clave única por usuario, número de movimiento, fecha e importe.

`/summary` calcula en backend importes mensuales, saldo bancario, principales
conceptos de gasto, promedio diario y variación mensual. Si una cuenta contiene
varias divisas, los agregados se expresan en la divisa del movimiento más reciente;
el listado conserva la divisa original de cada movimiento.

`/aggregates` es la fuente de datos agregados para las visualizaciones financieras.
Para seleccionar fechas concretas, usa `period=custom&from=YYYY-MM-DD&to=YYYY-MM-DD`;
ambas fechas son inclusivas y `from` no puede ser posterior a `to`.
Agrupa en PostgreSQL por categoría, mes y día, en la moneda del movimiento más
reciente y con periodos de calendario de `Europe/Madrid`. El sueldo se define como
la suma de ingresos positivos categorizados como Nómina, Salario o Ingresos; el
modo `source=income` usa todos los ingresos positivos no neutros. Excluye
transferencias y pagos de tarjeta, muestra ahorro/inversión como destino explícito
y separa un déficit cubierto con saldo previo. Para `period=all`, la serie del mapa
diario se limita a los 400 días más recientes; los demás agregados respetan el
periodo completo. Para un intervalo personalizado, el mapa diario muestra como
máximo los 400 días más recientes del intervalo; los demás agregados respetan el
periodo completo. La respuesta se valida con un schema de contrato estable.

Las importaciones aplican reglas personales aprendidas y patrones deterministas
de alta confianza; los movimientos no reconocidos quedan sin categoría. Corregir
una categoría actualiza el movimiento y guarda una regla privada del usuario para
conceptos normalizados iguales; no se reescriben movimientos anteriores.
`/insights` calcula categorías, posibles recurrencias, cambios de gasto y una
previsión lineal de baja confianza desde los movimientos disponibles. Los posibles
duplicados son solo candidatos de revisión y nunca se eliminan automáticamente.
Los presupuestos se guardan por usuario, categoría y divisa; el seguimiento compara
el límite mensual con movimientos categorizados del mes actual y presenta una
estimación lineal separada del gasto real.
Pepper recibe agregados financieros calculados por el backend solo para consultas
financieras; el proveedor de conversación sigue siendo Ollama local.

## Conversations / Assistant
```
GET    /api/conversations
GET    /api/conversations/:id/messages
POST   /api/assistant/message       { conversationId?, content }   → canal "web"
```

Pepper dispone de herramientas validadas para consultar conflictos del día o de la
semana local, buscar el primer hueco de una duración solicitada y mover una tarea
al siguiente hueco disponible. Estas herramientas leen eventos, tareas abiertas,
reglas laborales y bloqueos persistidos, siempre limitados al usuario autenticado;
las tareas sin hora o sin duración no se tratan como bloques horarios. La semana
empieza el lunes y la disponibilidad se busca hasta 14 días desde la fecha local
actual. Duraciones explícitas como «2 horas» se convierten en minutos antes de
ejecutar la búsqueda, y el backend calcula el hueco con la lógica compartida del
calendario. Los eventos de día completo bloquean su rango al buscar huecos,
aunque siguen excluidos de los conflictos horarios. Mover una tarea requiere una duración guardada y usa una escritura
compare-and-swap; si otro dispositivo la cambia, no sobrescribe el cambio. La
respuesta de una escritura se verifica contra los datos persistidos antes de
confirmar el resultado al usuario. Los solapes son informativos, no bloquean la
creación ni el movimiento.

## Integrations

Telegram account routes (all require authentication):
```
GET    /api/integrations/telegram/status
POST   /api/integrations/telegram/connect
DELETE /api/integrations/telegram/connection
```
Codes are returned once, expire after 10 minutes, and are stored in Redis by
SHA-256 digest. Creating a new code atomically invalidates the previous one;
generation is limited to five codes per user per 15 minutes.
```
POST   /api/integrations/telegram/connect     (Bearer token; returns a 10-minute link code)
```
Send `/start <code>` to the Telegram bot to link the private chat to the
authenticated account.

## Webhooks
```
GET    /api/webhooks/whatsapp        (pendiente)
POST   /api/webhooks/whatsapp        (pendiente)
```
Telegram no tiene endpoint webhook: el worker recibe updates desde la Bot API por long polling.

Telegram messages are deduplicated by provider/message ID, interpreted with
local Ollama, and execute validated Assistant Core tools for linked accounts.
Any user may send the one-time `/start` command to link; unrelated messages
from unlinked accounts are ignored unless their ID is in the optional
`TELEGRAM_ALLOWED_USER_IDS` list. The worker writes task changes and the outbox
response in one database transaction, then sends the reply through Telegram's
Bot API.

## Health
```
GET /health     → liveness (proceso arriba)
GET /ready      → readiness (DB, Redis, workers conectados)
```

## Validación

Cada endpoint define su schema Zod de `body`/`params`/`querystring`, usado tanto para validar en runtime como para generar el tipo TypeScript y la doc OpenAPI — una sola fuente de verdad.

## Confirmaciones (acciones destructivas)

Para `DELETE /api/tasks/:id` en bulk, `DELETE /api/projects/:id` con tareas asociadas, etc., si la petición no incluye `confirm: true` explícito, la API responde `409 CONFIRMATION_REQUIRED` con el detalle de lo que se va a afectar. El asistente conversacional usa el mismo contrato (ver ASSISTANT.md §Confirmaciones).
