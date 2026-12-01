/**
 * Pengujian otomatis: apakah blockchain mendeteksi perubahan data dengan benar?
 *
 *   npm run verify:demo                          langsung ke blockchain (butuh RPC_URL, CHAIN_ID,
 *                                                DIPLOMA_REGISTRY_ADDRESS di .env.local)
 *   npm run verify:demo -- --url https://x.app   lewat API /api/verify aplikasi yang sudah online
 *                                                (menguji seluruh jalur: Vercel → API → blockchain)
 *   npm run verify:demo -- --audit-db            + cocokkan isi database dengan blockchain
 *                                                (butuh juga NEXT_PUBLIC_SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY)
 *
 * Jalankan setelah `npm run seed:demo`. Skenario ada di scripts/demo-lib.mjs,
 * penjelasannya di docs/skenario-uji-blockchain.md. Exit code 1 bila ada yang GAGAL.
 */
import { FILE_CASES, REGISTRY_ABI, SERIAL_CASES, STATUS, loadEnv, makeChain, requireEnv, serialKeyOf, writeDemoPdfs } from "./demo-lib.mjs";

const args = process.argv.slice(2);
const urlIdx = args.indexOf("--url");
const API_BASE = urlIdx >= 0 ? args[urlIdx + 1]?.replace(/\/+$/, "") : null;
const AUDIT_DB = args.includes("--audit-db");

if (urlIdx >= 0 && !API_BASE) {
  console.error("Pakai: npm run verify:demo -- --url https://domain-anda.vercel.app");
  process.exit(1);
}
if (API_BASE && AUDIT_DB) {
  console.error("--audit-db hanya untuk mode langsung ke blockchain (tanpa --url).");
  process.exit(1);
}

loadEnv();

// ---------------------------------------------------------------------------
// Sumber jawaban: langsung ke kontrak, atau lewat API aplikasi
// ---------------------------------------------------------------------------

let lookupHash;
let lookupSerial;
let chainCtx;

if (API_BASE) {
  async function callApi(body) {
    const res = await fetch(`${API_BASE}/api/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${json.error ?? "tanpa pesan"}`);
    return { status: json.status, serialKey: json.serialKey ?? null };
  }
  lookupHash = (hash) => callApi({ hash });
  lookupSerial = (serial) => callApi({ serial });
  console.log(`Mode: API  ${API_BASE}/api/verify\n`);
} else {
  requireEnv(["RPC_URL", "CHAIN_ID", "DIPLOMA_REGISTRY_ADDRESS"]);
  const { chain, publicClient } = makeChain();
  const address = process.env.DIPLOMA_REGISTRY_ADDRESS;
  const read = (functionName, a) => publicClient.readContract({ address, abi: REGISTRY_ABI, functionName, args: a });
  chainCtx = { read };

  lookupHash = async (hash) => {
    const [status, serialKey] = await read("getByHash", [hash]);
    return { status: STATUS[status] ?? "not_found", serialKey: status === 0 ? null : serialKey };
  };
  lookupSerial = async (serial) => {
    const serialKey = serialKeyOf(serial);
    const [status] = await read("getBySerial", [serialKey]);
    return { status: STATUS[status] ?? "not_found", serialKey: status === 0 ? null : serialKey };
  };
  console.log(`Mode: langsung ke kontrak ${address} di ${chain.name} (${chain.id})\n`);
}

// ---------------------------------------------------------------------------
// Uji 1 & 2: file dan nomor seri
// ---------------------------------------------------------------------------

const LABEL = { valid: "VALID", revoked: "DICABUT", not_found: "TIDAK DITEMUKAN" };
const rows = [];

async function runCase(id, what, expected, lookup, expectedSerialKey) {
  try {
    const r = await lookup();
    // Untuk hasil VALID/DICABUT, hash juga harus menunjuk ke nomor seri yang benar.
    const serialOk = r.status === "not_found" || !expectedSerialKey || r.serialKey === expectedSerialKey;
    const pass = r.status === expected && serialOk;
    rows.push({ id, what, expected: LABEL[expected], actual: LABEL[r.status] ?? r.status, result: pass ? "LULUS" : "GAGAL", note: serialOk ? "" : "seri tidak cocok" });
  } catch (err) {
    rows.push({ id, what, expected: LABEL[expected], actual: "ERROR", result: "GAGAL", note: err instanceof Error ? err.message.slice(0, 80) : String(err) });
  }
}

const { cases } = writeDemoPdfs();
for (const c of cases) {
  await runCase(c.id, c.what, c.expected, () => lookupHash(c.hash), serialKeyOf(c.data.serial));
}
for (const c of SERIAL_CASES) {
  await runCase(c.id, c.what, c.expected, () => lookupSerial(c.serial), serialKeyOf(c.serial));
}

function printTable(list, cols) {
  const width = cols.map(([key, title]) => Math.max(title.length, ...list.map((r) => String(r[key] ?? "").length)));
  const line = (vals) => vals.map((v, i) => String(v ?? "").padEnd(width[i])).join("  ");
  console.log(line(cols.map(([, t]) => t)));
  console.log(width.map((w) => "-".repeat(w)).join("  "));
  for (const r of list) console.log(line(cols.map(([k]) => r[k])));
}

printTable(rows, [
  ["id", "ID"],
  ["what", "Skenario"],
  ["expected", "Harapan"],
  ["actual", "Hasil"],
  ["result", "Status"],
  ["note", "Catatan"],
]);

let failed = rows.filter((r) => r.result === "GAGAL").length;
console.log(`\n${rows.length - failed}/${rows.length} skenario LULUS.`);
if (FILE_CASES.length && failed === rows.length) {
  console.log("Semua gagal: pastikan `npm run seed:demo` sudah dijalankan pada kontrak & jaringan yang sama.");
}

// ---------------------------------------------------------------------------
// Uji 3 (opsional): database vs blockchain
// ---------------------------------------------------------------------------

if (AUDIT_DB) {
  requireEnv(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await db.from("diplomas").select("serial_number, serial_key, doc_hash, status").order("serial_number");
  if (error) {
    console.error(`\nGagal membaca tabel diplomas: ${error.message}`);
    process.exit(1);
  }

  const audit = [];
  for (const row of data) {
    const problems = [];
    if (row.serial_key !== serialKeyOf(row.serial_number)) problems.push("serial_key tidak sesuai nomor seri");
    const [status, onChain] = await chainCtx.read("getBySerial", [row.serial_key]);
    if (status === 0) {
      problems.push("tidak ada di blockchain");
    } else {
      if (onChain.docHash.toLowerCase() !== row.doc_hash.toLowerCase()) problems.push("doc_hash berbeda dari blockchain");
      const chainStatus = status === 2 ? "revoked" : "issued";
      if (chainStatus !== row.status) problems.push(`status DB '${row.status}' ≠ blockchain '${chainStatus}'`);
    }
    audit.push({ serial: row.serial_number, result: problems.length ? "TIDAK KONSISTEN" : "KONSISTEN", note: problems.join("; ") });
  }

  console.log("\nAudit database vs blockchain:");
  printTable(audit, [
    ["serial", "Nomor seri"],
    ["result", "Hasil"],
    ["note", "Masalah"],
  ]);
  const bad = audit.filter((a) => a.result !== "KONSISTEN").length;
  console.log(`\n${audit.length - bad}/${audit.length} baris konsisten dengan blockchain.`);
  console.log("Catatan: nama, NIM, prodi, dan tanggal tidak disimpan on-chain, sehingga perubahannya di database");
  console.log("tidak terdeteksi audit ini. Keasliannya dibuktikan lewat hash file PDF (Uji 1).");
  failed += bad;
}

// exitCode (bukan process.exit) agar koneksi RPC sempat ditutup; process.exit() di Windows
// dapat memicu crash libuv saat socket HTTP masih menutup.
process.exitCode = failed ? 1 : 0;
