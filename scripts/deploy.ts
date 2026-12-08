/**
 * Deploy DiplomaRegistry.
 *
 *   npm run chain:deploy:local     (Hardhat node lokal)
 *   npm run chain:deploy:testnet   (Base Sepolia, butuh BASE_SEPOLIA_RPC_URL & DEPLOYER_PRIVATE_KEY)
 *   npm run chain:deploy:tenderly  (Tenderly Virtual TestNet, butuh TENDERLY_PUBLIC_RPC_URL & DEPLOYER_PRIVATE_KEY)
 *
 * Peran:
 *   admin  = REGISTRY_ADMIN_ADDRESS, atau akun deployer bila kosong
 *   issuer = alamat dari ISSUER_RELAYER_PRIVATE_KEY (dompet server yang mengirim transaksi)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import hre from "hardhat";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

async function main() {
  const relayerKey = process.env.ISSUER_RELAYER_PRIVATE_KEY;
  if (!relayerKey || !/^0x[0-9a-fA-F]{64}$/.test(relayerKey)) {
    throw new Error("ISSUER_RELAYER_PRIVATE_KEY belum di-set (0x + 64 hex). Jalankan: npm run keys:generate");
  }

  const [deployer] = await hre.viem.getWalletClients();
  if (!deployer) throw new Error("Tidak ada akun deployer.");

  const issuer = privateKeyToAccount(relayerKey as Hex).address;
  const admin = (process.env.REGISTRY_ADMIN_ADDRESS as Address | undefined) || deployer.account.address;

  const registry = await hre.viem.deployContract("DiplomaRegistry", [admin, issuer]);

  // Di jaringan lokal, isi saldo relayer agar bisa membayar gas (Tenderly: npm run chain:fund:tenderly).
  if (hre.network.name === "localhost" || hre.network.name === "hardhat") {
    await deployer.sendTransaction({ to: issuer, value: 10n ** 19n });
  }

  console.log("Network          :", hre.network.name);
  console.log("DiplomaRegistry  :", registry.address);
  console.log("Admin            :", admin);
  console.log("Issuer (relayer) :", issuer);

  // Jaringan uji (lokal / Tenderly): tulis alamat kontrak & jaringan otomatis ke .env.local.
  const autoEnv: Record<string, string | undefined> = {
    localhost: "http://127.0.0.1:8545",
    tenderly: process.env.TENDERLY_PUBLIC_RPC_URL,
  };
  const rpcForApp = autoEnv[hre.network.name];
  if (rpcForApp && existsSync(".env.local")) {
    const chainId = await (await hre.viem.getPublicClient()).getChainId();
    const values: Record<string, string> = {
      DIPLOMA_REGISTRY_ADDRESS: registry.address,
      RPC_URL: rpcForApp,
      CHAIN_ID: String(chainId),
    };
    let env = readFileSync(".env.local", "utf8");
    for (const [key, value] of Object.entries(values)) {
      const re = new RegExp(`^\\s*${key}\\s*=.*$`, "m");
      env = re.test(env) ? env.replace(re, `${key}=${value}`) : `${env.replace(/\n?$/, "\n")}${key}=${value}\n`;
    }
    writeFileSync(".env.local", env);
    console.log("\n.env.local diperbarui (DIPLOMA_REGISTRY_ADDRESS, RPC_URL, CHAIN_ID).");
  } else {
    console.log(`\nTambahkan ke .env.local:\nDIPLOMA_REGISTRY_ADDRESS=${registry.address}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
