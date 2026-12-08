/**
 * Data demo + skenario uji bersama untuk scripts/seed-demo.mjs dan scripts/verify-demo.mjs.
 * Semua data FIKTIF. PDF dibuat deterministik: data sama → byte sama → hash sama.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createPublicClient, defineChain, http, keccak256, toBytes } from "viem";
import { baseSepolia, hardhat } from "viem/chains";

export const UNIVERSITY = "Universitas Demo Nusantara";
export const OUT_DIR = path.resolve("demo-pdfs");
export const ALLOWED_CHAINS = new Set([31337, 84532]);

export const DIPLOMAS = [
  { serial: "DEMO-2026-0001", name: "Andi Pratama Wijaya", nim: "2201001", program: "S1 Teknik Informatika", date: "2026-08-20" },
  { serial: "DEMO-2026-0002", name: "Nadia Kusuma Wardani", nim: "2201002", program: "S1 Sistem Informasi", date: "2026-08-20" },
  { serial: "DEMO-2026-0003", name: "Fajar Hidayat Saputra", nim: "2201003", program: "S1 Teknik Elektro", date: "2026-08-20" },
  { serial: "DEMO-2026-0004", name: "Putri Ayu Maharani", nim: "2201004", program: "S1 Manajemen", date: "2026-08-21" },
  // Diterbitkan lalu dicabut, untuk mendemokan status DICABUT.
  { serial: "DEMO-2026-0005", name: "Rizky Ramadhan Akbar", nim: "2201005", program: "S1 Akuntansi", date: "2026-08-21", revoke: true },
];

const base = DIPLOMAS[0];

/**
 * Skenario uji berbasis FILE (alur "unggah PDF" di /verify → getByHash).
 * expected: status yang HARUS dikembalikan blockchain agar sistem dianggap berfungsi benar.
 */
export const FILE_CASES = [
  { id: "U01", file: "U01-salinan-asli.pdf", data: base, expected: "valid", what: "Salinan byte-identik dari ijazah asli" },
  { id: "U02", file: "U02-nama-diubah.pdf", data: { ...base, name: "Andi Pratama Wijaya, S.Kom., M.Kom." }, expected: "not_found", what: "Nama ditambah gelar" },
  { id: "U03", file: "U03-nim-diubah.pdf", data: { ...base, nim: "2201009" }, expected: "not_found", what: "NIM diganti satu digit" },
  { id: "U04", file: "U04-tanggal-diubah.pdf", data: { ...base, date: "2025-08-20" }, expected: "not_found", what: "Tahun lulus dimundurkan" },
  { id: "U05", file: "U05-prodi-diubah.pdf", data: { ...base, program: "S1 Kedokteran" }, expected: "not_found", what: "Program studi diganti" },
  { id: "U06", file: "U06-nomor-seri-ditukar.pdf", data: { ...base, serial: "DEMO-2026-0002" }, expected: "not_found", what: "Nomor seri diganti ke seri lain yang sah" },
  { id: "U07", file: "U07-perubahan-tak-terlihat.pdf", data: base, invisible: true, expected: "not_found", what: "Tampilan identik, 1 baris tersembunyi ditambah" },
  { id: "U08", file: "U08-ijazah-dicabut.pdf", data: DIPLOMAS[4], expected: "revoked", what: "Ijazah asli yang sudah dicabut" },
  { id: "U09", file: "U09-tidak-pernah-terbit.pdf", data: { ...base, serial: "DEMO-2026-0099", name: "Budi Hartono" }, expected: "not_found", what: "Ijazah karangan, tidak pernah diterbitkan" },
];

/** Skenario uji berbasis NOMOR SERI (alur scan QR → getBySerial). */
export const SERIAL_CASES = [
  { id: "S01", serial: "DEMO-2026-0001", expected: "valid", what: "Nomor seri terdaftar" },
  { id: "S02", serial: "DEMO-2026-0005", expected: "revoked", what: "Nomor seri yang dicabut" },
  { id: "S03", serial: "DEMO-2026-0099", expected: "not_found", what: "Nomor seri tidak pernah terbit" },
  { id: "S04", serial: "demo-2026-0001", expected: "not_found", what: "Huruf kecil (nomor seri peka huruf besar/kecil)" },
];

export const STATUS = ["not_found", "valid", "revoked"];

// ---------------------------------------------------------------------------
// PDF minimal tanpa dependensi. Lolos validatePdf(): diawali %PDF-, diakhiri %%EOF,
// tanpa JavaScript / embedded file.
// ---------------------------------------------------------------------------

function pdfText(s) {
  return s.replace(/[^\x20-\x7E]/g, "?").replace(/([\\()])/g, "\\$1");
}

export function buildDiplomaPdf(d, { invisible = false } = {}) {
  const lines = [
    ["F2", 26, 80, 470, UNIVERSITY.toUpperCase()],
    ["F1", 14, 80, 440, "IJAZAH  -  DATA FIKTIF UNTUK DEMONSTRASI"],
    ["F1", 13, 80, 390, "Dengan ini menyatakan bahwa"],
    ["F2", 24, 80, 355, d.name],
    // Label dan nilai di kolom terpisah agar titik dua sejajar (Helvetica tidak monospace).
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
    // Komentar PDF: tidak tampil sama sekali, tetapi mengubah byte file.
    ...(invisible ? ["% perubahan tersembunyi"] : []),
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

export const sha256Hex = (buf) => `0x${createHash("sha256").update(buf).digest("hex")}`;
export const serialKeyOf = (serial) => keccak256(toBytes(serial.trim()));

/** Menulis ijazah asli ke demo-pdfs/ dan file uji ke demo-pdfs/uji/. */
export function writeDemoPdfs() {
  const ujiDir = path.join(OUT_DIR, "uji");
  mkdirSync(ujiDir, { recursive: true });
  const originals = DIPLOMAS.map((d) => {
    const pdf = buildDiplomaPdf(d);
    writeFileSync(path.join(OUT_DIR, `${d.serial}.pdf`), pdf);
    return { d, pdf };
  });
  const cases = FILE_CASES.map((c) => {
    const pdf = buildDiplomaPdf(c.data, { invisible: c.invisible });
    writeFileSync(path.join(ujiDir, c.file), pdf);
    return { ...c, pdf, hash: sha256Hex(pdf) };
  });
  return { originals, cases };
}

// ---------------------------------------------------------------------------
// Env & blockchain
// ---------------------------------------------------------------------------

export function loadEnv() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Tidak ada .env.local: pakai env dari shell.
  }
}

export function requireEnv(keys) {
  const missing = keys.filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(`Env belum lengkap (.env.local atau shell): ${missing.join(", ")}`);
    process.exit(1);
  }
}

/** true bila RPC_URL menunjuk ke Tenderly Virtual TestNet (jaringan uji ter-hosting). */
export const isTenderly = () =>
  Boolean(process.env.TENDERLY_PUBLIC_RPC_URL) && process.env.RPC_URL === process.env.TENDERLY_PUBLIC_RPC_URL;

export function makeChain() {
  const id = Number(process.env.CHAIN_ID);
  if (!ALLOWED_CHAINS.has(id) && !isTenderly()) {
    console.error(`Script demo hanya untuk Hardhat (31337), Base Sepolia (84532), atau Tenderly. CHAIN_ID=${id} ditolak.`);
    process.exit(1);
  }
  const chain =
    [hardhat, baseSepolia].find((c) => c.id === id) ??
    defineChain({
      id,
      name: `chain-${id}`,
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.RPC_URL] } },
    });
  const transport = http(process.env.RPC_URL);
  return { chain, transport, publicClient: createPublicClient({ chain, transport }) };
}

const diplomaTuple = {
  name: "diploma",
  type: "tuple",
  components: [
    { name: "docHash", type: "bytes32" },
    { name: "issuedAt", type: "uint64" },
    { name: "revokedAt", type: "uint64" },
  ],
};

/** Subset ABI DiplomaRegistry yang dipakai script demo. */
export const REGISTRY_ABI = [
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
    outputs: [{ name: "status", type: "uint8" }, diplomaTuple],
  },
  {
    type: "function",
    name: "getByHash",
    stateMutability: "view",
    inputs: [{ name: "docHash", type: "bytes32" }],
    outputs: [{ name: "status", type: "uint8" }, { name: "serialKey", type: "bytes32" }, diplomaTuple],
  },
];
