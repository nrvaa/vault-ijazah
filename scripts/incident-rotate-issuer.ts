/**
 * Respon insiden: kunci relayer (ISSUER_ROLE) bocor. Lihat docs/incident-response.md PB-6.
 *
 * Dijalankan dengan dompet ADMIN (DEFAULT_ADMIN_ROLE) sebagai DEPLOYER_PRIVATE_KEY:
 *
 *   COMPROMISED_ISSUER=0xAlamatLama NEW_ISSUER=0xAlamatBaru \
 *     npx hardhat run scripts/incident-rotate-issuer.ts --network baseSepolia
 *
 *   - COMPROMISED_ISSUER wajib: ISSUER_ROLE dicabut dari alamat ini SEKETIKA.
 *   - NEW_ISSUER opsional: alamat relayer baru (dari npm run keys:generate) diberi ISSUER_ROLE.
 *
 * Urutan sengaja "cabut dulu, baru beri": jendela penyerang ditutup secepat mungkin.
 * Ijazah yang sudah terbit TIDAK terpengaruh; hanya penerbitan/pencabutan baru yang butuh relayer baru.
 */
import hre from "hardhat";
import { getAddress, type Address } from "viem";

async function main() {
  const registryAddress = process.env.DIPLOMA_REGISTRY_ADDRESS as Address | undefined;
  const compromised = process.env.COMPROMISED_ISSUER;
  const replacement = process.env.NEW_ISSUER;
  if (!registryAddress) throw new Error("DIPLOMA_REGISTRY_ADDRESS belum di-set.");
  if (!compromised) throw new Error("COMPROMISED_ISSUER (alamat relayer yang bocor) wajib diisi.");

  const registry = await hre.viem.getContractAt("DiplomaRegistry", registryAddress);
  const publicClient = await hre.viem.getPublicClient();
  const [admin] = await hre.viem.getWalletClients();
  if (!admin) throw new Error("Tidak ada akun admin (DEPLOYER_PRIVATE_KEY).");

  const ISSUER_ROLE = await registry.read.ISSUER_ROLE();
  const ADMIN_ROLE = await registry.read.DEFAULT_ADMIN_ROLE();
  if (!(await registry.read.hasRole([ADMIN_ROLE, admin.account.address]))) {
    throw new Error(`${admin.account.address} bukan admin kontrak. Pakai dompet admin.`);
  }

  const oldIssuer = getAddress(compromised);
  if (await registry.read.hasRole([ISSUER_ROLE, oldIssuer])) {
    const tx = await registry.write.revokeRole([ISSUER_ROLE, oldIssuer]);
    await publicClient.waitForTransactionReceipt({ hash: tx });
    console.log(`[1] ISSUER_ROLE dicabut dari ${oldIssuer}  tx=${tx}`);
  } else {
    console.log(`[1] ${oldIssuer} sudah tidak punya ISSUER_ROLE.`);
  }

  if (replacement) {
    const newIssuer = getAddress(replacement);
    const tx = await registry.write.grantRole([ISSUER_ROLE, newIssuer]);
    await publicClient.waitForTransactionReceipt({ hash: tx });
    console.log(`[2] ISSUER_ROLE diberikan ke ${newIssuer}  tx=${tx}`);
    console.log("    Perbarui ISSUER_RELAYER_PRIVATE_KEY di Vercel lalu redeploy.");
  } else {
    console.log("[2] NEW_ISSUER kosong: penerbitan ijazah berhenti sampai relayer baru diberi peran.");
  }

  console.log("\nVerifikasi:");
  console.log(`  hasRole(ISSUER, ${oldIssuer}) = ${await registry.read.hasRole([ISSUER_ROLE, oldIssuer])}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
