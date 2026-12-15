# Security Scan — Sesudah Perbaikan (After)

| Tool | Before | After | Perbaikan |
|---|---|---|---|
| npm audit (semua dependensi) | 38 (11 high, 12 moderate, 15 low) | **29 (0 high, 10 moderate, 19 low)** | `npm audit fix` + `overrides` untuk `lodash` 4.18.1, `tmp` 0.2.7, `serialize-javascript` 7.1.4 |
| npm audit (production) | 1 moderate (`next`) | **0** | `next` 15.5.28 → 15.5.29 |
| Slither | 1 medium + 1 low, gate gagal | **0**, gate lolos | Status disimpan eksplisit, logika tidak lagi bergantung pada `block.timestamp` |
| Gitleaks | 0 | 0 | — |

Sisa 29 temuan low/moderate seluruhnya ada di tooling pengembangan Hardhat 2 (tidak ikut ke image/production). Menghilangkannya butuh upgrade besar ke Hardhat 3.

File: `npm-audit.json`. Bukti pipeline: tab Actions (run sebelum & sesudah perbaikan).

---

## Pembaruan 15 Desember 2026

| Tool | Before | After | Perbaikan |
|---|---|---|---|
| npm audit (production) | 1 high (`ws` lewat `viem`, advisory baru) | **0** (`npm-audit-prod-2026-12-15.json`) | `overrides` `ethers.ws` 8.23.1 + pembaruan lockfile |
| OWASP ZAP baseline (DAST) | 0 FAIL, **5 WARN** (`baseline/zap/`) | 0 FAIL, **1 WARN** (`after/zap/`) | Lihat tabel di bawah |

### Rincian DAST (stack Docker lewat Kong, `npm run dast:local`)

| Temuan ZAP | Before | After | Tindakan |
|---|---|---|---|
| 10038 CSP tidak ada (`/sitemap.xml` 404) | WARN | Lolos | `sitemap.xml` tidak lagi dikecualikan dari middleware, jadi halaman 404 ikut mendapat CSP |
| 10055 CSP wildcard (`worker-src` tidak didefinisikan) | WARN | Lolos | Tambah `worker-src 'self'`, `frame-src 'none'`, `manifest-src 'self'` |
| 90004 Cross-Origin-Embedder-Policy tidak ada | WARN | Lolos | Header `Cross-Origin-Embedder-Policy: require-corp` di `next.config.ts` |
| 10019 Content-Type kosong | WARN | IGNORE | Hanya pada redirect 307/308 tanpa body. Bukan kerentanan |
| 10049 Non-storable content | WARN | IGNORE | Informasi perilaku cache. Bukan kerentanan |
| 10055 `style-src 'unsafe-inline'` | WARN | WARN (diterima) | Next.js/React dapat menyisipkan style inline. `script-src` tetap memakai nonce + `strict-dynamic`, sehingga risiko XSS lewat script tetap tertutup |

Selain itu header `Server: kong/2.8.1` dan `Via` dihapus dari respons gateway (`KONG_HEADERS=off`).

Aturan yang sama (`.zap/rules.tsv`) dipakai job `dast` di CI. Aturan berstatus FAIL (CSP, COEP, anti-clickjacking, nosniff, Permissions-Policy, kebocoran versi server) memblokir Security gate bila muncul lagi.
