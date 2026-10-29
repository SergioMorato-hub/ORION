# ORION — Arquitectura

## 1. Visión

ORION es una **plataforma de productividad personal** con Pepper como asistente de lenguaje natural. El backend es el núcleo único que alimenta Web, Telegram y futuras integraciones.

```
                    ORION BACKEND (núcleo)
                           │
          ┌────────────────┼────────────────┐
       Web App          Telegram         WhatsApp
          └────────────────┼────────────────┘
                     API / Application
        ┌──────────────────┼──────────────────┐
     Tasks/Projects      Habits/Goals      Calendar/Planning
        └──────────────────┼──────────────────┘
                      PostgreSQL / Redis
```

## 2. Principio fundamental: desacoplamiento de canal

Ningún módulo de negocio conoce Telegram o WhatsApp. Los canales son adaptadores de entrada/salida que convierten su formato nativo en un `IncomingMessage` genérico, y un `OutboundMessage` genérico de vuelta a su formato nativo.

```
IncomingMessage → Message Processor → Assistant → Intent → Command
                → Application Service → Task/Habit/Calendar/Planning
```

Regla dura: **no existen `if (channel === 'telegram')` dentro de los servicios de dominio.** Toda la lógica específica de canal vive exclusivamente en `modules/integrations/<channel>/`.

## 3. Capas del sistema

1. **Channel Adapters** (Telegram, WhatsApp, Web) — traducen formatos externos ↔ internos. Sin lógica de negocio.
2. **Ingestion Layer** — persiste `InboundMessage` de forma idempotente. Telegram usa long polling saliente y confirma el offset después de persistir y encolar cada update; el ciclo de recepción nunca procesa el LLM (ver RELIABILITY.md).
3. **Queue** (Redis + BullMQ) — desacopla recepción de procesamiento.
4. **Conversation Manager** — agrupa mensajes en `Conversation`, mantiene contexto acotado.
5. **Assistant Service** — decide si hace falta LLM o lógica determinista; produce un **Tool Call** validado (nunca texto libre ejecutable).
6. **Validation / Authorization** — Zod + scoping por `userId`. El LLM nunca toca la base de datos directamente.
7. **Application Services** — lógica de dominio pura (Tasks, Habits, Projects, Goals, Planning, Analytics).
8. **Persistence** (PostgreSQL vía Prisma).
9. **Event Bus interno** — `task.created`, `habit.completed`, etc. Consumido por analytics, notificaciones, automatizaciones futuras.
10. **Outbound Layer** (Transactional Outbox) — entrega respuestas a cada canal con reintentos.

## 4. Flujo completo del asistente

```
Telegram / WhatsApp / Web
          ↓
      Message (canal-específico)
          ↓
 Message Normalizer            ← adaptador de canal
          ↓
 InboundMessage (persistido, idempotente)
          ↓
 Conversation Manager          ← agrupa por conversación, resuelve contexto
          ↓
 Assistant Service             ← decide LLM vs lógica determinista
          ↓
 Intent / Tool Call            ← JSON estructurado, nunca texto ejecutable
          ↓
 Validator (Zod)
          ↓
 Authorization (scoping userId)
          ↓
 Application Service (Tasks/Habits/Calendar/Planning)
          ↓
 Database (Prisma/PostgreSQL)
          ↓
 Event Bus                     ← task.created, etc.
          ↓
 Response Generator
          ↓
 OutboundMessage (Outbox) → Queue → Telegram / WhatsApp / Web
```

## 5. Stack y justificación

| Pieza | Elección | Motivo |
|---|---|---|
| Runtime | Node.js + TypeScript | Tipado fuerte end-to-end, ecosistema maduro para webhooks e integraciones |
| HTTP | Fastify | Mejor rendimiento y DX que Express, soporte nativo de schemas (se integra bien con Zod vía plugin) |
| ORM | Prisma | Migraciones declarativas, tipado generado, buen DX |
| DB | PostgreSQL | Transaccional, JSONB para `metadata`/`rawPayload`, robusto para producción real |
| Colas | Redis + BullMQ | Necesario para offline-first (ver RELIABILITY.md): reintentos, backoff, dead-letter |
| Validación | Zod | Single source of truth para tipos + validación runtime |
| Logging | Pino | Estructurado, rápido, bajo overhead |
| Tests | Vitest | Más rápido que Jest, API compatible |
| Contenedores | Docker Compose | Despliegue reproducible en servidor doméstico |

No se introduce un message broker externo (Kafka/RabbitMQ) en esta fase: BullMQ sobre Redis cubre las necesidades de cola/retry/DLQ sin sobreingeniería, y es suficiente para la escala inicial (un servidor doméstico, no miles de workers distribuidos).

## 6. Estructura de carpetas

```
src/
  modules/
    auth/
    users/
    tasks/
    projects/
    habits/
    goals/
    analytics/
    conversations/
    assistant/
      llm/              # LLMProvider abstraction (OpenAIProvider, AnthropicProvider)
      tools/             # tool definitions + handlers
      intents/
    planning/
    notifications/
    integrations/
      telegram/
      whatsapp/
    messaging/           # InboundMessage, OutboundMessage, Inbox/Outbox
  shared/
    database/
    errors/
    middleware/
    validation/
    logging/
    events/              # event bus interno
  workers/
    recovery.worker.ts
    message-processor.worker.ts
    outbox.worker.ts
    recurring-tasks.worker.ts
  config/
  app.ts
  server.ts
prisma/
  schema.prisma
  migrations/
  seed.ts
```

## 7. Despliegue objetivo (servidor doméstico)

```
Servidor doméstico → Docker Compose
   ├── api        (Fastify, stateless, puede escalar horizontalmente)
   ├── worker      (BullMQ consumers: processing, outbox, recovery, jobs)
   ├── postgres
   └── redis
```

El `api` y el `worker` son procesos separados desde el inicio (aunque corran en el mismo docker-compose) para que el procesamiento de mensajes y jobs en background nunca bloquee las peticiones HTTP, y para poder escalarlos independientemente en el futuro.

## 8. Extensibilidad futura (no implementar ahora, no bloquear)

- Nuevos canales (email, Slack, Discord, voz) → nuevo adaptador en `integrations/`, cero cambios en el núcleo.
- Nuevos proveedores LLM → nueva implementación de `LLMProvider`.
- Calendarios externos (Google/Outlook/Apple) → `CalendarEvent` ya modelado como entidad propia, sincronizable.
- Colaboración/equipos → `ProjectMember` y `ADMIN` role ya previstos en el modelo (ver DATABASE.md), sin implementar permisos de equipo todavía.
- Broker de eventos más robusto si la escala lo exige, sin cambiar el contrato del Event Bus interno.

## 9. Decisiones explícitas que NO se toman ahora (para evitar sobreingeniería)

- No microservicios: monolito modular bien separado por `modules/`. Se puede extraer un módulo a servicio independiente en el futuro si el Event Bus ya desacopla la comunicación.
- No Kafka/RabbitMQ: BullMQ es suficiente para el volumen esperado.
- No multi-tenant/equipos todavía, solo el modelo de datos lo deja abierto.
- No se implementa aún un algoritmo de planificación con IA compleja: `PlanningEngine` nace como motor basado en reglas, extensible.
