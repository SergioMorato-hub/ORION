# ORION — Hoja de ruta

Trabajo iterativo: analizar → diseñar → implementar una pieza → ejecutar → testear → corregir → continuar. Tras cada fase: tests, typecheck, lint, build.

## Fase 1 — Arquitectura (ESTA FASE)
ARCHITECTURE.md, DATABASE.md, API.md, ASSISTANT.md, INTEGRATIONS.md, SECURITY.md, RELIABILITY.md, ROADMAP.md, PROGRESS.md. ✅ Completado en este documento.

## Fase 2 — Foundation
Node + TypeScript + Fastify, PostgreSQL + Prisma, Docker Compose, config por entorno, logging (Pino), error handling centralizado, validación (Zod) base.

## Fase 3 — Users/Auth
Register, login, refresh (con rotation), logout, sessions, perfil de usuario, `ExternalAccount`.

## Fase 4 — Core Productivity
Tasks (+ recurrencia vía `RecurringRule`), Projects, Habits + HabitLog, Goals, Reminders (sin envío todavía, solo modelo + CRUD).

## Fase 5 — Assistant Core
`Conversation`/`Message`, `InboundMessage`/`OutboundMessage` + Outbox, `AssistantService`, `LLMProvider` (Anthropic primero), catálogo de tools inicial, validator + authorization, sistema de confirmaciones.

## Fase 6 — Planning Engine
`AvailabilityRule`, `estimatedDuration`, motor de planificación basado en reglas (no IA compleja todavía), `plan_day` tool.

## Fase 7 — Telegram
Bot mediante long polling saliente, allowlist de IDs, vinculación de cuenta, recovery por offset e integración con Assistant Core local.

## Fase 8 — WhatsApp
Webhook verification, Cloud API, vinculación de cuenta, mensajes entrantes/salientes, investigación/documentación de recovery offline, rate limiting propio de Meta.

## Fase 9 — Analytics
`AnalyticsService`: completion rate, overdue, streaks, productividad por día/semana/proyecto, endpoints para dashboards.

## Fase 10 — Testing + Security
Suite completa (unit, integration, webhook, `offline-messaging.test.ts`), auditoría de seguridad según checklist de SECURITY.md.

## No incluido todavía (documentado para no bloquear)
App móvil, Google/Outlook/Apple Calendar, Gmail/Slack/Discord, voz, automatizaciones avanzadas, equipos/colaboración, marketplace de integraciones.
