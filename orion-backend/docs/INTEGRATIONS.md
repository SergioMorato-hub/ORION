# ORION — Integraciones

## Principio

Cada integración vive en `modules/integrations/<channel>/` e implementa el mismo contrato de adaptador:

```
interface ChannelAdapter {
  normalizeIncoming(rawPayload): NormalizedIncomingMessage
  sendOutgoing(message: OutboundMessage): Promise<void>
  verifyWebhook?(req): boolean   // whatsapp
}
```

Ningún módulo de negocio importa nada de `integrations/`. La comunicación va siempre a través de `InboundMessage`/`OutboundMessage` (ver RELIABILITY.md).

## Telegram

- Vinculación de cuenta: en Ajustes → Telegram, el usuario autenticado consulta el estado, genera un código de un solo uso y validez de 10 minutos con `POST /api/integrations/telegram/connect`, y lo envía al bot en un chat privado como `/start <code>`. El código se devuelve una vez; Redis conserva solo su SHA-256, invalida el código anterior del mismo usuario y lo consume atómicamente. Se crea `ExternalAccount(provider=telegram, providerUserId=<telegram_user_id>)`, cuya restricción única evita vincular una identidad Telegram a varias cuentas ORION. `GET /api/integrations/telegram/status` informa del estado y la expiración; `DELETE /api/integrations/telegram/connection` desvincula la cuenta autenticada.
- Recepción: el proceso worker usa la Bot API `getUpdates` en long polling saliente. No se registra ni se expone un webhook de Telegram.
- Modo de transporte: `TELEGRAM_MODE=polling`; el worker inspecciona `getWebhookInfo` y se detiene sin borrar un webhook previo. Para migrar, revisa `getWebhookInfo` y llama manualmente a `deleteWebhook` con `drop_pending_updates=false`; no se eliminan updates pendientes automáticamente.
- Control de acceso: cualquier usuario puede enviar un comando privado `/start <código>` para vincularse. Después, sus mensajes son aceptados al estar asociados a la cuenta. `TELEGRAM_ALLOWED_USER_IDS` es opcional y permite conservar mensajes sin vincular de usuarios preautorizados; otros mensajes no vinculados se marcan `IGNORED` sin persistir su texto ni responderles. Los comandos de vinculación se guardan con el hash del código, nunca con el valor original.
- Assistant Core: el worker envía los mensajes al `OllamaProvider` local, valida argumentos con Zod y ejecuta herramientas con el usuario enlazado. Hay soporte para tareas, proyectos, hábitos, estadísticas, consulta de agenda y planificación determinista. Las mutaciones y la respuesta outbox se persisten en la transacción del inbox.
- Coordinación: un lock Redis con renovación impide que dos procesos del mismo bot consulten `getUpdates` simultáneamente. El offset avanza solo después de persistir y encolar cada update.
- Recuperación: al arrancar, el worker reencola mensajes y respuestas outbox pendientes; los mensajes y envíos en estado de procesamiento que llevan más de cinco minutos se vuelven recuperables. La restricción única del inbox y el outbox, más la reclamación atómica, evitan duplicar tareas o crear varias respuestas.
- Reintentos: errores de red y límites 429 respetan `retry_after` cuando Telegram lo proporciona y usan backoff exponencial en otros casos.
- Salida: Bot API `sendMessage` desde el worker outbox. Configura `TELEGRAM_BOT_TOKEN`; `TELEGRAM_ALLOWED_USER_IDS` es opcional. Telegram no garantiza retener indefinidamente updates mientras el servidor está apagado; una vez que dejan de estar disponibles en `getUpdates`, ORION no puede recuperarlos.
- Privacidad/red: Telegram y la descarga inicial de las imágenes/modelo requieren Internet. El transporte de mensajes pasa por Telegram; la lógica, los datos y la inferencia se mantienen en los servicios locales. No se crea ni borra un webhook automáticamente.

## WhatsApp (Cloud API / WhatsApp Business Platform)

Solo API oficial. Prohibido cualquier método no oficial (scraping, librerías que emulan WhatsApp Web) por riesgo de bloqueo de cuenta.

- Verificación de webhook: `GET /api/webhooks/whatsapp` responde al `hub.challenge` con el verify token configurado por entorno.
- Recepción: `POST /api/webhooks/whatsapp`, valida la firma (`X-Hub-Signature-256`), persiste `InboundMessage`, responde `200` rápido.
- Vinculación de cuenta: similar a Telegram, vía `linkingCode` enviado como primer mensaje al número de negocio.
- Offline recovery: documentar la política real de reintentos de Meta antes de Fase 8 (ver RELIABILITY.md).
- Salida: Cloud API `/messages` endpoint desde el worker de outbox.
- Rate limiting propio de Meta: el worker de outbox debe respetar los límites de envío (mensajes por segundo/plantillas fuera de ventana de 24h) — a modelar como política de reintento específica de WhatsApp.

## Web

No es un "canal externo" en sentido estricto: `POST /api/assistant/message` autenticado crea directamente un `Message` en la `Conversation` del usuario y pasa por el mismo `AssistantService`. No necesita `InboundMessage`/idempotencia de proveedor porque no hay reintentos de terceros ni riesgo de pérdida (la petición HTTP es síncrona y autenticada).

## Seguridad de integraciones

- Todos los tokens/secrets (Telegram bot token, WhatsApp access token, verify token, app secret) vía variables de entorno, nunca en código ni en el repo.
- Telegram no recibe conexiones entrantes; la verificación del update procede de la conexión iniciada por el propio worker hacia Telegram. Solo los IDs de la allowlist se envían a la cola/Assistant.
- Los webhooks futuros de WhatsApp requieren verificación de firma y rate limiting antes de persistir nada.

## Futuras integraciones (no implementar ahora)

Google Calendar, Outlook, Apple Calendar, Gmail, Slack, Discord, email, voz. El contrato `ChannelAdapter` y el modelo `Calendar`/`CalendarEvent` ya dejan sitio para ellas sin rediseño.
