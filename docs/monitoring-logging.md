# Logging, SIEM, Monitoring & Alert

## Gambaran

```
 frontend/backend ──stdout JSON──┐
 auth (GoTrue) ───login, MFA─────┤
 kong ────────────access log─────┼──► Alloy ──► Loki ──┐
 db, rest, storage ──error───────┘                     ├──► Grafana ──► alert ──► Discord
                                                       │     (dashboard, 8 aturan alert)
 API server ──insert──► Postgres audit_logs ───────────┘
                         (role baca-saja grafana_reader)

 GitHub Actions uptime.yml ──/api/health?deep=1 tiap 15 menit──► Discord
 Job deploy ──health check setelah promote──► rollback otomatis + Discord
```

| Komponen | File | Fungsi |
|---|---|---|
| Jejak audit | `src/lib/audit.ts`, tabel `audit_logs` | Setiap aksi penting dicatat dengan level `info` / `warning` / `critical`, aktor, IP, dan metadata |
| Log container | `docker/alloy/config.alloy` → `docker/loki/loki.yml` | Semua stdout/stderr container stack dikumpulkan ke Loki, retensi 30 hari |
| Dashboard | `docker/grafana/dashboards/vault-security.json` | *Vault Ijazah - Keamanan & Audit* |
| Alert | `docker/grafana/provisioning/alerting/rules.yml` | 8 aturan, dikirim ke Discord |
| Uptime | `.github/workflows/uptime.yml` | Health check production |

Semua konfigurasi Grafana di-provision dari file (tidak bisa diubah lewat UI), jadi dashboard dan alert ikut ter-review di pull request.

## Kejadian yang dicatat aplikasi

| Aksi | Level | Kapan |
|---|---|---|
| `diploma.issued` | info | Ijazah terbit (hash + tx hash di metadata) |
| `diploma.downloaded` | info | Staf mengunduh PDF |
| `diploma.revoked` | warning | Ijazah dicabut |
| `diploma.upload_rejected` | warning | PDF ditolak validasi (JavaScript tertanam, bukan PDF, terlalu besar) |
| `diploma.metadata_failed` | critical | Transaksi on-chain sukses tetapi metadata gagal disimpan |
| `auth.forbidden` | warning | Pengguna login + MFA mencoba API di luar perannya (403) |
| `verify.valid` / `verify.revoked` | info | Verifikasi publik |
| `verify.not_found` | warning | Dokumen tidak dikenal (indikasi palsu) |
| `verify.rate_limited` | warning | Rate limit verifikasi terpicu |

Login gagal dicatat oleh GoTrue (Supabase Auth) dan diambil dari Loki.

## Aturan alert

| Aturan | Sumber | Ambang | Severity | Playbook |
|---|---|---|---|---|
| Kejadian critical di aplikasi | audit_logs | > 0 dalam 5 menit | critical | PB-4 |
| Lonjakan verifikasi dokumen tidak dikenal | audit_logs | ≥ 10 dalam 5 menit | warning | PB-3 |
| Rate limit verifikasi sering terpicu | audit_logs | ≥ 5 dalam 5 menit | warning | PB-5 |
| Pencabutan ijazah massal | audit_logs | ≥ 3 dalam 10 menit | critical | PB-2 |
| Unggahan PDF berbahaya berulang | audit_logs | ≥ 3 dalam 10 menit | warning | PB-2 |
| Percobaan akses tanpa hak | audit_logs | ≥ 3 dalam 10 menit | warning | PB-2 |
| Login gagal berulang (brute force) | Loki (GoTrue) | ≥ 5 dalam 5 menit | warning | PB-2 |
| Error 5xx di gateway | Loki (Kong) | ≥ 10 dalam 5 menit | critical | PB-1 |

Playbook ada di [incident-response.md](incident-response.md).

## Menjalankan

```bash
npm run docker:env     # menambah GRAFANA_ADMIN_PASSWORD, GRAFANA_DB_PASSWORD, DISCORD_WEBHOOK_URL ke .env.docker
npm run docker:up
```

- Grafana: http://127.0.0.1:3001, user `admin`, password = `GRAFANA_ADMIN_PASSWORD` di `.env.docker`.
- Isi `DISCORD_WEBHOOK_URL` (Discord → Server Settings → Integrations → Webhooks) lalu `docker compose --env-file .env.docker up -d grafana`. Tanpa webhook, alert tetap tampil di Grafana → Alerting.

### Menghubungkan ke Supabase Cloud (production)

1. Jalankan migrasi `supabase/migrations/20261215000000_grafana_reader.sql` (ikut `supabase db push`).
2. Di SQL editor: `alter role grafana_reader with login password '<acak>';`
3. Isi di `.env.docker`:
   ```
   GRAFANA_DB_HOST=aws-0-<region>.pooler.supabase.com:5432
   GRAFANA_DB_USER=grafana_reader.<project-ref>
   GRAFANA_DB_PASSWORD=<acak>
   GRAFANA_DB_SSLMODE=require
   ```

Untuk production, isi GitHub secret `DISCORD_WEBHOOK_URL` dan variable `PRODUCTION_URL` agar uptime monitor dan notifikasi rollback aktif.

## Keputusan keamanan

| Keputusan | Alasan |
|---|---|
| Grafana memakai role `grafana_reader`, hanya `SELECT` pada `audit_logs` | Least privilege. Grafana tidak bisa membaca nama/NIM di `diplomas`, akun di `auth.users`, atau file PDF |
| Grafana hanya di `127.0.0.1:3001`, sign-up dan akses anonim mati | Alat operasional, tidak untuk publik |
| Konfigurasi Grafana read-only (provisioning file) | Penyerang yang masuk Grafana tidak bisa diam-diam mematikan alert |
| Label Loki hanya `service`, `container`, `stream`, `level`, `type` | IP dan user ID tidak dijadikan label (kardinalitas dan privasi); tetap bisa dicari lewat filter LogQL |
| Alloy me-mount Docker socket read-only | Dibutuhkan untuk membaca log container. Socket tetap memberi akses setara root ke daemon, jadi Alloy hanya dipakai di stack lokal/staging. Production (Vercel) memakai log drain bawaan Vercel |

## Bukti pengujian (15 Desember 2026, stack lokal)

- Datasource `Audit Logs` dan `Loki`: health check Grafana `OK`.
- Dashboard dan 8 aturan alert ter-provision otomatis.
- 40 request `POST /api/verify` dalam satu menit: 10 ditolak (429) oleh rate limit aplikasi, 11 kejadian `verify.rate_limited` masuk `audit_logs`, alert *Rate limit verifikasi sering terpicu* berstatus Firing.
- 30 request lainnya mendapat 503 karena node blockchain lokal mati. Alert *Error 5xx di gateway* (dari access log Kong di Loki) ikut Firing, jadi gangguan layanan juga terdeteksi.
- Grafana mencoba mengirim kedua alert ke Discord. Pengiriman ditolak `404 Unknown Webhook` karena `DISCORD_WEBHOOK_URL` masih placeholder; jalurnya sudah berjalan, tinggal diisi webhook asli.
- `GET /api/health?deep=1` mengembalikan `503` dengan `"blockchain":"fail"` saat node RPC dimatikan.
