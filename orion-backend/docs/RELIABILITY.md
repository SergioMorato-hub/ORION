# ORION — Fiabilidad

## Principio general

ORION **no es infraestructura cloud 24/7**. Correrá en un servidor doméstico que puede apagarse durante horas. Se asume conectividad intermitente como caso normal, no como excepción. Regla: **ningún mensaje del usuario debe perderse**, y ninguna respuesta de ORION debe perderse tampoco.

```
mensaje → proveedor externo → pendiente de entrega/recuperación
        → servidor vuelve online → ingestión → persistencia → procesamiento
```

## Separar recepción de procesamiento

El receptor de mensajes **nunca** hace el trabajo completo:

```
Telegram long polling → guardar InboundMessage (idempotente) → confirmar offset
                    → procesamiento asíncrono vía cola
```

Telegram polling conserva el offset hasta que cada update se ha persistido y encolado; el ciclo de recepción no ejecuta el LLM.

## InboundMessage — capa de ingestión

```
id, provider (telegram|whatsapp|web), externalMessageId, externalConversationId,
externalUserId, userId (resuelto vía ExternalAccount, nullable si no vinculado aún),
messageType, content, rawPayload (JSONB), receivedAt, providerTimestamp,
status (RECEIVED|PENDING|PROCESSING|PROCESSED|FAILED|RETRYING|IGNORED),
processedAt, failedAt, retryCount, lastError, createdAt, updatedAt

UNIQUE(provider, externalMessageId)
```

`rawPayload` conserva el payload original completo — permite reprocesar/depurar sin depender de que el proveedor lo reenvíe.

## Idempotencia

Constraint `UNIQUE(provider, externalMessageId)` a nivel de base de datos, no solo a nivel de aplicación. Si el mismo `externalMessageId` llega dos veces (reintento del proveedor), el segundo insert falla silenciosamente (`ON CONFLICT DO NOTHING`) y no se vuelve a encolar. Esto es obligatorio, no una optimización.

## Cola de procesamiento

```
InboundMessage → Queue (BullMQ) → Worker → Assistant → Intent → Tool → Database
```

Permite que un mensaje quede legítimamente pendiente sin bloquear nada, y que el procesamiento se reintente con backoff si falla (LLM caído, DB caída, etc.).

## Recuperación al arrancar

```
SERVER START → DB connection → Queue connection → MessageRecoveryService
  → buscar InboundMessage en estado PENDING/RETRYING/FAILED-recuperable
  → reencolar en orden → procesar
  → buscar OutboundMessage pendientes → reencolar
  → marcar sistema READY
```

`MessageRecoveryService` es un servicio explícito, no un side-effect oculto del arranque: se puede invocar también manualmente y se audita vía logs.

## Procesamiento cronológico por conversación

Varios mensajes de una misma `(provider, externalConversationId)` deben procesarse en orden, aunque lleguen o se recuperen desordenados. Se ordenan por `providerTimestamp` (y secuencia del proveedor si existe) antes de encolarlos para esa conversación, y se procesan con concurrencia 1 *por conversación* (BullMQ permite `groupKey`/colas por conversación o un lock corto) para evitar carreras entre mensajes relacionados ("añade X" → "ponlo a las 10" → "y es urgente").

## Event time vs processing time

Se distinguen siempre tres instantes:
- `providerTimestamp`: cuándo el usuario envió el mensaje (según el proveedor).
- `receivedAt`: cuándo ORION lo persistió.
- `processedAt`: cuándo se ejecutó realmente.

Expresiones relativas ("mañana", "esta tarde") se resuelven contra `providerTimestamp` + timezone del usuario **en ese momento**, nunca contra la hora de procesamiento. Ejemplo: mensaje enviado 23:50, procesado al día siguiente a las 08:00 → "mañana" sigue siendo el día siguiente al envío, no al procesamiento.

## Outbound / Transactional Outbox

El problema simétrico: ORION procesa un mensaje tarde y necesita responder, pero puede volver a caerse antes de enviarlo.

```
id, userId (nullable for replies to unlinked Telegram chats), channel, conversationId (nullable), content, relatedInboundMessageId (nullable),
status (PENDING|SENDING|SENT|FAILED|RETRYING), retryCount, lastError,
createdAt, updatedAt
UNIQUE(relatedInboundMessageId) — máximo una respuesta outbox por mensaje entrante
```

Patrón: cuando una acción implica cambio en DB **y** mensaje externo (ej. crear `Task` + `Reminder` + respuesta por WhatsApp), ambas cosas se escriben en la **misma transacción** de Postgres (el registro de `Task`/`Reminder` y el `OutboundMessage` en estado `PENDING`). Un worker separado procesa la cola de salida. Si el envío externo falla, el dato de negocio ya está persistido de forma consistente; solo se reintenta el envío.

## Retries y Dead Letter Queue

Backoff exponencial acotado (ej. 30s → 2min → 10min → ... máximo N intentos configurables por tipo de job). Tras agotar reintentos → `FAILED` + entrada en Dead Letter Queue para revisión manual. Nunca reintentos infinitos.

## Recuperación por canal

- **Telegram**: se usa `getUpdates` con offset confirmado después de persistir. La retención de updates es limitada y no se garantiza recuperación indefinida tras largos periodos offline. Si `getWebhookInfo` muestra un webhook existente, el poller se detiene; la migración requiere una acción manual `deleteWebhook` con `drop_pending_updates=false`.
- **WhatsApp Cloud API**: documentar la política real de reintentos de webhook de Meta antes de implementar la integración.

El diseño asume el caso pesimista: el proveedor puede no conservar indefinidamente updates que ORION aún no recibió.

## Test obligatorio: `offline-messaging.test.ts`

Debe simular, como mínimo:
1. Servidor "apagado" (worker no arrancado) mientras Telegram conserva 3 mensajes que el poller mock recupera al reiniciar.
2. Servidor arranca → recovery → procesamiento en orden → tareas creadas correctamente → respuesta enviada.
3. Mensajes duplicados (mismo `externalMessageId`) → no se duplica nada.
4. Mensajes fuera de orden al llegar → se procesan en el orden correcto por `providerTimestamp`.
5. LLM, Redis y PostgreSQL temporalmente caídos → el mensaje queda `RETRYING`, no se pierde, y se recupera al volver el servicio.

## Healthchecks

```
GET /health   → liveness
GET /ready    → DB + Redis + workers conectados
```
Usados tanto por Docker healthcheck como por `MessageRecoveryService` para no empezar a reencolar antes de que todas las dependencias estén listas.
