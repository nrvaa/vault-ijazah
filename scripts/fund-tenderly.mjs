/**
 * Isi saldo ETH uji untuk dompet deployer & relayer di Tenderly Virtual TestNet (tanpa faucet).
 *
 *   npm run chain:fund:tenderly
 *
 * Butuh di .env.local:
 *   TENDERLY_ADMIN_RPC_URL   Admin RPC (HANYA di laptop — bisa mengubah saldo siapa pun, JANGAN ke Vercel)
 *   TENDERLY_PUBLIC_RPC_URL  Public RPC (dipakai aplikasi & Vercel)
 *   DEPLOYER_PRIVATE_KEY, ISSUER_RELAYER_PRIVATE_KEY
 */
import { privateKeyToAccount } from "viem/accounts";
import { loadEnv, requireEnv } from "./demo-lib.mjs";

loadEnv();
requireEnv(["TENDERLY_ADMIN_RPC_URL", "TENDERLY_PUBLIC_RPC_URL", "DEPLOYER_PRIVATE_KEY", "ISSUER_RELAYER_PRIVATE_KEY"]);

if (process.env.TENDERLY_ADMIN_RPC_URL === process.env.TENDERLY_PUBLIC_RPC_URL) {
  console.error("TENDERLY_ADMIN_RPC_URL dan TENDERLY_PUBLIC_RPC_URL sama. Salin keduanya dari dashboard Tenderly (Admin RPC ≠ Public RPC).");
  process.exit(1);
}

async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(`${method} gagal: ${json.error?.message ?? `HTTP ${res.status}`}`);
  return json.result;
}

const wallets = {
  deployer: privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY).address,
  relayer: privateKeyToAccount(process.env.ISSUER_RELAYER_PRIVATE_KEY).address,
};

const ONE_ETH = "0xde0b6b3a7640000"; // 1 ETH uji, jauh lebih dari cukup untuk ratusan ijazah
const chainId = parseInt(await rpc(process.env.TENDERLY_PUBLIC_RPC_URL, "eth_chainId", []), 16);
console.log(`Tenderly Virtual TestNet terhubung (chain ID ${chainId}).`);

await rpc(process.env.TENDERLY_ADMIN_RPC_URL, "tenderly_setBalance", [Object.values(wallets), ONE_ETH]);

for (const [name, address] of Object.entries(wallets)) {
  const wei = BigInt(await rpc(process.env.TENDERLY_PUBLIC_RPC_URL, "eth_getBalance", [address, "latest"]));
  console.log(`${name.padEnd(8)} ${address}  saldo ${Number(wei) / 1e18} ETH`);
}
