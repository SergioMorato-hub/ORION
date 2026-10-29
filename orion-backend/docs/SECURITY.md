# ORION — Seguridad

## Autenticación

- Passwords con **Argon2id** (nunca texto plano, nunca bcrypt con cost bajo).
- Access token JWT de vida corta (15 min) + refresh token opaco de vida larga (30 días), almacenado como `tokenHash` en `Session`, nunca en claro.
- Refresh token rotation: cada uso del refresh token lo invalida y emite uno nuevo; reuso de un refresh token ya rotado revoca toda la sesión (señal de robo de token).
- Logout revoca la `Session` (campo `revokedAt`).

## Autorización

- Roles: `USER` ahora, `ADMIN` preparado en el modelo pero sin funcionalidad todavía.
- **Toda** query de aplicación debe ir scoped por `userId` extraído del token verificado — nunca confiar en un `userId` que venga en el body/params del cliente.
- Las tools del asistente heredan el `userId` de la `Conversation`/`Message` autenticada, nunca de un argumento generado por el LLM.

## Integraciones externas

- Telegram: allowlist explícita de IDs numéricos; el worker inicia long polling hacia Telegram y no expone webhook.
- WhatsApp: verificación de firma `X-Hub-Signature-256` con el app secret, y verificación del `hub.challenge` en el GET inicial.
- Ningún webhook futuro ejecuta lógica de negocio antes de validar la firma/token.

## Protección de API

- CORS restringido a los orígenes del frontend conocido.
- Headers de seguridad (Helmet-equivalente para Fastify).
- Rate limiting por IP/usuario en: login, register, password reset, webhooks futuros, `/api/assistant/message`.
- Protección contra mass assignment: los schemas Zod de entrada son explícitos (allow-list de campos), nunca se hace spread directo del body sobre el modelo Prisma.
- Validación de `body`/`params`/`query` en todos los endpoints.

## LLM y datos

- El LLM nunca tiene acceso directo a PostgreSQL ni a credenciales.
- El LLM nunca ejecuta comandos generados por sí mismo: todo tool call pasa por Validator + Authorization antes de tocar un Application Service.
- El contexto enviado al LLM se minimiza (ver ASSISTANT.md) para reducir superficie de fuga de datos entre conversaciones/usuarios.

## Secrets

- Todos los secrets (DB, JWT signing key, tokens de Telegram/WhatsApp, API keys de LLM) vía variables de entorno (`.env`, con `.env.example` versionado y sin valores reales).
- Nunca hardcodear API keys, passwords o tokens en el código ni en el repositorio.

## Logging

Se registran: requests, tiempos de respuesta, errores, eventos de webhook, operaciones del asistente, jobs en background.
**Nunca** se registran: passwords, tokens completos (solo hashes o los últimos caracteres), secretos, contenido sensible innecesario del usuario más allá de lo imprescindible para depurar.

## Checklist mínimo antes de producción (Fase 10)

- [ ] Auditoría de scoping por `userId` en todos los endpoints
- [ ] Revisión de rate limiting en endpoints públicos
- [ ] Pentest básico de webhooks (replay, payload malformado, firma inválida)
- [ ] Revisión de qué se loguea
- [ ] Rotación de secrets documentada
