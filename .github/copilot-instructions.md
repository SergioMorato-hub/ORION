# Contexto
Orion es un backend Node.js/TypeScript (Fastify, Prisma, PostgreSQL, Redis/BullMQ, Zod, Pino, Vitest, Docker Compose). Pepper es su asistente. Estamos añadiendo un "modo trading" de solo paper trading y señales para operación manual.

# Especificación
La fuente de verdad es `docs/TRADING_MODE.md`. Si algo contradice ese documento, manda el documento. No inventes parámetros: cualquier umbral, coste o límite que el documento no fije se modela como `PENDIENTE` y el código debe fallar de forma explícita si se usa sin valor.

# Reglas inviolables
- NUNCA código que ejecute órdenes reales, ni que llame a endpoints privados/autenticados de un exchange, ni que lea, guarde o pida credenciales de trading. Solo datos públicos de mercado.
- La única implementación de `Broker` es `PaperBroker`.
- El LLM NO interviene en decisiones de trading ni puede crear órdenes. Las decisiones salen de reglas deterministas.
- Reglas deterministas, versionadas y auditables: misma entrada + misma config = misma decisión. Sin aleatoriedad ni reloj del sistema dentro de las reglas (el tiempo entra como parámetro).
- Todo resultado se calcula neto de costes (comisión, spread, slippage).
- Toda predicción y decisión (BUY, SELL, HOLD y descartes con su `reason_code`) se registra en un log append-only.
- Nunca presentes rentabilidad histórica como garantía de resultados futuros.

# Estilo
- TypeScript estricto, validación con Zod (`.strict()`), logs con Pino, tests con Vitest.
- Python 3.10+, type hints, pytest, ruff.
- Diffs pequeños y revisables. No refactorices código no relacionado. No toques el parser determinista del asistente ni `assistant-reliability.test.ts` salvo que el prompt lo pida.
- Todo cambio lleva tests. Si algo es ambiguo, pregunta antes de implementar.
