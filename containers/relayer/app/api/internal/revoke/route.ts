import { z } from "zod";
import type { Hex } from "viem";
import { revokeOnChain } from "@/lib/chain/registry";
import { isRelayerAuthorized } from "@/lib/chain/relay-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({
  serialKey: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
}).strict();

export async function POST(request: Request) {
  if (!isRelayerAuthorized(request)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid request." }, { status: 400 });

  try {
    const txHash = await revokeOnChain(input.data.serialKey as Hex);
    return Response.json({ txHash });
  } catch (error) {
    console.error("[relayer] revoke transaction failed:", error);
    return Response.json({ error: "Blockchain transaction failed." }, { status: 502 });
  }
}
