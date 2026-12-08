/**
 * Data dummy untuk demo: akun staf + ijazah fiktif yang BENAR-BENAR tercatat di blockchain.
 *
 *   npm run seed:demo                buat akun + terbitkan ijazah (butuh .env.local lengkap)
 *   npm run seed:demo -- --pdf-only  hanya membuat file PDF demo & file uji di demo-pdfs/
 *   npm run seed:demo -- --chain-only  catat ijazah demo ke blockchain saja (tanpa Supabase)
 *   npm run seed:demo -- --accounts-only  hanya membuat akun staf (cukup env Supabase)
 *   ... --reset-passwords            buat kata sandi baru untuk akun yang sudah ada
 *   npm run seed:demo -- --fresh     (Hardhat lokal) hapus ijazah DEMO-* lama di Supabase, terbitkan ulang
 *   npm run demo:local               deploy kontrak lokal + seed --chain-only (node harus sudah jalan)
 *
 * Alurnya sama dengan penerbitan lewat dasbor:
 *   PDF → SHA-256 → simpan di bucket privat → issue() on-chain → simpan metadata.
 * Ijazah yang hanya dimasukkan lewat SQL tidak akan lolos verifikasi, karena sumber
 * kebenarannya adalah blockchain.
 *
 * Aman dijalankan ulang: ijazah yang sudah ada dilewati, kata sandi akun yang sudah ada tidak diubah.
 * Hanya berjalan di Hardhat lokal (31337) dan Base Sepolia (84532), tidak di mainnet.
 * Data & PDF ada di scripts/demo-lib.mjs. Pengujian: npm run verify:demo.
 */
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { DIPLOMAS, OUT_DIR, REGISTRY_ABI, isTenderly, loadEnv, makeChain, requireEnv, serialKeyOf, sha256Hex, writeDemoPdfs } from "./demo-lib.mjs";

const ACCOUNTS = [
  { email: "admin@kampus-demo.ac.id", fullName: "Admin Akademik (Demo)", role: "admin", passwordEnv: "DEMO_ADMIN_PASSWORD" },
  { email: "issuer@kampus-demo.ac.id", fullName: "Staf Akademik (Demo)", role: "issuer", passwordEnv: "DEMO_ISSUER_PASSWORD" },
];

// ---------------------------------------------------------------------------
// Mode --pdf-only: tidak menyentuh Supabase maupun blockchain.
// ---------------------------------------------------------------------------

if (process.argv.includes("--pdf-only")) {
  const { originals, cases } = writeDemoPdfs();
  for (const { d, pdf } of originals) console.log(`${d.serial}  ${sha256Hex(pdf)}`);
  console.log(`\n${originals.length} ijazah asli di ${OUT_DIR}`);
  console.log(`${cases.length} file uji di ${OUT_DIR}\\uji`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Konfigurasi
// ---------------------------------------------------------------------------

// --accounts-only: hanya membuat akun staf (cukup Supabase, tanpa blockchain).
const ACCOUNTS_ONLY = process.argv.includes("--accounts-only");

loadEnv();

// --chain-only: catat ijazah demo langsung ke blockchain TANPA Supabase. Dipakai bila data demo
// sudah ada di database (sidik jari PDF deterministik, jadi tetap konsisten) atau key Supabase bermasalah.
if (process.argv.includes("--chain-only")) {
  requireEnv(["RPC_URL", "CHAIN_ID", "DIPLOMA_REGISTRY_ADDRESS", "ISSUER_RELAYER_PRIVATE_KEY"]);
  const { chain, transport, publicClient } = makeChain();
  const account = privateKeyToAccount(process.env.ISSUER_RELAYER_PRIVATE_KEY);
  const wallet = createWalletClient({ account, chain, transport });
  const address = process.env.DIPLOMA_REGISTRY_ADDRESS;
  const send = async (functionName, args) => {
    const { request } = await publicClient.simulateContract({ address, abi: REGISTRY_ABI, functionName, args, account });
    const hash = await wallet.writeContract(request);
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  };

  console.log(`Mode --chain-only: ${chain.name} (${chain.id})  Kontrak: ${address}\n`);
  const { originals } = writeDemoPdfs();
  for (const { d, pdf } of originals) {
    const key = serialKeyOf(d.serial);
    const [status] = await publicClient.readContract({ address, abi: REGISTRY_ABI, functionName: "getBySerial", args: [key] });
    if (status !== 0) {
      console.log(`${d.serial}  sudah tercatat, dilewati`);
      continue;
    }
    const tx = await send("issue", [key, sha256Hex(pdf)]);
    if (d.revoke) await send("revoke", [key]);
    console.log(`${d.serial}  ${d.revoke ? "diterbitkan lalu DICABUT" : "diterbitkan"}  tx ${tx}`);
  }
  console.log("\nSelesai. Database tidak disentuh. Cek: npm run verify:demo");
  process.exitCode = 0;
} else {
  await runFull();
}

async function runFull() {
requireEnv([
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  ...(ACCOUNTS_ONLY ? [] : ["RPC_URL", "CHAIN_ID", "DIPLOMA_REGISTRY_ADDRESS", "ISSUER_RELAYER_PRIVATE_KEY"]),
]);

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let chain, publicClient, account, wallet, REGISTRY;
if (!ACCOUNTS_ONLY) {
  let transport;
  ({ chain, transport, publicClient } = makeChain());
  account = privateKeyToAccount(process.env.ISSUER_RELAYER_PRIVATE_KEY);
  wallet = createWalletClient({ account, chain, transport });
  REGISTRY = process.env.DIPLOMA_REGISTRY_ADDRESS;
}

async function sendTx(functionName, args) {
  const { request } = await publicClient.simulateContract({ address: REGISTRY, abi: REGISTRY_ABI, functionName, args, account });
  const hash = await wallet.writeContract(request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaksi ${functionName} gagal: ${hash}`);
  return hash;
}

// ---------------------------------------------------------------------------
// 1. Akun staf
// ---------------------------------------------------------------------------

function demoPassword(envName) {
  const fromEnv = process.env[envName];
  if (fromEnv) {
    if (fromEnv.length < 12) throw new Error(`${envName} minimal 12 karakter.`);
    return fromEnv;
  }
  // Acak per eksekusi: kata sandi demo tidak pernah tersimpan di repositori publik.
  return `Demo-${randomBytes(12).toString("base64url")}`;
}

async function findUserByEmail(email) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Gagal membaca daftar user: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit || data.users.length < 200) return hit;
  }
}

// Akun yang sudah ada TIDAK diubah kata sandinya, kecuali dengan --reset-passwords
// (agar menjalankan ulang seed tidak mengunci pengguna dari akunnya sendiri).
const RESET_PASSWORDS = process.argv.includes("--reset-passwords");

async function seedAccount(acc) {
  let user = await findUserByEmail(acc.email);
  let password = null;

  if (user) {
    if (RESET_PASSWORDS) {
      password = demoPassword(acc.passwordEnv);
      const { error } = await db.auth.admin.updateUserById(user.id, { password, email_confirm: true });
      if (error) throw new Error(`Gagal reset kata sandi ${acc.email}: ${error.message}`);
    }
  } else {
    password = demoPassword(acc.passwordEnv);
    const { data, error } = await db.auth.admin.createUser({
      email: acc.email,
      password,
      email_confirm: true,
      user_metadata: { full_name: acc.fullName },
    });
    if (error) throw new Error(`Gagal membuat ${acc.email}: ${error.message}`);
    user = data.user;
  }

  // Profil dibuat trigger handle_new_user() tanpa peran (deny by default); peran diberi di sini.
  const { error: roleError } = await db.from("profiles").update({ role: acc.role, full_name: acc.fullName }).eq("id", user.id);
  if (roleError) throw new Error(`Gagal memberi peran ${acc.role}: ${roleError.message}`);

  return { ...acc, id: user.id, password };
}

// ---------------------------------------------------------------------------
// 2. Ijazah
// ---------------------------------------------------------------------------

async function seedDiploma({ d, pdf }, adminId) {
  const docHash = sha256Hex(pdf);
  const serialKey = serialKeyOf(d.serial);

  const { data: existing } = await db.from("diplomas").select("id, status").eq("serial_number", d.serial).maybeSingle();
  if (existing) return `${d.serial}  dilewati (sudah ada, status ${existing.status})`;

  const [onChainStatus] = await publicClient.readContract({
    address: REGISTRY,
    abi: REGISTRY_ABI,
    functionName: "getBySerial",
    args: [serialKey],
  });
  if (onChainStatus !== 0) {
    return `${d.serial}  dilewati: sudah tercatat on-chain tetapi tidak ada di database (kontrak dipakai ulang?)`;
  }

  const storagePath = `demo/${d.serial}.pdf`;
  const upload = await db.storage.from("diplomas").upload(storagePath, pdf, { contentType: "application/pdf", upsert: true });
  if (upload.error) throw new Error(`Upload ${d.serial} gagal: ${upload.error.message}`);

  const txHash = await sendTx("issue", [serialKey, docHash]);

  const { data: row, error } = await db
    .from("diplomas")
    .insert({
      serial_number: d.serial,
      student_name: d.name,
      student_number: d.nim,
      program: d.program,
      graduation_date: d.date,
      storage_path: storagePath,
      serial_key: serialKey,
      doc_hash: docHash,
      tx_hash: txHash,
      issued_by: adminId,
    })
    .select("id")
    .single();
  if (error || !row) throw new Error(`${d.serial} tercatat on-chain (${txHash}) tetapi metadata gagal disimpan: ${error?.message}`);

  await db.from("audit_logs").insert({
    action: "diploma.issued",
    actor_id: adminId,
    target_id: row.id,
    metadata: { serialKey, docHash, txHash, seed: true },
  });

  if (!d.revoke) return `${d.serial}  diterbitkan  tx ${txHash}`;

  const revokeTx = await sendTx("revoke", [serialKey]);
  await db
    .from("diplomas")
    .update({ status: "revoked", revoked_by: adminId, revoked_at: new Date().toISOString(), revoke_tx_hash: revokeTx })
    .eq("id", row.id);
  await db.from("audit_logs").insert({
    action: "diploma.revoked",
    level: "warning",
    actor_id: adminId,
    target_id: row.id,
    metadata: { txHash: revokeTx, seed: true },
  });
  return `${d.serial}  diterbitkan lalu DICABUT  tx ${revokeTx}`;
}

// ---------------------------------------------------------------------------
// Eksekusi
// ---------------------------------------------------------------------------

if (!ACCOUNTS_ONLY) console.log(`Jaringan: ${chain.name} (${chain.id})  Kontrak: ${REGISTRY}\n`);

const accounts = [];
for (const acc of ACCOUNTS) accounts.push(await seedAccount(acc));
const adminId = accounts.find((a) => a.role === "admin").id;
console.log("Akun staf siap.");

// --fresh (khusus Hardhat lokal): blockchain lokal kosong lagi setiap node di-restart, sementara
// Supabase masih menyimpan ijazah demo lama. Hapus HANYA ijazah DEMO-* lalu terbitkan ulang.
if (process.argv.includes("--fresh") && !ACCOUNTS_ONLY) {
  if (chain.id !== 31337 && !isTenderly()) {
    console.error("--fresh hanya untuk jaringan uji: Hardhat lokal (31337) atau Tenderly.");
    process.exit(1);
  }
  const serials = DIPLOMAS.map((d) => d.serial);
  const { error: delError } = await db.from("diplomas").delete().in("serial_number", serials);
  if (delError) throw new Error(`Gagal menghapus ijazah demo lama: ${delError.message}`);
  await db.storage.from("diplomas").remove(serials.map((s) => `demo/${s}.pdf`));
  console.log(`--fresh: ${serials.length} ijazah demo lama dihapus dari Supabase.`);
}

if (ACCOUNTS_ONLY) {
  console.log("Mode --accounts-only: ijazah demo dilewati (butuh env blockchain).");
} else {
  const { originals, cases } = writeDemoPdfs();
  for (const f of originals) console.log(await seedDiploma(f, adminId));
  console.log(`\nPDF ijazah asli di ${OUT_DIR}, ${cases.length} file uji di ${OUT_DIR}\\uji`);
  console.log("Jalankan pengujian: npm run verify:demo");
}
console.log("\n=== Login demo ===");
for (const a of accounts) {
  console.log(`${a.role.padEnd(6)}  ${a.email}  ${a.password ?? "(kata sandi tidak diubah)"}`);
}
if (accounts.some((a) => a.password)) {
  console.log(
    "\nSimpan kata sandi di atas sekarang; tidak ditampilkan lagi.\n" +
      "Login pertama meminta pendaftaran MFA (scan QR dengan aplikasi authenticator).\n" +
      "Siapa pun yang login pertama kali akan memegang MFA akun itu: jangan bagikan kata sandi ini.",
  );
} else {
  console.log("\nLupa kata sandi? Jalankan: npm run seed:demo -- --accounts-only --reset-passwords");
}
} // akhir runFull()
