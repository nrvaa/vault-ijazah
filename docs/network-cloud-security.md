# Keamanan Jaringan & Cloud

Pertahanan disusun berlapis. Bila satu lapisan jebol, lapisan berikutnya tetap menahan.

```
Internet
  │
  ▼
[1] Edge Vercel ─────── TLS 1.2+, HSTS, mitigasi DDoS L3/L4, Vercel Firewall (aturan di bawah)
  │
  ▼
[2] Middleware Next.js ─ CSP nonce, CSRF (cek Origin), gate login + MFA untuk /issuer
  │
  ▼
[3] API route ───────── Validasi Zod, rate limit, requireRole() membaca peran dari DB
  │
  ├──► [4] Supabase ─── RLS per tabel, bucket PDF privat, service role hanya di server
  └──► [5] Blockchain ─ AccessControl: hanya ISSUER_ROLE yang bisa issue/revoke
```

## 1. Production (Vercel + Supabase Cloud)

### Header keamanan

Diatur di `next.config.ts` (statis) dan `src/middleware.ts` (CSP per request). Diperiksa otomatis oleh job DAST di CI.

| Header | Nilai |
|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` |
| `Content-Security-Policy` | `default-src 'self'`, `script-src` nonce + `strict-dynamic`, `object-src 'none'`, `frame-ancestors 'none'`, `worker-src 'self'`, `frame-src 'none'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | kamera, mikrofon, lokasi, pembayaran, USB dimatikan |
| `Cross-Origin-Opener-Policy` / `-Resource-Policy` / `-Embedder-Policy` | `same-origin` / `same-origin` / `require-corp` |
| `X-Powered-By` | dihapus (`poweredByHeader: false`) |

### Vercel Firewall

Aturan ini dibuat di dashboard Vercel → Project → Firewall dan dicatat di sini agar bisa ditinjau dan dibuat ulang. Setelah dibuat, ambil tangkapan layar halaman Firewall sebagai bukti.

| # | Aturan | Kondisi | Aksi | Alasan |
|---|---|---|---|---|
| 1 | Rate limit verifikasi | Path = `/api/verify`, lebih dari 60 request/menit per IP | Deny (429) selama 5 menit | Lapisan global. Rate limit di aplikasi hanya per instance serverless |
| 2 | Rate limit login | Host Supabase tidak lewat Vercel, jadi aturan ini untuk `/login` dan `/mfa`: lebih dari 20 request/menit per IP | Challenge | Memperlambat bot brute force |
| 3 | Blokir pemindai | Path diawali `/.env`, `/.git`, `/wp-`, `/phpmyadmin`, `/server-status` | Deny | Lalu lintas pemindai otomatis, tidak ada path ini di aplikasi |
| 4 | Batasi method | Method bukan `GET`, `HEAD`, `POST` | Deny | Aplikasi tidak memakai method lain |
| 5 | Bot Protection (managed) | Aktif | Challenge | Bawaan Vercel |
| — | Attack Challenge Mode | Hanya saat insiden DoS (PB-5) | Challenge semua | Lihat `docs/incident-response.md` |

Fitur rate limit di Vercel Firewall bergantung paket akun. Bila tidak tersedia, rate limit aplikasi dan aturan 3–5 tetap berlaku.

### Deployment

| Kontrol | Implementasi |
|---|---|
| Deploy production hanya lewat pipeline | `vercel.json` mematikan auto-deploy branch `main`. Job `deploy` di `.github/workflows/devsecops.yml` berjalan setelah Security gate lolos |
| Persetujuan manusia | Environment GitHub `production` dapat diberi *required reviewers* |
| Uji sebelum menerima trafik | Deploy dengan `--skip-domain`, health check mendalam, baru `vercel promote` |
| Rollback otomatis | Health check setelah promote gagal → `vercel rollback` ke deployment sebelumnya |
| Preview | Vercel Deployment Protection aktif untuk preview (butuh login Vercel) |

### Supabase Cloud

| Kontrol | Implementasi |
|---|---|
| Row Level Security | Aktif di semua tabel `public`. Pengguna hanya bisa membaca; semua penulisan lewat API server |
| Storage | Bucket `diplomas` privat, unduhan via signed URL 60 detik |
| Kunci | `anon` di browser, `service_role` hanya di environment server Vercel |
| Role monitoring | `grafana_reader` hanya `SELECT` pada `audit_logs` |
| MFA | TOTP wajib untuk staf (AAL2) |

## 2. Stack Docker (staging / self-host)

```
             127.0.0.1:8000                     127.0.0.1:3001
                   │                                  │
   ┌─── jaringan app ───────────┐     ┌─── jaringan data ─────────────────────┐
   │  frontend   backend   kong ─┼─────┼─ kong  auth  rest  storage  db        │
   └────────────────────────────┘     │  loki  alloy  grafana  db-migrate     │
                                      └───────────────────────────────────────┘
```

| Kontrol | Implementasi | Bukti |
|---|---|---|
| Satu pintu masuk | Hanya Kong yang membuka port (8000, hanya `127.0.0.1`). Grafana di `127.0.0.1:3001` untuk operator | `docker-compose.yml` |
| Segmentasi jaringan | `frontend`/`backend` hanya di jaringan `app`, tidak bisa menjangkau `db` | Laporan v2, subbab pengujian isolasi jaringan |
| Rate limit gateway | Kong `rate-limiting`: `/api/verify` 60/menit/IP, `/api/*` 120/menit/IP, `/auth/v1/*` 30/menit dan 300/jam per IP | Header `X-RateLimit-Limit-Minute: 60` pada respons |
| Tanpa kebocoran versi | `KONG_HEADERS=off` menghapus `Server: kong/x.y.z` dan `Via` | ZAP 10036 lolos |
| Hardening container aplikasi | `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, user non-root, tanpa npm di image akhir | Trivy + Checkov di CI |
| Secret | `.env.docker` dibuat acak oleh `npm run docker:env`, tidak di-commit, tidak pernah dicetak | Gitleaks + pre-commit hook |
| Image pihak ketiga | Dipindai Trivy setiap pipeline (laporan) | Job `thirdparty-images` |

## 3. Risiko yang masih diterima

| Risiko | Alasan diterima | Rencana |
|---|---|---|
| `style-src 'unsafe-inline'` | Dibutuhkan Next.js/React; `script-src` tetap ketat | Pantau dukungan nonce untuk style di Next.js |
| Kong 2.8.1 (versi lama) | Versi yang didukung konfigurasi Supabase self-host; hanya untuk staging lokal | Ikuti pembaruan template Supabase self-host |
| Alloy me-mount Docker socket | Perlu untuk membaca log container; hanya di stack lokal | Production memakai log drain Vercel |
| Admin kontrak satu dompet | Demo testnet | Safe multisig untuk production |
