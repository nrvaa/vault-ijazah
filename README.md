# 🎓 Vault Ijazah Digital Berbasis Blockchain

> **Aplikasi Vault Dokumen dan Sertifikat Digital Berbasis Web (Ijazah Digital Berbasis Blockchain)**
> Penerbitan dan verifikasi ijazah dengan arsitektur hybrid *on-chain/off-chain* dan pipeline DevSecOps.

Kampus mengunggah PDF ijazah, sistem mencatat **sidik jari SHA-256**-nya di blockchain, dan siapa pun bisa mengecek keasliannya tanpa login. Perubahan sekecil apa pun pada file PDF akan terdeteksi.

> Seluruh data ijazah di proyek ini **fiktif** dan hanya untuk demonstrasi.

---

## 👥 Peran

| Peran | Siapa | Hak | Akses |
|---|---|---|---|
| **Admin** | Pejabat kampus | Menerbitkan, **mencabut**, membaca audit log | Login + MFA |
| **Issuer** | Staf akademik | Menerbitkan, mengunduh PDF | Login + MFA |
| **Verifier** | Publik / HRD | Memverifikasi ijazah | Tanpa login (rate limited) |

Akun baru **tidak punya peran** sampai admin memberikannya (*deny by default*).

---

## 🏗️ Arsitektur

```
 Verifier ──┐                                   ┌──► Supabase (off-chain)
            ├──► Vercel ──► Next.js (UI + API) ─┤      ├─ Auth + MFA
 Staf ──────┘    Firewall    Middleware: CSP,   │      ├─ Postgres + RLS (metadata, audit_logs)
                             sesi, MFA, CSRF    │      └─ Storage privat (PDF)
                                                │
                                                └──► Blockchain EVM (on-chain)
                                                       └─ DiplomaRegistry: hash + status
```

### Opsi self-host: container per fitur

Deployment Vercel yang ada tetap utuh. Untuk self-host tersedia stack Docker terpisah dengan **8 container**: tujuh service fitur dan satu gateway Nginx. Jumlah ini tidak termasuk Supabase dan jaringan blockchain yang berjalan sebagai layanan eksternal.

| Container | Tanggung jawab |
|---|---|
| `web` | Beranda dan dasbor issuer |
| `auth` | Login, MFA, dan sign out |
| `verify` | Halaman serta API verifikasi publik |
| `issuance` | API penerbitan ijazah |
| `revocation` | API pencabutan ijazah |
| `download` | API unduh PDF |
| `relayer` | Transaksi blockchain; satu-satunya container yang menerima private key |
| `gateway` | Routing URL dan satu-satunya port yang dibuka ke host (`3000`) |

`Dockerfile.feature` memilih route yang dibangun untuk setiap image; ini bukan tujuh salinan aplikasi monolith. Gateway meneruskan request ke service masing-masing. Service relayer tidak terhubung ke gateway dan hanya menerima permintaan bertoken dari service penerbitan/pencabutan pada jaringan backend Docker.

Lihat [panduan presentasi DevSecOps](./docs/panduan-presentasi-devsecops.md) untuk penjelasan workflow, Dependabot, blockchain, path source, dan cara membaca hasil Actions.

### Apa disimpan di mana

| Data | Lokasi | Alasan |
|---|---|---|
| File PDF ijazah | Supabase Storage, bucket **privat** | Hanya server yang bisa akses; unduhan via signed URL 60 detik |
| Nama, NIM, prodi, tanggal lulus | Supabase Postgres + RLS | Hanya staf yang sudah MFA yang bisa membaca |
| Audit log & kejadian keamanan | Supabase Postgres (`audit_logs`) | Jejak audit, sumber data monitoring |
| Hash SHA-256 PDF | Blockchain | Bukti integritas yang tidak bisa diubah |
| `keccak256(nomor seri)` | Blockchain | Kunci pencarian, bukan data pribadi |
| Waktu terbit / cabut | Blockchain | Status VALID / DICABUT |

> ⚠️ **Data pribadi tidak pernah ditulis ke blockchain.**

---

## 🔄 Alur

**Penerbitan** (`POST /api/issuer/diplomas`)

```
Validasi PDF (magic bytes, ukuran, fitur aktif berbahaya)
  → hitung SHA-256
  → simpan PDF ke bucket privat
  → issue(serialKey, docHash) di blockchain
  → simpan metadata + tx hash
  → tampilkan QR ke /verify/<nomor-seri>
```

**Verifikasi** (`/verify`, tanpa login)

```
Unggah PDF → hash dihitung DI BROWSER (file tidak dikirim)
  → getByHash() di blockchain (gratis, read-only)
  → VALID / DICABUT / TIDAK DITEMUKAN
```

Atau scan QR → `/verify/<nomor-seri>` → `getBySerial()`.

**Pencabutan** (`POST /api/issuer/diplomas/:id/revoke`, khusus admin): status on-chain menjadi DICABUT, catatan terbit tetap ada.

---

## ⛓️ Smart Contract

`contracts/DiplomaRegistry.sol` (OpenZeppelin `AccessControl`)

| Fungsi | Siapa | Keterangan |
|---|---|---|
| `issue(serialKey, docHash)` | `ISSUER_ROLE` | Tolak nilai kosong, serial ganda, hash ganda |
| `revoke(serialKey)` | `ISSUER_ROLE` | Tolak bila belum terbit / sudah dicabut |
| `getBySerial`, `getByHash` | Publik | `view`, tanpa gas |
| `grantRole`, `revokeRole` | `DEFAULT_ADMIN_ROLE` | Rotasi dompet relayer |

| Peran on-chain | Dipegang oleh |
|---|---|
| `DEFAULT_ADMIN_ROLE` | Dompet admin kampus (MetaMask) |
| `ISSUER_ROLE` | Dompet server (relayer) yang membayar gas |

**Respon insiden:** jika kunci relayer bocor, admin mencabut `ISSUER_ROLE` dari alamat lama dan memberikannya ke relayer baru. Skenario ini diuji di unit test.

---

## 📁 Struktur Direktori

```
├── .github/workflows/devsecops.yml  # CI: test, Slither, Semgrep, npm audit, Gitleaks, security gate
├── Dockerfile                       # image aplikasi monolith untuk deployment yang sudah ada
├── Dockerfile.feature               # image terpisah untuk masing-masing fitur
├── docker-compose.features.yml      # 7 service fitur + gateway
├── .env.containers.example          # contoh konfigurasi (tanpa secret aktif)
├── containers/gateway/default.conf  # routing Nginx antar service
├── containers/relayer/app/api/internal/ # endpoint internal issue/revoke
├── contracts/DiplomaRegistry.sol
├── test/DiplomaRegistry.ts          # 13 unit test kontrak
├── scripts/
│   ├── deploy.ts                    # deploy lokal / Base Sepolia
│   ├── export-abi.mjs               # ABI → src/lib/chain/abi.ts
│   ├── generate-keys.mjs            # kunci relayer untuk dev/testnet
│   └── select-container-feature.mjs # memilih route untuk image per fitur
├── supabase/migrations/             # tabel, RLS, bucket privat
├── docs/threat-model.md             # STRIDE + OWASP Top 10
└── src/
    ├── middleware.ts                # CSP nonce, sesi, gate MFA, CSRF
    ├── app/
    │   ├── page.tsx                 # beranda
    │   ├── login/, mfa/             # autentikasi + MFA TOTP
    │   ├── issuer/                  # dasbor kampus (terbit, cabut, unduh)
    │   ├── verify/, verify/[serial] # verifikasi publik
    │   └── api/
    │       ├── issuer/diplomas/                 # POST terbitkan
    │       ├── issuer/diplomas/[id]/revoke      # POST cabut (admin)
    │       ├── issuer/diplomas/[id]/download    # GET unduh PDF
    │       └── verify/                          # POST verifikasi (rate limited)
    ├── components/
    └── lib/
        ├── auth/guards.ts           # requireRole: JWT + MFA + peran dari DB
        ├── chain/                   # Viem client, ABI
        ├── security/                # rate limit, validasi PDF
        ├── audit.ts                 # audit log (DB + JSON stdout)
        └── env.ts                   # validasi env (Zod)
```

---

## 🚀 Menjalankan Secara Lokal

Prasyarat: Node.js ≥ 20.9, Supabase CLI + Docker.

```bash
npm install
cp .env.example .env.local
npm run keys:generate            # salin ISSUER_RELAYER_PRIVATE_KEY ke .env.local

npx supabase start               # salin anon key & service role key ke .env.local
npx supabase db reset            # migrasi + seed
#   Aktifkan MFA TOTP di pengaturan Auth

npm run chain:node               # terminal terpisah
npm run chain:deploy:local       # salin DIPLOMA_REGISTRY_ADDRESS ke .env.local

npm run dev                      # http://localhost:3000
```

### Menjalankan stack container per fitur

Siapkan Docker Engine dan Docker Compose v2, salin file contoh konfigurasi, lalu isi nilai Supabase dan deployment kontrak yang valid. Gunakan private key relayer khusus untuk lingkungan ini.

```powershell
Copy-Item .env.containers.example .env.containers
# Edit .env.containers dengan konfigurasi Supabase, kontrak, dan relayer
docker compose --env-file .env.containers -f docker-compose.features.yml up --build -d
```

Buka `http://localhost:3000`. Hanya gateway yang memublikasikan port ke host. Hentikan stack dengan:

```powershell
docker compose --env-file .env.containers -f docker-compose.features.yml down
```

Beri peran ke akun staf (setelah mendaftar di `/login`):

```sql
update public.profiles set role = 'admin'  where email = 'admin@kampus-demo.ac.id';
update public.profiles set role = 'issuer' where email = 'issuer@kampus-demo.ac.id';
```

### Deploy kontrak ke testnet (Base Sepolia)

```bash
# isi BASE_SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY, ISSUER_RELAYER_PRIVATE_KEY di .env.local
# isi saldo deployer + relayer dari faucet Base Sepolia
npm run chain:deploy:testnet
# lalu set RPC_URL=https://sepolia.base.org, CHAIN_ID=84532, DIPLOMA_REGISTRY_ADDRESS=<hasil>
```

### Menjalankan dengan Docker Compose (3 tier)

Seluruh stack berjalan di Docker, termasuk Supabase self-host. Production tetap di Vercel + Supabase cloud.

| Tier | Container | Fungsi |
|---|---|---|
| Frontend | `frontend` | Next.js: halaman |
| Backend | `backend` | Next.js: `/api/*` dan `/auth/signout` |
| Database | `db`, `auth`, `rest`, `storage`, `kong` | Postgres, Supabase Auth (MFA), PostgREST, Storage, gateway |
| Observabilitas | `loki`, `alloy`, `grafana` | Log terpusat, dashboard keamanan, alert ke Discord ([docs/monitoring-logging.md](docs/monitoring-logging.md)) |

`db-migrate` adalah job sekali jalan yang menerapkan `supabase/migrations` lalu berhenti.
Hanya Kong yang membuka port (127.0.0.1:8000), ditambah Grafana di 127.0.0.1:3001 untuk operator. `frontend` dan `backend` tidak bisa menjangkau database secara langsung. Kong membatasi request per IP (rate limiting).

```bash
npm run docker:env     # sekali: buat .env.docker (secret acak + setelan blockchain dari .env.local)
npm run docker:up      # build & jalankan
# buka http://vault.localhost:8000
npm run docker:logs    # lihat log
npm run docker:down    # hentikan (data tetap ada)
npm run docker:reset   # hentikan + hapus data
```

Akun yang didaftarkan lewat `/login` belum punya peran. Beri peran lewat database:

```bash
docker compose --env-file .env.docker exec db psql -U postgres -c \
  "update public.profiles set role = 'admin' where email = '<email>';"
```

### Perintah lain

| Perintah | Fungsi |
|---|---|
| `npm run contracts:test` | Unit test smart contract |
| `npm run contracts:abi` | Kompilasi & ekspor ulang ABI |
| `npm run typecheck` | Type check aplikasi + kode Hardhat |
| `npm run audit:deps` | Pemindaian kerentanan dependensi |
| `npm run secrets:scan` | Pindai secret di perubahan staged (juga berjalan otomatis sebagai pre-commit hook) |
| `npm run dast:local` | OWASP ZAP baseline ke stack Docker, laporan di `reports/dast-local/` |

---

## ⚙️ Variabel Lingkungan

| Variabel | Keterangan |
|---|---|
| `NEXT_PUBLIC_APP_URL` | URL aplikasi (dipakai di QR) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Koneksi Supabase (publik) |
| `SUPABASE_SERVICE_ROLE_KEY` | Melewati RLS — **hanya server** |
| `RPC_URL`, `CHAIN_ID`, `DIPLOMA_REGISTRY_ADDRESS` | Koneksi blockchain |
| `ISSUER_RELAYER_PRIVATE_KEY` | Kunci dompet relayer — **hanya server** |
| `MAX_UPLOAD_BYTES`, `RATE_LIMIT_*` | Batas unggahan & rate limit |

> ⚠️ Jangan pernah commit `.env` / `.env.local`. Di Vercel, simpan secret sebagai *Sensitive Environment Variables*.

---

## 🛡️ Pipeline CI/CD

Setiap *push* dan *pull request* ke `main` menjalankan job paralel berikut. Pipeline **gagal** bila ada temuan berisiko tinggi.

| Job | Tool | Gagal bila |
|---|---|---|
| App | `tsc`, `next build`, cek ABI sinkron | Error build/type |
| Contracts | Hardhat test | Test gagal |
| SAST kontrak | Slither | Temuan ≥ medium |
| SAST aplikasi | Semgrep (OWASP Top 10) | Temuan severity ERROR |
| SCA | `npm audit`, dependency review | Kerentanan ≥ high |
| Secrets | Gitleaks (seluruh riwayat) | Secret terdeteksi |
| Container | Docker build + Trivy image, lalu push ke GHCR | CVE HIGH/CRITICAL yang sudah ada perbaikannya |
| IaC | Checkov (Dockerfile + GitHub Actions) | Ada pemeriksaan yang gagal |
| DAST | OWASP ZAP baseline terhadap container aplikasi | Aturan FAIL di `.zap/rules.tsv` (CSP, COEP, clickjacking, dsb.) |
| Image pihak ketiga | Trivy untuk semua image di `docker-compose.yml` | Tidak memblokir (laporan) |
| **Security gate** | — | Salah satu job di atas gagal |
| Deploy | Vercel CLI: deploy tanpa domain → health check → promote → health check | Health check gagal (rollback otomatis) |

Image hanya di-push ke registry **setelah** lolos scan Trivy. Production hanya di-deploy **setelah** Security gate lolos (`vercel.json` mematikan auto-deploy dari `main`).

Workflow `uptime.yml` memeriksa `/api/health?deep=1` production setiap 15 menit dan mengirim alert ke Discord bila gagal.

Secret juga dicegah sejak sebelum commit: `npm install` memasang pre-commit hook (`.githooks/pre-commit`) yang menjalankan Gitleaks atau pemindai pola bawaan.

Dokumen terkait: [respon insiden](docs/incident-response.md), [monitoring & logging](docs/monitoring-logging.md), [keamanan jaringan & cloud](docs/network-cloud-security.md), [threat model](docs/threat-model.md).

---

## 🤝 Kontribusi

1. Buat branch fitur: `git checkout -b feat/nama-fitur`
2. Commit dengan format *Conventional Commits*.
3. Pastikan semua pemeriksaan CI lolos.
4. Buka Pull Request dan minta review.
