import "server-only";
import { z } from "zod";
import type { Hex } from "viem";
import { issueOnChain, revokeOnChain } from "@/lib/chain/registry";
import { serverEnv } from "@/lib/env";

const relayResponseSchema = z.object({
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
});

async function relay(action: "issue" | "revoke", body: Record<string, string>): Promise<Hex> {
  const env = serverEnv();
  if (!env.RELAYER_SERVICE_URL || !env.RELAYER_SERVICE_TOKEN) {
    throw new Error("Konfigurasi service relayer belum lengkap.");
  }

  const response = await fetch(`${env.RELAYER_SERVICE_URL.replace(/\/+$/, "")}/${action}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RELAYER_SERVICE_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Service relayer menolak transaksi (${response.status}).`);
  }

  const result = relayResponseSchema.safeParse(await response.json());
  if (!result.success) throw new Error("Respons service relayer tidak valid.");
  return result.data.txHash as Hex;
}

export async function issueDiploma(serialKey: Hex, docHash: Hex): Promise<Hex> {
  const env = serverEnv();
  if (env.RELAYER_SERVICE_URL) return relay("issue", { serialKey, docHash });
  return issueOnChain(serialKey, docHash);
}

export async function revokeDiploma(serialKey: Hex): Promise<Hex> {
  const env = serverEnv();
  if (env.RELAYER_SERVICE_URL) return relay("revoke", { serialKey });
  return revokeOnChain(serialKey);
}
