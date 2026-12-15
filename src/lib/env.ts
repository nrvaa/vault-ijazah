import "server-only";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NEXT_PUBLIC_APP_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  RELAYER_SERVICE_URL: z.string().url().optional(),
  RELAYER_SERVICE_TOKEN: z.string().min(32).optional(),

  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  RATE_LIMIT_VERIFY_MAX: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
}).superRefine((env, context) => {
  if (Boolean(env.RELAYER_SERVICE_URL) !== Boolean(env.RELAYER_SERVICE_TOKEN)) {
    context.addIssue({
      code: "custom",
      message: "RELAYER_SERVICE_URL dan RELAYER_SERVICE_TOKEN harus diatur bersama.",
      path: ["RELAYER_SERVICE_TOKEN"],
    });
  }
});

const chainSchema = z.object({
  RPC_URL: z.string().url(),
  CHAIN_ID: z.coerce.number().int().positive(),
  DIPLOMA_REGISTRY_ADDRESS: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  ISSUER_RELAYER_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "harus 0x + 64 karakter hex").optional(),
});

export type ServerEnv = z.infer<typeof schema>;
export type ChainEnv = z.infer<typeof chainSchema>;

let cached: ServerEnv | undefined;
let cachedChain: ChainEnv | undefined;

function parseEnv<T>(envSchema: z.ZodType<T>): T {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Konfigurasi environment tidak valid:\n${issues}`);
  }
  return parsed.data;
}

/** Validasi env aplikasi secara lazy agar `next build` tidak gagal tanpa secret. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  cached = parseEnv(schema);
  return cached;
}

/** Env blockchain terpisah agar service yang hanya membaca chain tidak menerima private key. */
export function chainEnv(): ChainEnv {
  if (cachedChain) return cachedChain;
  cachedChain = parseEnv(chainSchema);
  return cachedChain;
}
