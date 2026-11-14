# Prompts para GitHub Copilot (VS Code) — Modo Trading de Pepper

Basados en `TRADING_MODE.md` v4.

## Cómo usarlos

1. Copia `TRADING_MODE.md` a `docs/TRADING_MODE.md` en el repo de Orion (Copilot no ve el proyecto de Claude).
2. Crea `.github/copilot-instructions.md` con el **Bloque A**.
3. Usa Copilot Chat en **modo Agent**. Un prompt cada vez. Revisa el diff y ejecuta los tests antes de pasar al siguiente.
4. Orden: A → 1 → 2 → 3 → 4 → 5 → 6. **Antes del prompt 6 hay que haber rellenado y congelado C1–C14** (§7.8). Los prompts 7–9 son posteriores a la fase 1.
5. Si un prompt le pide algo que contradice el doc, manda el doc. Si no sabe un valor, que lo deje como `PENDIENTE` y falle, no que lo invente.

Decisión de diseño que asumen estos prompts: **una sola implementación de las reglas de trading, en TypeScript**. Python solo genera forecasts (Kronos) y los guarda; el Strategy Engine, el Risk Guard, el PaperBroker y el backtest consumen esos forecasts desde TS. Así el backtest y el sistema en vivo ejecutan exactamente el mismo código.

---

## Bloque A — `.github/copilot-instructions.md`

~~~markdown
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
~~~

---

## Prompt 1 — Spike de Kronos (fase 0)

~~~text
Lee #file:docs/TRADING_MODE.md (secciones 3, 4 y 6.1) y #file:.github/copilot-instructions.md.

Antes de escribir código, inspecciona la estructura del repo y propón dónde colocar un servicio Python nuevo `services/trading-forecast/`. Sigue las convenciones existentes.

Objetivo: un script de prueba (fase 0) que cargue Kronos-small, obtenga velas de 1 h de un par EUR de Bitvavo y genere 100 trayectorias a 24 h.

Requisitos:
1. Usa el repo oficial `shiyu-coder/Kronos` (README) para cargar modelo y tokenizer con `from_pretrained`. Verifica los nombres exactos de los modelos en Hugging Face; no los supongas.
2. Velas: solo la API REST pública de Bitvavo, con peticiones GET, sin credenciales. Consulta su documentación para el endpoint de velas, formato y límites. Parámetro para el par (por defecto BTC-EUR).
3. Predicción: `KronosPredictor` con lookback ≤ 512 velas, `pred_len=24`, `sample_count=100`. Pasa open, high, low, close y volume.
4. Reproducibilidad: fija y guarda el `seed`, la versión del modelo y del tokenizer.
5. Persistencia: guarda cada predicción como una línea de un JSONL append-only con: instrumento, `bar_close_ts`, horizonte, seed, versiones, las 100 trayectorias de cierre, percentiles p10/p50/p90 por paso y `p_up_bruta` (fracción de trayectorias que termina por encima del último cierre, SIN costes).
6. Gráfico: abanico de trayectorias con mediana y p10–p90, guardado como PNG.
7. Mide y muestra tiempo de inferencia y VRAM usada (GPU RTX 4060, 8 GB). Debe funcionar también en CPU con un flag.
8. No calcules P&L ni decisiones de compra/venta. Solo forecast.

Fuera de alcance: Prisma, BullMQ, API, estrategia, backtest.

Criterios de aceptación: el script se ejecuta con un comando documentado en un README corto, genera el JSONL y el PNG, y hay tests (pytest) para el cálculo de `p_up_bruta` y percentiles con datos sintéticos.
~~~

---

## Prompt 2 — Pruebas de seguridad en CI (§7.9), primero y como red de seguridad

~~~text
Lee #file:docs/TRADING_MODE.md (sección 7.9 y principio de la sección 7) y #file:.github/copilot-instructions.md.

Objetivo: dejar montadas desde ya las pruebas que garantizan que Pepper no puede ejecutar órdenes reales ni contiene credenciales de trading. Después, todo el código de trading se escribirá bajo estas pruebas.

Primero inspecciona el CI actual y propón cómo integrarlo. Implementa:
1. Test estático (Vitest o script en CI) que escanee `src/` y `services/` y falle si encuentra: llamadas a endpoints privados o autenticados de exchanges (órdenes, balance, retiradas, cuenta), construcción de cabeceras o firmas de autenticación de exchange, o imports de SDKs de trading con ejecución de órdenes. La lista de denegación vive en un fichero del repo y es fácil de ampliar.
2. Escaneo de secretos en pre-commit y CI (por ejemplo gitleaks). Config incluida.
3. Validador de config Zod estricto para el módulo de trading que falle al arrancar si hay variables de entorno de claves de trading.
4. Test de contrato: enumera las implementaciones de la interfaz `Broker` y falla si hay alguna distinta de `PaperBroker`. Crea la interfaz `Broker` mínima y el `PaperBroker` vacío solo para que el test tenga algo que comprobar.
5. Test de la frontera del LLM: el esquema de tools del Tool Orchestrator no contiene ninguna tool que cree órdenes. Añade casos con mensajes tipo "compra BTC ahora" y con intentos de inyección de instrucciones.
6. `CODEOWNERS` para los módulos de broker y de acceso al exchange.
7. Auditoría del lockfile y lista de paquetes prohibidos.

Para cada prueba, incluye un test negativo: introduce deliberadamente un caso prohibido en un fixture y comprueba que la prueba FALLA.

Fuera de alcance: lógica de trading real.
Criterios de aceptación: el CI pasa en verde con el código actual y falla con cada fixture prohibido.
~~~

---

## Prompt 3 — Datos públicos y control de calidad (§4 y §7.1)

~~~text
Lee #file:docs/TRADING_MODE.md (secciones 4, 7.1 puntos 6 y 10) y #file:.github/copilot-instructions.md.

Objetivo: capa de datos de mercado de solo lectura con un Data Quality Gate, en `services/trading-forecast/`.

Requisitos:
1. `PublicMarketDataClient`: único punto de acceso al exchange. Solo expone: velas OHLCV, libro de órdenes y ticker. Allowlist de rutas públicas, solo GET. Cualquier otra petición lanza error. No acepta credenciales por diseño. Si usas `ccxt`, se instancia sin apiKey/secret y solo detrás de este wrapper.
2. Descarga paginada de histórico de velas de 1 h con respeto a los límites del proveedor y reintentos con backoff. Guarda en Parquet o SQLite con clave `(instrument, timestamp)` y de forma idempotente.
3. Data Quality Gate: una función pura que recibe una ventana de velas y devuelve `{valid, issues[]}`. Comprueba huecos, duplicados, volumen cero, OHLC incoherente (high < low, etc.), saltos de precio de más de N desviaciones y desfase de timestamp. N, el hueco máximo y el desfase máximo NO se fijan en código: vienen de configuración y son `PENDIENTE` (C10) hasta que se definan; si faltan, el gate falla de forma explícita.
4. Una vela inválida produce `valid=false` con los `reason_codes` (`DATA_QUALITY`, `STALE_DATA`) y nunca se interpola en silencio.

Fuera de alcance: Kronos, estrategia, backtest.
Criterios de aceptación: tests con ventanas sintéticas que cubran cada tipo de problema; un test que demuestre que el cliente rechaza POST/DELETE y rutas fuera de la allowlist.
~~~

---

## Prompt 4 — Strategy Engine y configuración congelable (§6.2 y §7.8)

~~~text
Lee #file:docs/TRADING_MODE.md (secciones 6.2, 7.2, 7.7 y 7.8) y #file:.github/copilot-instructions.md.

Objetivo: el Strategy Engine como librería TypeScript pura y determinista, más el sistema de configuración congelable. Sin base de datos ni red.

Requisitos:
1. `evaluate(input, config) -> Decision`. `input` incluye: la distribución del forecast (N trayectorias de cierre, y OHLC si existe), la posición actual, el régimen, el estado del modelo, los costes y el tiempo actual como parámetro. Sin `Date.now()` ni aleatoriedad dentro.
2. Para cada trayectoria aplica stop, take-profit y tiempo máximo sobre su camino y calcula `r_neto_i = retorno_bruto − (comisión_entrada + comisión_salida + spread + slippage)`. Devuelve `E_net`, `median_net`, `p_win_net`, `p10_net`, `CVaR10_net`.
3. Reglas BUY/SELL/HOLD exactamente como en 6.2. Cada descarte devuelve su `reason_code` (`NEGATIVE_NET_EDGE`, `TAIL_RISK`, `VOLUME_FILTER`, `REGIME_BLOCK`, `MODEL_BLOCKED`, `DATA_QUALITY`, `COOLDOWN`, `POSITION_OPEN`, `RISK_GUARD`). Una decisión puede acumular varios.
4. Configuración: esquema Zod estricto. Cada parámetro de la tabla C1–C14 admite el valor literal `PENDIENTE`. `evaluate` lanza un error explícito si se usa un parámetro `PENDIENTE`. No pongas valores por defecto para ninguno.
5. Congelación: fichero `trading-criteria.v1.json` y utilidad que calcula y verifica su hash. Función `assertFrozen()` que falla si queda algún `PENDIENTE` o si el hash difiere del congelado. Cambiar un criterio exige una versión nueva.
6. Régimen (7.2): interfaz `RegimeClassifier` y una implementación cuyos umbrales vienen de configuración (`PENDIENTE` por ahora).

Fuera de alcance: persistencia, Prisma, PaperBroker, backtest, LLM.
Criterios de aceptación: tests con fixtures calculados a mano (incluye un caso donde la dirección acierta pero `E_net` es negativo por costes), test de determinismo (misma entrada, misma salida) y test de que `PENDIENTE` hace fallar.
~~~

---

## Prompt 5 — PaperBroker y Risk Guard (§7.0 y §7.3)

~~~text
Lee #file:docs/TRADING_MODE.md (secciones 7.0 y 7.3) y #file:.github/copilot-instructions.md.

Objetivo: `PaperBroker` y `RiskGuard` como módulos puros en TypeScript, sin base de datos.

Requisitos:
1. `PaperBroker` implementa la interfaz `Broker` ya existente. Simula: comisiones maker/taker, spread, slippage configurable, ejecuciones parciales según liquidez disponible, stops y gaps, P&L realizado y no realizado, y registro completo de operaciones. Todos los resultados son netos de costes.
2. En modo backtest usa el modelo de costes conservador (comisión + spread + slippage fijo). Deja una interfaz `LiquidityModel` para usar el libro público en paper en vivo; implementa solo la versión simple ahora.
3. `RiskGuard`: máximo % de cartera por posición y por día, stop obligatorio, pausa de señales por pérdida diaria/semanal, control de exposición agregada por correlación. Todos los límites vienen de configuración (`PENDIENTE` hasta que se congelen C1, C2, C14).
4. El RiskGuard puede vetar cualquier decisión del Strategy Engine y nada puede saltárselo, tampoco el régimen.
5. El PaperBroker no hace ninguna llamada de red.

Fuera de alcance: Bitvavo real, base de datos, backtest.
Criterios de aceptación: tests de ejecución parcial, stop con gap, comisiones y costes en P&L, veto del RiskGuard, y que no existe ninguna otra implementación de `Broker` (el test de contrato del prompt 2 sigue en verde).
~~~

---

## Prompt 6 — Backtest con walk-forward anidado (§7.5) — requiere criterios congelados

~~~text
Lee #file:docs/TRADING_MODE.md (secciones 7.1, 7.4, 7.5 y 7.8) y #file:.github/copilot-instructions.md.

Prerrequisito: `trading-criteria.v1.json` está completo y congelado. Si `assertFrozen()` falla, el runner debe negarse a ejecutarse y explicar qué falta.

Objetivo: el runner de backtest en TypeScript que consume forecasts ya generados (JSONL del servicio Python) y velas históricas, y ejecuta exactamente el mismo Strategy Engine, RiskGuard y PaperBroker que usará el sistema en vivo.

Requisitos:
1. Particiones cronológicas con un hold-out final intocable, bucle externo walk-forward y bucle interno anidado para elegir umbrales y recalibración. El tramo de test externo nunca se usa para decidir nada.
2. Purga y embargo de al menos el horizonte entre entrenamiento, validación y test.
3. Kronos, el baseline (por ejemplo regresión logística o LightGBM sobre features de volumen y precio, generado en Python) y Buy & Hold se evalúan con el mismo Strategy Engine, los mismos costes y los mismos tramos.
4. Registra cada configuración y horizonte probados en `ExperimentRun`, con el número total de variantes probadas en el informe.
5. Métricas con intervalos de confianza mediante block bootstrap: rentabilidad neta, expectancy, drawdown, win rate, Brier, ECE y diagrama de fiabilidad, todo desglosado por régimen.
6. Informe final que compara con las condiciones de §7.4 y dice explícitamente qué se cumple y qué no. No emite una conclusión de "estrategia aprobada" por rentabilidad positiva sola.
7. El hold-out solo se evalúa con un comando explícito, una vez, y deja constancia de que se ha usado.

Fuera de alcance: servicio en vivo, Prisma, Pepper.
Criterios de aceptación: test de que no hay fuga (los datos de test no aparecen en entrenamiento ni validación, incluyendo la purga), test de que el runner se niega con criterios sin congelar o con hash distinto, y un backtest de humo sobre datos sintéticos con resultado conocido.
~~~

---

## Prompts posteriores (tras superar la fase 1)

### Prompt 7 — Servicio, persistencia y Decision Log (fase 2)
~~~text
Lee #file:docs/TRADING_MODE.md (secciones 5, 7.7 y 9) y #file:.github/copilot-instructions.md.

Inspecciona el esquema Prisma actual y propón antes los cambios. Añade `TradingInstrument`, `Forecast`, `Decision`, `DecisionOutcome`, `PaperOrder`, `Position`, `ExperimentRun`, `BacktestRun`, `ModelHealthSnapshot` y `TradingConfig` (versionada y congelable).
`Decision` es append-only: sin UPDATE ni DELETE por permisos de base de datos, y las correcciones son registros nuevos. El resultado real va en `DecisionOutcome`.
Expón el Forecast Engine como servicio FastAPI y conéctalo con un job de BullMQ por cierre de vela e idempotencia por `(instrument, bar_close_ts, horizon)`. Si el dato está obsoleto, no opera. No hace catch-up de órdenes antiguas.
Criterios: tests de idempotencia, de stale-data, de que el log no admite UPDATE/DELETE y de que una decisión pasada se reproduce con las trayectorias guardadas. Los tests de §7.9 siguen en verde.
~~~

### Prompt 8 — Model Health Monitor (§7.6)
~~~text
Lee #file:docs/TRADING_MODE.md (sección 7.6) y #file:.github/copilot-instructions.md.

Implementa el Model Health Monitor como proceso determinista: precisión, calibración, deriva de datos (PSI o KS) y rendimiento sobre ventana móvil, con estados HEALTHY, WARNING y BLOCKED. Longitudes de ventana y umbrales vienen de configuración (C11, PENDIENTE hasta congelar).
En BLOCKED: no se generan nuevas señales de compra, se siguen emitiendo avisos de salida y stop de posiciones abiertas, se avisa por Telegram con el motivo y se registra en el Decision Log. La reactivación no es automática: exige ventana de recuperación y confirmación explícita del usuario.
Criterios: tests de cada transición de estado, de que BLOCKED bloquea el Strategy Engine con `MODEL_BLOCKED` y de que los avisos de salida siguen saliendo.
~~~

### Prompt 9 — Pepper y dashboard de solo lectura (§8 y §8.1)
~~~text
Lee #file:docs/TRADING_MODE.md (secciones 8 y 8.1) y #file:.github/copilot-instructions.md.

Añade los intents `trading_status`, `trading_pause`, `trading_resume`, `explain_last_signal`, `trading_report` y `trading_model_health`, integrados en el Tool Orchestrator con esquemas Zod. Inspecciona antes cómo se integran los intents actuales y no rompas el parser determinista ni `assistant-reliability.test.ts`.
Autonomía: consultar y pausar, automático; reanudar o cambiar parámetros, siempre con confirmación. El LLM solo redacta explicaciones a partir de datos estructurados ya calculados y no puede crear órdenes, cambiar parámetros ni reactivar un modelo bloqueado.
Expón la API `GET /api/trading/*` de solo lectura con los bloques de §8.1 (capital, P&L neto, drawdown, operaciones, win rate y expectancy, señales con descartes, calibración, estado del modelo, comparación con Buy & Hold y baseline) y filtros por par, horizonte, régimen y versiones. Toda cifra lleva su intervalo o "datos insuficientes", distingue backtest, paper y señales seguidas manualmente, e incluye el aviso "La rentabilidad histórica no garantiza resultados futuros".
Criterios: tests de los intents, de la frontera del LLM y de que la API no ofrece ningún método de escritura sobre operaciones.
~~~
