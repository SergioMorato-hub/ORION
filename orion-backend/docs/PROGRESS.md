# ORION — Progreso

## Completado
- Fase 1 — Arquitectura: ARCHITECTURE.md, DATABASE.md, API.md, ASSISTANT.md, INTEGRATIONS.md, SECURITY.md, RELIABILITY.md, ROADMAP.md.
- Fase 2 — Foundation: Fastify + TypeScript + Prisma (schema.prisma completo con todas las entidades de DATABASE.md) + Redis + Docker/Docker Compose. Config validada con Zod, logging estructurado (Pino, con redacción), error handler global (`{success, error}`), event bus interno, healthchecks `/health` y `/ready`, seed realista.
- Fase 3 — Users/Auth: register, login, refresh con rotation (y detección de reuso → revoca sesión), logout, password forgot/reset/change, perfil (`GET/PATCH /api/me`), listado y revocación de sesiones, listado de external accounts. Passwords con Argon2id, refresh tokens solo hasheados (SHA-256 + comparación timing-safe).
- Fase 4 — Core Productivity:
  - **Projects**: CRUD completo, borrado con confirmación si tiene tareas asociadas (`ConfirmationRequiredError`).
  - **Tasks**: CRUD completo, `GET /today` y `GET /overdue` resueltos en el timezone real del usuario (no el del servidor — ver `shared/datetime/timezone.ts`), `POST /:id/complete`, borrado individual y en bulk con confirmación obligatoria.
  - **Habits**: CRUD, `POST /:id/log` (upsert por día, hábitos cuantificables vía `value`), `GET /:id/logs`, `GET /:id/streak` con cálculo de racha como lógica determinista pura y testeada (`habits/streak.ts`).
  - **Goals**: CRUD, enlace/desenlace con Tasks y Habits vía `GoalLink`, validando que el recurso enlazado pertenezca al usuario.
  - **Reminders**: CRUD, cancelación. Solo persistencia — el envío real por canal (Telegram/WhatsApp/Web) y el worker que dispara en `remindAt` quedan para Fase 5/6/7, tal como indica RELIABILITY.md (nunca trabajo largo síncrono en la petición HTTP).
  - Nueva utilidad compartida `shared/datetime/timezone.ts`: cálculo correcto de offset/inicio de día en cualquier IANA timezone usando Intl API nativo (sin dependencias), con tests que cubren DST y timezones distintos para distintos usuarios (ARCHITECTURE.md §18, crítico).
  - Todas las queries de estos módulos van scoped por `userId` extraído del JWT (nunca del body/params del cliente), con `NotFoundError` genérico cuando el recurso no existe o no pertenece al usuario (no se filtra cuál de los dos casos es).
- Assistant Core local y Telegram:
  - `OllamaProvider` es el único proveedor configurado en runtime. Usa `qwen2.5:7b-instruct-q4_K_M`, contexto 8192, temperatura 0.1, 512 tokens de salida y timeout de 180 s por defecto; todas las opciones relevantes son configurables.
  - Se validan tool calls con Zod; hay ejecución scoped de tareas, proyectos y hábitos, estadísticas, consulta de agenda y planificación diaria. La creación de tareas reutiliza el servicio de negocio dentro de la transacción inbox/outbox para conservar idempotencia.
  - Las altas de tareas simples y algunos comandos de consulta se resuelven sin LLM; las frases relativas probadas preservan fecha, zona horaria, hora, duración y prioridad. El resto usa Ollama.
  - El contexto se limita a cuatro turnos por conversación/canal y 2.400 caracteres antes de la inferencia. Las aclaraciones derivadas caducan a los 15 minutos; referencias a tareas pueden recuperar hasta diez tareas abiertas del usuario autenticado.
  - Las herramientas se filtran por entidad cuando el mensaje lo permite. Web y Telegram registran latencias de contexto, interpretación y ejecución sin guardar el texto del mensaje; el proveedor registra duración/resultado de inferencia.
  - El historial de Telegram se ordena cronológicamente antes de enviarlo al modelo.
  - Telegram usa long polling oficial con `getUpdates`, lock Redis por bot, offset persistido después de guardar/enqueuear, allowlist numérica y recuperación del inbox/outbox. No hay endpoint webhook ni se elimina uno existente automáticamente; la migración requiere consentimiento explícito y conserva updates pendientes.
- Planning Engine determinista inicial: distribuye tareas por prioridad dentro de reglas de disponibilidad guardadas, evitando eventos/bloqueos y solapamientos; informa tareas que no caben.
- Despliegue local: Compose incluye Ollama y volumen persistente de modelos, sin publicar su puerto; API/worker esperan su healthcheck. El modelo se descarga manualmente una vez.

## En progreso
- La experiencia local de asistente está implementada para las acciones declaradas, pero requiere validación en el servidor Ollama destino (el entorno actual no tiene Ollama en `localhost:11434`).

## Pendiente
- Integración WhatsApp y Analytics (ver ROADMAP.md).
- Completar memoria de preferencias estables y persistir explícitamente el estado de confirmaciones; actualmente se usa el historial reciente del inbox/outbox y se confirma el borrado repitiendo nombre y consentimiento.
- El planificador inicial no estima duraciones ausentes ni asigna hábitos automáticamente; requiere disponibilidad guardada y reporta que no puede planificar si falta.
- Recurrencia de tareas (`RecurringRule` ya está en el schema y aceptada como relación en `Task`, pero el job que genera las instancias futuras de una tarea recurrente no está implementado — corresponde al worker "generar tareas recurrentes" de Fase 5/6).
- Envío real de recordatorios (`NotificationChannel`, worker que dispara `Reminder.remindAt`) — Fase 5/6/7.
- Investigación documentada de recovery offline de WhatsApp Cloud API (política de reintentos de Meta) — pendiente antes de implementar WhatsApp.

## Problemas conocidos / puntos abiertos
- Política de retención/borrado de datos (RGPD si aplica, dado que el usuario está en España/UE) no definida todavía — a decidir antes de Fase 10.
- Se verificó `qwen3:4b-instruct` instalado en el contenedor Ollama (2.5 GB en disco) y una petición sintética real de selección de herramienta. En este host sin GPU, Ollama informó 100% CPU y unos 3.2 GB de memoria al cargarlo; la primera inferencia observada tardó 20.9 s y una petición posterior 16.2 s. Es una muestra pequeña, no una evaluación completa ni una comparación de modelos.
- En una prueba sintética de modificación, el modelo interpretó "muévela a las diez" como `reschedule_task`, pero devolvió `10:00Z` en vez de las 10:00 de Europe/Madrid y no preservó el fin del intervalo. Esa frase ahora se resuelve en backend con el título contextual, conversión de zona horaria y desplazamiento del intervalo; el modelo ya no elige esos parámetros.
- No se compararon modelos alternativos ni se cambió el modelo de producción. La retención se configura ahora en 30 minutos por defecto (`OLLAMA_KEEP_ALIVE`) para reducir recargas tras pausas cortas; se aplica al recrear el servicio Ollama.
- `npm run lint` sigue sin poder ejecutarse: el script invoca ESLint 9, pero el backend no contiene `eslint.config.*`.

## Decisiones arquitectónicas clave (resumen)
- Monolito modular (no microservicios) sobre Fastify + Prisma + PostgreSQL + Redis/BullMQ.
- Canales (Telegram/WhatsApp/Web) totalmente desacoplados del núcleo vía adaptadores.
- Offline-first obligatorio: Inbox/Outbox + idempotencia a nivel de DB + recovery al arranque, por el despliegue en servidor doméstico no permanente.
- LLM nunca accede a la base de datos ni ejecuta texto libre: solo tool calls validados; proveedor de inferencia local Ollama y sin fallback remoto.
- `PlanningEngine` nace basado en reglas, no en IA compleja, pero con arquitectura extensible.
- Timezone del usuario (no el del servidor) es la fuente de verdad para cualquier cálculo de fechas relativas y ventanas del día; el asistente resuelve el patrón cubierto desde `providerTimestamp`.
- Acciones destructivas (borrar proyecto con tareas, borrado masivo de tareas) exigen `confirm=true` explícito y devuelven primero el impacto — mismo contrato que usará el asistente conversacional en Fase 5 (`ConfirmationRequiredError`).

Si se pierde el contexto de la conversación, este archivo junto con ARCHITECTURE.md son el punto de partida para retomar el trabajo.
