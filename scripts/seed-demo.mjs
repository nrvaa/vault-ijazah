/**
 * Data dummy untuk demo: akun staf + ijazah fiktif yang BENAR-BENAR tercatat di blockchain.
 *
 *   npm run seed:demo              buat akun + terbitkan ijazah (butuh .env.local lengkap)
 *   npm run seed:demo -- --pdf-only  hanya membuat file PDF demo di folder demo-pdfs/
 *
 * Alurnya sama dengan penerbitan lewat dasbor:
 *   PDF → SHA-256 → simpan di bucket privat → issue() on-chain → simpan metadata.
 * Ijazah yang hanya dimasukkan lewat SQL tidak akan lolos verifikasi, karena sumber
 * kebenarannya adalah blockchain.
 *
 * Aman dijalankan ulang: ijazah yang sudah ada dilewati, kata sandi akun di-reset.
 * Hanya berjalan di Hardhat lokal (31337) dan Base Sepolia (84532), tidak di mainnet.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------------------
// Data fiktif
// ---------------------------------------------------------------------------

const UNIVERSITY = "Universitas Demo Nusantara";

const ACCOUNTS = [
  { email: "admin@kampus-demo.ac.id", fullName: "Admin Akademik (Demo)", role: "admin", passwordEnv: "DEMO_ADMIN_PASSWORD" },
  { email: "issuer@kampus-demo.ac.id", fullName: "Staf Akademik (Demo)", role: "issuer", passwordEnv: "DEMO_ISSUER_PASSWORD" },
];

const DIPLOMAS = [
  { serial: "DEMO-2026-0001", name: "Andi Pratama Wijaya", nim: "2201001", program: "S1 Teknik Informatika", date: "2026-08-20" },
  { serial: "DEMO-2026-0002", name: "Nadia Kusuma Wardani", nim: "2201002", program: "S1 Sistem Informasi", date: "2026-08-20" },
  { serial: "DEMO-2026-0003", name: "Fajar Hidayat Saputra", nim: "2201003", program: "S1 Teknik Elektro", date: "2026-08-20" },
  { serial: "DEMO-2026-0004", name: "Putri Ayu Maharani", nim: "2201004", program: "S1 Manajemen", date: "2026-08-21" },
  // Diterbitkan lalu dicabut, untuk mendemokan status DICABUT.
  { serial: "DEMO-2026-0005", name: "Rizky Ramadhan Akbar", nim: "2201005", program: "S1 Akuntansi", date: "2026-08-21", revoke: true },
];

// Salinan ijazah #1 dengan nama diubah, untuk mendemokan deteksi pemalsuan.
const TAMPERED = { ...DIPLOMAS[0], name: "Andi Pratama Wijaya, S.Kom., M.Kom." };

const OUT_DIR = path.resolve("demo-pdfs");
const ALLOWED_CHAINS = new Set([31337, 84532]);

// ---------------------------------------------------------------------------
// PDF minimal (tanpa dependensi). Deterministik: data sama → byte sama → hash sama.
// Lolos validatePdf(): diawali %PDF-, diakhiri %%EOF, tanpa JavaScript/embedded file.
// ---------------------------------------------------------------------------

function pdfText(s) {
  return s.replace(/[^\x20-\x7E]/g, "?").replace(/([\\()])/g, "\\$1");
}

function buildDiplomaPdf(d) {
  const lines = [
    ["F2", 26, 80, 470, UNIVERSITY.toUpperCase()],
    ["F1", 14, 80, 440, "IJAZAH  -  DATA FIKTIF UNTUK DEMONSTRASI"],
    ["F1", 13, 80, 390, "Dengan ini menyatakan bahwa"],
    ["F2", 24, 80, 355, d.name],
    // Label dan nilai diletakkan di kolom terpisah agar titik dua sejajar (Helvetica tidak monospace).
    ["F1", 13, 80, 320, "Nomor Induk Mahasiswa"],
    ["F1", 13, 250, 320, `:  ${d.nim}`],
    ["F1", 13, 80, 298, "Program Studi"],
    ["F1", 13, 250, 298, `:  ${d.program}`],
    ["F1", 13, 80, 276, "Tanggal Lulus"],
    ["F1", 13, 250, 276, `:  ${d.date}`],
    ["F1", 13, 80, 236, "telah menyelesaikan seluruh persyaratan akademik dan berhak menyandang gelar."],
    ["F1", 11, 80, 110, `Nomor Seri Ijazah: ${d.serial}`],
    ["F1", 9, 80, 92, "Keaslian dokumen ini dapat diperiksa di halaman /verify (hash SHA-256 tercatat di blockchain)."],
  ];
  const content = [
    "0.06 0.15 0.31 RG 3 w 30 30 782 535 re S",
    "0.5 w 40 40 762 515 re S",
    "0.06 0.15 0.31 rg",
    ...lines.map(([font, size, x, y, text]) => `BT /${font} ${size} Tf ${x} ${y} Td (${pdfText(text)}) Tj ET`),
  ].join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
  ];

  let out = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const sha256Hex = (buf) => `0x${createHash("sha256").update(buf).digest("hex")}`;

function writeDemoPdfs() {
  mkdirSync(OUT_DIR, { recursive: true });
  const files = DIPLOMAS.map((d) => {
    const pdf = buildDiplomaPdf(d);
    writeFileSync(path.join(OUT_DIR, `${d.serial}.pdf`), pdf);
    return { d, pdf };
  });
  writeFileSync(path.join(OUT_DIR, `${TAMPERED.serial}-PALSU.pdf`), buildDiplomaPdf(TAMPERED));
  return files;
}

// ---------------------------------------------------------------------------
// Mode --pdf-only: tidak menyentuh Supabase maupun blockchain.
// ---------------------------------------------------------------------------

if (process.argv.includes("--pdf-only")) {
  for (const { d, pdf } of writeDemoPdfs()) console.log(`${d.serial}  ${sha256Hex(pdf)}`);
  console.log(`\nPDF demo ditulis ke ${OUT_DIR}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Konfigurasi
// ---------------------------------------------------------------------------

try {
  process.loadEnvFile(".env.local");
} catch {
  // Tidak ada .env.local: pakai env dari shell (dicek di bawah).
}

const REQUIRED = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "RPC_URL",
  "CHAIN_ID",
  "DIPLOMA_REGISTRY_ADDRESS",
  "ISSUER_RELAYER_PRIVATE_KEY",
];
const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Env belum lengkap di .env.local: ${missing.join(", ")}`);
  process.exit(1);
}

const CHAIN_ID = Number(process.env.CHAIN_ID);
if (!ALLOWED_CHAINS.has(CHAIN_ID)) {
  console.error(`Seed demo hanya untuk Hardhat (31337) atau Base Sepolia (84532). CHAIN_ID=${CHAIN_ID} ditolak.`);
  process.exit(1);
}

const { createClient } = await import("@supabase/supabase-js");
const { createPublicClient, createWalletClient, defineChain, http, keccak256, toBytes } = await import("viem");
const { privateKeyToAccount } = await import("viem/accounts");
const { baseSepolia, hardhat } = await import("viem/chains");

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const chain =
  [hardhat, baseSepolia].find((c) => c.id === CHAIN_ID) ??
  defineChain({
    id: CHAIN_ID,
    name: `chain-${CHAIN_ID}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [process.env.RPC_URL] } },
  });
const transport = http(process.env.RPC_URL);
const publicClient = createPublicClient({ chain, transport });
const account = privateKeyToAccount(process.env.ISSUER_RELAYER_PRIVATE_KEY);
const wallet = createWalletClient({ account, chain, transport });
const REGISTRY = process.env.DIPLOMA_REGISTRY_ADDRESS;

// Subset ABI DiplomaRegistry yang dipakai script ini.
const abi = [
  {
    type: "function",
    name: "issue",
    stateMutability: "nonpayable",
    inputs: [
      { name: "serialKey", type: "bytes32" },
      { name: "docHash", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "revoke",
    stateMutability: "nonpayable",
    inputs: [{ name: "serialKey", type: "bytes32" }],
    outputs: [],
  },
  {
    type: "function",
    name: "getBySerial",
    stateMutability: "view",
    inputs: [{ name: "serialKey", type: "bytes32" }],
    outputs: [
      { name: "status", type: "uint8" },
      {
        name: "diploma",
        type: "tuple",
        components: [
          { name: "docHash", type: "bytes32" },
          { name: "issuedAt", type: "uint64" },
          { name: "revokedAt", type: "uint64" },
        ],
      },
    ],
  },
];

async function sendTx(functionName, args) {
  const { request } = await publicClient.simulateContract({ address: REGISTRY, abi, functionName, args, account });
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

async function seedAccount(acc) {
  const password = demoPassword(acc.passwordEnv);
  let user = await findUserByEmail(acc.email);

  if (user) {
    const { error } = await db.auth.admin.updateUserById(user.id, { password, email_confirm: true });
    if (error) throw new Error(`Gagal reset kata sandi ${acc.email}: ${error.message}`);
  } else {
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
  const { error: roleError } = await db
    .from("profiles")
    .update({ role: acc.role, full_name: acc.fullName })
    .eq("id", user.id);
  if (roleError) throw new Error(`Gagal memberi peran ${acc.role}: ${roleError.message}`);

  return { ...acc, id: user.id, password };
}

// ---------------------------------------------------------------------------
// 2. Ijazah
// ---------------------------------------------------------------------------

async function seedDiploma({ d, pdf }, adminId) {
  const docHash = sha256Hex(pdf);
  const serialKey = keccak256(toBytes(d.serial.trim()));

  const { data: existing } = await db.from("diplomas").select("id, status").eq("serial_number", d.serial).maybeSingle();
  if (existing) return `${d.serial}  dilewati (sudah ada, status ${existing.status})`;

  const [onChainStatus] = await publicClient.readContract({ address: REGISTRY, abi, functionName: "getBySerial", args: [serialKey] });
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

console.log(`Jaringan: ${chain.name} (${CHAIN_ID})  Kontrak: ${REGISTRY}\n`);

const accounts = [];
for (const acc of ACCOUNTS) accounts.push(await seedAccount(acc));
const adminId = accounts.find((a) => a.role === "admin").id;
console.log("Akun staf siap.");

const files = writeDemoPdfs();
for (const f of files) console.log(await seedDiploma(f, adminId));

console.log(`\nPDF demo (asli + 1 salinan palsu) ada di ${OUT_DIR}`);
console.log("\n=== Login demo (simpan sekarang, tidak ditampilkan lagi) ===");
for (const a of accounts) console.log(`${a.role.padEnd(6)}  ${a.email}  ${a.password}`);
console.log(
  "\nLogin pertama meminta pendaftaran MFA (scan QR dengan aplikasi authenticator).\n" +
    "Siapa pun yang login pertama kali akan memegang MFA akun itu: jangan bagikan kata sandi ini.",
);
