import { registryReachable } from "@/lib/chain/registry";
import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 5_000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS))]);
}

async function check(fn: () => Promise<boolean>): Promise<"ok" | "fail"> {
  try {
    return (await withTimeout(fn())) ? "ok" : "fail";
  } catch {
    return "fail";
  }
}

/**
 * Health check.
 *  - GET /api/health          : proses hidup (Docker HEALTHCHECK, ZAP, load balancer).
 *  - GET /api/health?deep=1   : env valid, Supabase dan kontrak di blockchain bisa dijangkau.
 *    Dipakai job deploy: bila gagal setelah deploy, production otomatis di-rollback.
 * Respons tidak memuat detail error/konfigurasi agar tidak membocorkan informasi.
 */
export async function GET(request: Request) {
  const time = new Date().toISOString();
  if (new URL(request.url).searchParams.get("deep") !== "1") {
    return Response.json({ status: "ok", time });
  }

  let envOk = true;
  try {
    serverEnv();
  } catch {
    envOk = false;
  }

  const checks = {
    env: envOk ? ("ok" as const) : ("fail" as const),
    supabase: envOk
      ? await check(async () => {
          const env = serverEnv();
          const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`, {
            headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
            cache: "no-store",
          });
          return res.ok;
        })
      : ("fail" as const),
    blockchain: envOk ? await check(registryReachable) : ("fail" as const),
  };

  const healthy = Object.values(checks).every((v) => v === "ok");
  return Response.json(
    { status: healthy ? "ok" : "degraded", time, checks },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
