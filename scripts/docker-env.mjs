// Membuat .env.docker untuk stack docker-compose (Supabase self-host + aplikasi).
// Secret dibuat acak di komputer ini dan TIDAK pernah ditampilkan. File tidak di-commit (.gitignore: .env.*).
//
//   npm run docker:env            buat .env.docker (gagal bila sudah ada)
//   npm run docker:env -- --force timpa (database lama tidak bisa dipakai lagi dengan secret baru)
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const OUT = ".env.docker";
const APP_URL = "http://vault.localhost:8000";
const CHAIN_KEYS = ["RPC_URL", "CHAIN_ID", "DIPLOMA_REGISTRY_ADDRESS", "ISSUER_RELAYER_PRIVATE_KEY"];

if (existsSync(OUT) && !process.argv.includes("--force")) {
  console.error(`${OUT} sudah ada. Pakai --force untuk membuat ulang (lalu hapus volume: npm run docker:reset).`);
  process.exit(1);
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");

function signJwt(payload, secret) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

const jwtSecret = randomBytes(48).toString("base64url");
const iat = Math.floor(Date.now() / 1000);
const exp = iat + 5 * 365 * 24 * 60 * 60;
const anonKey = signJwt({ role: "anon", iss: "supabase", iat, exp }, jwtSecret);
const serviceKey = signJwt({ role: "service_role", iss: "supabase", iat, exp }, jwtSecret);

// Ambil pengaturan blockchain dari .env.local bila ada.
const chain = {};
if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && CHAIN_KEYS.includes(m[1])) chain[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
// Di dalam container, "localhost" adalah container itu sendiri; RPC lokal ada di host.
if (chain.RPC_URL) chain.RPC_URL = chain.RPC_URL.replace(/\/\/(127\.0\.0\.1|localhost)(?=[:/]|$)/, "//host.docker.internal");

const lines = [
  "# Dibuat oleh scripts/docker-env.mjs — JANGAN di-commit.",
  "",
  "# --- Alamat (browser dan container memakai alamat yang sama) ---",
  `NEXT_PUBLIC_APP_URL=${APP_URL}`,
  `NEXT_PUBLIC_SUPABASE_URL=${APP_URL}`,
  "",
  "# --- Supabase self-host ---",
  `POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`,
  `JWT_SECRET=${jwtSecret}`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY=${anonKey}`,
  `SUPABASE_SERVICE_ROLE_KEY=${serviceKey}`,
  "",
  "# --- Blockchain (disalin dari .env.local bila ada) ---",
  ...CHAIN_KEYS.map((k) => `${k}=${chain[k] ?? ""}`),
  "",
];

writeFileSync(OUT, lines.join("\n"), { mode: 0o600 });
const copied = CHAIN_KEYS.filter((k) => chain[k]);
console.log(`${OUT} dibuat.`);
console.log(copied.length ? `Pengaturan blockchain disalin dari .env.local: ${copied.join(", ")}` : "Pengaturan blockchain kosong: isi manual di .env.docker bila perlu menerbitkan ijazah.");
