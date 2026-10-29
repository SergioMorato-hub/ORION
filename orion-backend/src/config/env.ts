import "dotenv/config";
import { z } from "zod";

const jwtSecretSchema = z
  .string()
  .min(32, "debe tener al menos 32 caracteres")
  .refine(
    (secret) => !/^(change-me|local-development-)/i.test(secret),
    "debe sustituir el valor predeterminado por una clave aleatoria",
  );

/**
 * Única fuente de verdad para la configuración por entorno.
 * Falla rápido y con un mensaje claro si falta algo crítico,
 * en vez de descubrirlo a medio arranque.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL es obligatorio"),
  REDIS_URL: z.string().min(1, "REDIS_URL es obligatorio"),

  JWT_ACCESS_SECRET: jwtSecretSchema,
  JWT_REFRESH_SECRET: jwtSecretSchema,
  JWT_ACCESS_TTL: z.string().default("15m"),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),

  CORS_ORIGIN: z.string().default("http://localhost:5173"),

  LLM_PROVIDER: z.literal("ollama").default("ollama"),
  OLLAMA_BASE_URL: z.string().url().default("http://localhost:11434"),
  OLLAMA_MODEL: z.string().min(1).default("qwen2.5:7b-instruct-q4_K_M"),
  LLM_CONTEXT_SIZE: z.coerce.number().int().min(512).max(131072).default(8192),
  LLM_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.1),
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(8192).default(512),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(180_000),
  LLM_MAX_CONCURRENT_REQUESTS: z.coerce.number().int().min(1).max(4).default(1),
  LLM_MAX_QUEUED_REQUESTS: z.coerce.number().int().min(0).max(16).default(2),
  ASSISTANT_MAX_PLAN_STEPS: z.coerce.number().int().min(2).max(10).default(5),
  ASSISTANT_MAX_ITERATIONS: z.coerce.number().int().min(1).max(10).default(3),
  ASSISTANT_MAX_MODEL_CALLS: z.coerce.number().int().min(1).max(12).default(4),
  ASSISTANT_MAX_TOOL_CALLS: z.coerce.number().int().min(1).max(20).default(5),
  ASSISTANT_MAX_TURN_MS: z.coerce.number().int().min(1_000).max(180_000).default(180_000),
  TELEGRAM_MODE: z.literal("polling").default("polling"),
  TELEGRAM_BOT_TOKEN: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  TELEGRAM_ALLOWED_USER_IDS: z
    .string()
    .default("")
    .transform((value) => value.split(",").map((id) => id.trim()).filter(Boolean))
    .pipe(z.array(z.string().regex(/^\d+$/, "Telegram user IDs must be numeric"))),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
}).superRefine((env, ctx) => {
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["JWT_REFRESH_SECRET"],
      message: "JWT_REFRESH_SECRET debe ser distinto de JWT_ACCESS_SECRET",
    });
  }
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.error("❌ Configuración de entorno inválida:");
    for (const issue of parsed.error.issues) {
      // eslint-disable-next-line no-console
      console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
    }
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
export const isProduction = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
