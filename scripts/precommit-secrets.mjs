// Pre-commit hook: tolak commit yang membawa secret (shift-left sebelum CI Gitleaks).
//
// 1. Bila gitleaks terpasang  -> `gitleaks git --pre-commit --staged` (aturan lengkap).
// 2. Bila tidak               -> pemindai pola bawaan di bawah (hanya baris yang DITAMBAHKAN).
//
// Dipasang otomatis oleh `npm install` (script "prepare" -> core.hooksPath=.githooks).
// Baris yang memang aman (mis. contoh di dokumentasi) bisa diberi komentar `secret-scan:allow`.
// Melewati hook (git commit --no-verify) tetap tertangkap oleh job Gitleaks di CI.
import { spawnSync } from "node:child_process";

const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", shell: false });

const gitleaks = run("gitleaks", ["version"]);
if (gitleaks.status === 0) {
  const scan = spawnSync("gitleaks", ["git", "--pre-commit", "--staged", "--redact", "--verbose"], { stdio: "inherit" });
  if (scan.status !== 0) {
    console.error("\n[secret-scan] Gitleaks menemukan secret. Commit dibatalkan.");
    process.exit(1);
  }
  process.exit(0);
}

const BLOCKED_FILES = [/(^|\/)\.env(\.(?!example$)[^/]+)?$/, /\.(pem|key|p12|pfx)$/i, /(^|\/)keystore\//];

const PATTERNS = [
  ["Private key PEM", /-----BEGIN (RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ["Private key EVM", /(private[_-]?key|privkey|secret|mnemonic)["']?\s*[:=]\s*["']?0x[0-9a-fA-F]{64}\b/i],
  ["JWT (mis. Supabase service role)", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ["Discord webhook", /discord(app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["AWS access key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["Password/API key literal", /\b(password|passwd|api[_-]?key|auth[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["'][^"'\s$]{12,}["']/i],
];

const staged = run("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"]);
if (staged.status !== 0) {
  console.error("[secret-scan] Gagal membaca file staged.");
  process.exit(1);
}

const findings = [];
for (const file of staged.stdout.split("\n").filter(Boolean)) {
  if (BLOCKED_FILES.some((re) => re.test(file))) findings.push(`${file}: file secret tidak boleh di-commit`);
}

const diff = run("git", ["diff", "--cached", "-U0", "--no-color", "--diff-filter=ACMR"]);
let current = "";
let line = 0;
for (const raw of diff.stdout.split("\n")) {
  if (raw.startsWith("+++ b/")) current = raw.slice(6);
  else if (raw.startsWith("@@")) line = Number(/\+(\d+)/.exec(raw)?.[1] ?? 0) - 1;
  else if (raw.startsWith("+") && !raw.startsWith("+++")) {
    line += 1;
    if (raw.includes("secret-scan:allow")) continue;
    for (const [name, re] of PATTERNS) {
      if (re.test(raw)) findings.push(`${current}:${line}: ${name}`);
    }
  }
}

if (findings.length) {
  console.error("[secret-scan] Kemungkinan secret ditemukan. Commit dibatalkan:\n");
  for (const f of findings) console.error(`  - ${f}`);
  console.error("\nPindahkan nilai ke .env.local / secret CI. Bila ini salah deteksi, tambahkan komentar secret-scan:allow pada baris itu.");
  process.exit(1);
}
console.log("[secret-scan] OK (pemindai bawaan; pasang gitleaks untuk aturan yang lebih lengkap).");
