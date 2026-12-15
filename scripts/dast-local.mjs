// DAST lokal: OWASP ZAP baseline terhadap stack Docker (lewat Kong, seperti pengguna sungguhan).
//
//   npm run docker:up      (stack harus sudah berjalan)
//   npm run dast:local     -> laporan di reports/dast-local/
//
// Memakai aturan yang sama dengan CI (.zap/rules.tsv). Exit code 1 bila ada aturan FAIL.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const ZAP_IMAGE = "ghcr.io/zaproxy/zaproxy@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c";
const OUT = resolve("reports/dast-local");

mkdirSync(OUT, { recursive: true });
chmodSync(OUT, 0o777);
copyFileSync(".zap/rules.tsv", resolve(OUT, "rules.tsv"));

const args = [
  "run", "--rm",
  "--network", "vault-ijazah_app",
  "-v", `${OUT}:/zap/wrk:rw`,
  ZAP_IMAGE,
  "zap-baseline.py",
  "-t", "http://vault.localhost:8000",
  "-c", "rules.tsv",
  "-m", "2",
  "-I",
  "-r", "zap-report.html",
  "-J", "zap-report.json",
  "-w", "zap-report.md",
];

console.log("[dast] ZAP baseline -> http://vault.localhost:8000");
const res = spawnSync("docker", args, { stdio: "inherit", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
console.log(`[dast] selesai (exit ${res.status}). Laporan: reports/dast-local/zap-report.html`);
process.exit(res.status ?? 1);
