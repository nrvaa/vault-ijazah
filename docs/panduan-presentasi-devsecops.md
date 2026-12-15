# Panduan Presentasi: DevSecOps, GitHub Actions, Blockchain, dan Container

Dokumen ini merangkum konfigurasi repository saat ini sebagai bahan presentasi. Nama job, perintah, jalur file, dan batas gagal mengikuti konfigurasi yang ada; bagian yang belum dijalankan otomatis ditandai sebagai batasan.

## 1. Menemukan repository di perangkat mana pun

Semua jalur di dokumen ini relatif terhadap **root repository** (folder yang berisi `package.json`). Jangan mengunci jalur seperti `D:\...` atau `/home/...`; lokasi clone berbeda di tiap perangkat.

```text
<REPO_ROOT>/
```

Cari root dari terminal:

```powershell
# PowerShell
$repo = git rev-parse --show-toplevel
Set-Location $repo
```

```bash
# macOS / Linux / Git Bash
cd "$(git rev-parse --show-toplevel)"
```

Jika command gagal, terminal belum berada di dalam clone repository yang benar. Buka folder clone lalu ulangi. Path seperti `<REPO_ROOT>/src/...` di bawah dapat dibuka dari root tersebut di VS Code.

## 2. Ringkasan arsitektur

```text
Pull request / push main / jadwal mingguan
                 │
                 ▼
  9 job pemeriksaan GitHub Actions berjalan paralel
                 │
                 ▼
       Security gate menunggu semuanya
                 │
     push main saja│semua job sukses
                 ▼
     GHCR: image bertag commit SHA
```

GitHub Actions memeriksa kode dan membuat image Docker monolith dari `Dockerfile`. Workflow ini **tidak** men-deploy aplikasi ke Vercel; deployment Vercel, bila diaktifkan, berasal dari integrasi Vercel di luar workflow ini.

Stack self-host per fitur di `docker-compose.features.yml` adalah pilihan terpisah dan saat ini **belum dibuild oleh job CI**. Job Container dan DAST masih menggunakan `Dockerfile` monolith.

## 3. Dependabot

Konfigurasi ada di `<REPO_ROOT>/.github/dependabot.yml`.

| Ecosystem | Yang diperbarui | Jadwal | Pengaturan |
|---|---|---|---|
| `npm` | Dependensi `package.json` dan lockfile di root (`/`) | Mingguan | Maksimal 10 PR terbuka; update minor dan patch digabung dalam grup `minor-and-patch`; major tetap terpisah |
| `github-actions` | Versi action yang dipakai workflow, misalnya `actions/checkout` | Mingguan | Tidak ada limit khusus di file, sehingga limit default Dependabot berlaku |

Dependabot **membuka pull request**, bukan langsung mengubah versi di branch utama. Saat PR Dependabot ditujukan ke `main`, pemeriksaan `pull_request` berjalan, termasuk Dependency Review. Tinjau perubahan manifest/lockfile, catatan rilis, dan hasil Actions sebelum merge. Tidak ada auto-merge yang dikonfigurasi.

Konfigurasi saat ini tidak mencakup ecosystem `docker`; tag base image seperti `node:24-alpine` dan image Nginx perlu ditinjau/ditingkatkan secara terpisah.

## 4. Kapan pipeline berjalan

Sumber konfigurasi: `<REPO_ROOT>/.github/workflows/devsecops.yml`.

| Event | Apakah workflow berjalan? | Apakah image dipublikasikan? |
|---|---|---|
| Push ke `main` | Ya, semua job | Ya, hanya jika seluruh pemeriksaan dan Security gate sukses |
| Pull request dengan target `main` | Ya, semua job; Dependency Review ikut berjalan | Tidak |
| Jadwal mingguan, Senin pukul 02:00 UTC | Ya, semua job | Tidak |
| Push ke branch lain atau PR dengan target branch selain `main` | Tidak berdasarkan filter workflow saat ini | Tidak |
| Manual `workflow_dispatch` | Belum dikonfigurasi | — |

`concurrency` membatalkan run lama pada ref yang sama ketika ada run lebih baru. Status `cancelled` karena itu tidak selalu berarti sebuah test gagal.

Workflow tidak memakai filter `paths`; setiap push/PR dengan target branch yang sesuai menjalankan seluruh job, termasuk perubahan dokumentasi saja.

## 5. Cara membaca hasil di GitHub Actions

1. Buka repository di GitHub → **Actions** → **DevSecOps Pipeline**.
2. Pilih run berdasarkan branch, event, commit SHA, dan waktu.
3. Buka job merah, lalu cari step pertama dengan tanda gagal. Step setelahnya bisa berstatus skipped karena step terdahulu sudah menghentikan job.
4. Baca pesan error dan annotation di log. Jika hasil scanner dibuat, cek **Summary**, **Artifacts**, atau **Security → Code scanning**.
5. Setelah perbaikan, push commit baru atau rerun workflow. Jangan menganggap job skipped sebagai lulus.

### Pemeriksaan/job dan kriteria lulus

| Nama job di Actions | Yang diperiksa / input utama | Lulus jika… | Hasil yang perlu dibaca |
|---|---|---|---|
| `App — typecheck & build` (`app`) | `npm ci`; compile kontrak; sinkronisasi ABI; `npm run typecheck`; `npm run build` | Semua command sukses dan ABI hasil generate sama dengan file yang di-commit | Step merah memberi lokasi error TypeScript, build, dependency install, atau ABI |
| `Contracts — test` (`contracts`) | `npx hardhat test` terhadap `contracts/` dan `test/` | Semua unit test kontrak lulus | Nama test yang gagal dan pesan revert/assertion |
| `SAST — Slither` (`slither`) | Hasil kompilasi Hardhat dan kontrak; `fail-on: medium` | Tidak ada temuan yang mencapai ambang gagal Slither | Log Slither dan temuan SARIF kategori `slither` di Code scanning |
| `SAST — Semgrep` (`semgrep`) | Rule pack `p/default`, `p/owasp-top-ten`, `p/typescript`; hanya severity `ERROR` menjadi gate | `semgrep scan ... --severity ERROR --error` exit code 0 | Log rule, file, baris, dan SARIF kategori `semgrep` |
| `SCA — Dependency scan` (`sca`) | `npm audit --omit=dev --audit-level=high`; Dependency Review khusus PR | Tidak ada kerentanan produksi high/critical yang menggagalkan audit dan tidak ada dependency PR di atas ambang `high` | Nama package, jalur dependency, advisory, severity, dan versi perbaikan |
| `Secret scan — Gitleaks` (`secrets`) | Riwayat Git yang di-fetch penuh (`fetch-depth: 0`) | Gitleaks tidak menemukan secret yang terdeteksi | Log dan SARIF kategori `gitleaks`; `--redact` menyamarkan nilai secret |
| `Container — build & Trivy scan` (`container`) | `docker build` dengan `Dockerfile`; scan Trivy; gate `HIGH,CRITICAL` dengan `--ignore-unfixed` | Build sukses dan tidak ada HIGH/CRITICAL yang sudah memiliki perbaikan | SARIF kategori `trivy`; log gate menunjukkan package dan fix version |
| `DAST — OWASP ZAP` (`dast`) | Aplikasi monolith berjalan di container staging; scan baseline ke `http://localhost:3000` | Health endpoint siap dan rule ZAP bertanda `FAIL` tidak terpicu | Artifacts `zap-report.*`, Summary, `.zap/rules.tsv`, dan log staging bila gagal |
| `IaC — Checkov` (`iac`) | `checkov -d . --framework dockerfile github_actions` | Checkov tidak menemukan policy violation yang menggagalkan command | CLI output dan SARIF kategori `checkov` |
| `Security gate` (`security-gate`) | Menunggu sembilan job pemeriksaan di atas (`needs`) | Semua job yang dibutuhkan sukses | Gate ini adalah penghalang agregat, bukan scanner tersendiri |
| `Publish image — GHCR` (`publish`) | Mengambil artifact image hasil scan, login ke GHCR, lalu push | Hanya berjalan pada push ke `main` setelah gate sukses dan push berhasil | Tag image memakai commit SHA: `ghcr.io/<owner>/<repo>:<sha>` |

### Path input utama per pemeriksaan

| Job | Path yang diperiksa atau digunakan |
|---|---|
| `app` | `package.json`, `package-lock.json`, seluruh source `src/`, `contracts/`, `hardhat.config.ts`, `scripts/export-abi.mjs`, `src/lib/chain/abi.ts` |
| `contracts` | `contracts/`, `test/`, `hardhat.config.ts`, dan package/lockfile |
| `slither` | `contracts/`, `hardhat.config.ts`, serta hasil compile di `artifacts/contracts/` |
| `semgrep` | Seluruh repository hasil checkout (`.`), memakai rule pack yang ditentukan di workflow |
| `sca` | `package.json` dan `package-lock.json`; audit dibatasi ke dependency produksi, Dependency Review membaca perubahan PR |
| `secrets` | Riwayat repository Git (`git .` dengan `fetch-depth: 0`), bukan hanya file yang berubah |
| `container` | Docker build context root (`.`), terutama `Dockerfile`, `.dockerignore`, package files, dan source yang di-copy Dockerfile |
| `dast` | `Dockerfile` staging, aplikasi yang berjalan, `src/app/api/health/route.ts`, `src/middleware.ts`, dan `.zap/rules.tsv` |
| `iac` | Seluruh root (`-d .`) tetapi hanya framework `dockerfile` dan `github_actions`; tidak meminta framework Compose |
| `security-gate` / `publish` | Tidak scan source tambahan; gate memakai status job, publish mengunduh artifact `scanned-image` dari job `container` |

### Penyebab umum kegagalan dan tindak lanjut

| Pemeriksaan | Contoh penyebab | Tindak lanjut |
|---|---|---|
| App / ABI | Type error; build gagal; kontrak berubah tetapi `src/lib/chain/abi.ts` belum diperbarui | Perbaiki kode; untuk perubahan kontrak jalankan `npm run contracts:abi`, lalu commit ABI yang dihasilkan |
| Contracts | Assertion gagal, role salah, kondisi duplikat/zero-value tidak tertangani | Periksa test dan implementasi `contracts/DiplomaRegistry.sol` |
| Slither / Semgrep | Temuan security pada kontrak atau aplikasi | Baca rule dan data flow, perbaiki akar masalah; jangan menekan temuan tanpa alasan yang terdokumentasi |
| SCA / Dependency Review | Versi rentan di dependency tree atau dependency baru berisiko | Update dependency dan lockfile; verifikasi perubahan kompatibilitas lalu jalankan ulang |
| Gitleaks | Secret ditemukan di file atau commit lama | Cabut/rotasi secret segera. Menghapusnya di commit terbaru tidak menghapusnya dari riwayat Git; gunakan prosedur pembersihan riwayat yang disetujui |
| Container / Trivy | Docker build gagal atau ada CVE HIGH/CRITICAL yang memiliki fix | Perbarui base image/package, rebuild, dan scan ulang. `--ignore-unfixed` hanya mengecualikan temuan yang belum punya fix dari gate, bukan dari laporan |
| DAST | Container staging tidak sehat dalam batas tunggu sekitar 60 detik, atau rule `FAIL` terpenuhi | Periksa `/api/health`, log staging, header/cookie/CORS, lalu buka report ZAP |
| IaC / GitHub Actions | Checkov menemukan konfigurasi Dockerfile/workflow yang tidak aman; instalasi Checkov/network gagal | Baca ID policy dan path pada output; perbaiki konfigurasi atau dependensi tooling |
| Publish | Artifact tidak ditemukan, izin `packages: write`/login gagal, atau push GHCR ditolak | Pastikan gate dan upload artifact sukses, izin repository/package benar, lalu cek log `docker load/login/push` |
| Security gate | Biasanya menjadi skipped jika salah satu `needs` gagal atau dibatalkan | Cari job pemeriksaan pertama yang merah/cancelled; gate bukan akar masalah |

Upload SARIF memakai `github/codeql-action/upload-sarif@v3`. Upload berjalan dengan kondisi `always()` jika file SARIF ada; karena itu sebuah scanner bisa gagal tetapi hasilnya tetap tersedia. Laporan ZAP diunggah sebagai artifact `zap-report`. Akses Code scanning juga bergantung pada izin dan fitur keamanan repository GitHub.

**Merge protection:** workflow menyediakan status pemeriksaan, tetapi repository harus mengatur branch protection/ruleset agar status yang diwajibkan benar-benar memblokir merge. Konfigurasi branch protection tidak berada di file workflow ini.

### Alur publikasi image

Job `container` membangun dan memindai image, lalu menyimpan image yang sama sebagai artifact `scanned-image`. `security-gate` menunggu seluruh job pemeriksaan. Job `publish` hanya bergantung pada gate, mengambil artifact yang telah dipindai, lalu mendorongnya ke GHCR pada push ke `main`. Ini mencegah image dipublikasikan hanya karena Trivy lolos sementara pemeriksaan lain gagal, dan menghindari rebuild image yang berbeda setelah scan.

## 6. Alur blockchain dan penyimpanan

```text
PENERBITAN
Issuer/Admin + MFA
  → POST /api/issuer/diplomas
  → validasi metadata dan PDF, hitung SHA-256
  → simpan PDF privat di Supabase Storage
  → serialKey = keccak256(nomor seri)
  → relayer mengirim issue(serialKey, docHash) ke DiplomaRegistry
  → simpan metadata dan transaction hash ke Supabase

VERIFIKASI PDF
Verifier memilih PDF
  → browser menghitung SHA-256; isi PDF tidak dikirim
  → POST /api/verify hanya membawa hash
  → RPC memanggil getByHash()
  → hasil: valid / revoked / not_found

PENCABUTAN
Admin + MFA
  → POST /api/issuer/diplomas/{id}/revoke
  → relayer mengirim revoke(serialKey)
  → status kontrak menjadi Revoked; metadata off-chain diperbarui
```

Kontrak tidak menyimpan nama, NIM, program studi, atau PDF. Data on-chain yang relevan adalah hash dokumen, hash nomor seri, status, waktu terbit/cabut, serta event. PDF dan metadata berada di Supabase; bucket PDF privat dan unduhan memakai signed URL berumur 60 detik.

| Fungsi | Path utama |
|---|---|
| Smart contract, role `DEFAULT_ADMIN_ROLE` dan `ISSUER_ROLE`, status dan event | `<REPO_ROOT>/contracts/DiplomaRegistry.sol` |
| Unit test kontrak, termasuk duplicate, role, revoke, dan respons insiden | `<REPO_ROOT>/test/DiplomaRegistry.ts` |
| Compiler, Hardhat network, artifact/test/cache paths | `<REPO_ROOT>/hardhat.config.ts` |
| Deploy lokal/Base Sepolia | `<REPO_ROOT>/scripts/deploy.ts` |
| Generate ulang ABI dari artifact Hardhat | `<REPO_ROOT>/scripts/export-abi.mjs` |
| ABI yang digunakan aplikasi (dihasilkan otomatis) | `<REPO_ROOT>/src/lib/chain/abi.ts` |
| Viem client, serial key, pembacaan dan penulisan kontrak | `<REPO_ROOT>/src/lib/chain/registry.ts` |
| API terbitkan, cabut, unduh, dan verifikasi | `<REPO_ROOT>/src/app/api/issuer/diplomas/route.ts`; `<REPO_ROOT>/src/app/api/issuer/diplomas/[id]/revoke/route.ts`; `<REPO_ROOT>/src/app/api/issuer/diplomas/[id]/download/route.ts`; `<REPO_ROOT>/src/app/api/verify/route.ts` |
| UI verifikasi; hash file dihitung pada browser | `<REPO_ROOT>/src/app/verify/page.tsx`; `<REPO_ROOT>/src/components/VerifyForm.tsx` |
| Skema database, RLS, audit log, dan bucket privat | `<REPO_ROOT>/supabase/migrations/20261102000000_init_schema.sql` |

### Sinkronisasi ABI dan test kontrak

Job `app` menjalankan `npx hardhat compile`, lalu `node scripts/export-abi.mjs` dan `git diff --exit-code src/lib/chain/abi.ts`. Jika source Solidity berubah, hasil ABI baru harus ikut di-commit. `contracts` menjalankan `npx hardhat test`; job ini tidak menggantikan typecheck/build aplikasi.

Untuk test lokal: `npm run contracts:test`. Untuk compile dan ekspor ABI: `npm run contracts:abi`. Deploy membutuhkan environment sesuai jaringan; jangan commit private key atau file `.env`.

## 7. Jumlah container dan alur self-host

Stack di `<REPO_ROOT>/docker-compose.features.yml` mendefinisikan **8 container aplikasi/infrastruktur**: tujuh service fitur dan satu gateway. Supabase dan jaringan EVM adalah layanan eksternal sehingga tidak termasuk hitungan ini.

| Service | Fungsi dan routing | Private key blockchain? |
|---|---|---|
| `web` | Beranda `/` dan dasbor `/issuer`; image hanya mempertahankan route UI tersebut | Tidak |
| `auth` | Login `/login`, MFA `/mfa`, dan `/auth/signout` | Tidak |
| `verify` | Halaman `/verify` dan `/verify/{serial}`, API `POST /api/verify` | Tidak |
| `issuance` | `POST /api/issuer/diplomas`; menyimpan file/metadata, lalu meminta transaksi ke relayer | Tidak |
| `revocation` | `POST /api/issuer/diplomas/{id}/revoke`; meminta transaksi ke relayer | Tidak |
| `download` | `GET /api/issuer/diplomas/{id}/download`; membuat signed URL setelah otorisasi | Tidak |
| `relayer` | Endpoint internal issue/revoke; key dan RPC hanya disediakan di service ini | **Ya** |
| `gateway` | Nginx memetakan URL dan satu-satunya service yang membuka port host `3000` | Tidak |

Gateway ada di `<REPO_ROOT>/containers/gateway/default.conf`. Pemilihan route per image ada di `<REPO_ROOT>/scripts/select-container-feature.mjs`; resep build-nya `<REPO_ROOT>/Dockerfile.feature`. Route relayer internal berada di `<REPO_ROOT>/containers/relayer/app/api/internal/`. Issuance/revocation berkomunikasi dengan relayer melalui jaringan backend Docker dan token layanan; relayer tidak membuka port ke host/gateway.

Setiap Next.js service tetap memiliki endpoint health `/api/health`. Compose menentukan restart policy, health dependency, resource limits, log rotation, non-root runtime dari Dockerfile, dan port gateway.

**Jangan mencampur hitungan ini dengan:**

- `Dockerfile` monolith: tiga stage build/dependency/runtime, tetapi hasil akhirnya satu runtime container.
- Job DAST: saat workflow berjalan, container staging aplikasi dan container scanner ZAP bersifat sementara; keduanya bukan service permanen Compose.
- Supabase lokal: tidak didefinisikan dalam `docker-compose.features.yml` saat ini.

### Menjalankan stack

Dari root repository, salin file contoh lalu isi konfigurasi Supabase, alamat kontrak, token internal acak (minimal 32 karakter), dan private key relayer yang sesuai. File `.env.containers` tidak boleh di-commit.

```powershell
Copy-Item .env.containers.example .env.containers
docker compose --env-file .env.containers -f docker-compose.features.yml up --build -d
```

```bash
cp .env.containers.example .env.containers
docker compose --env-file .env.containers -f docker-compose.features.yml up --build -d
```

Buka `http://localhost:3000`. Hentikan stack dengan:

```powershell
docker compose --env-file .env.containers -f docker-compose.features.yml down
```

### Batasan pipeline container

Workflow GitHub Actions saat ini membangun/scanning `Dockerfile` monolith. Ia belum menjalankan `docker compose` atau membangun tujuh image fitur. Checkov dipanggil dengan framework `dockerfile` dan `github_actions`; konfigurasi itu tidak meminta framework Compose. Jadi status hijau workflow saat ini **bukan** bukti bahwa seluruh stack delapan service sudah berhasil start.

## 8. Peta folder/fungsi untuk bahan slide

| Jalur relatif dari `<REPO_ROOT>` | Isi / fungsi |
|---|---|
| `.github/workflows/devsecops.yml` | Trigger, job CI/SAST/SCA/DAST/IaC, gate, dan publish |
| `.github/dependabot.yml` | Jadwal update npm dan GitHub Actions |
| `.zap/rules.tsv` | ZAP alert yang harus gagal (`FAIL`) dan yang hanya menjadi peringatan (`WARN`) |
| `package.json`, `package-lock.json` | Script, dependencies, versi terkunci, input SCA/build |
| `Dockerfile`, `.dockerignore` | Image monolith untuk CI/staging; pengecualian konteks dan file rahasia |
| `Dockerfile.feature` | Image Next.js per feature |
| `docker-compose.features.yml` | Delapan service, environment, jaringan, port, healthcheck, dan resource limit |
| `containers/gateway/default.conf` | Routing Nginx ke service fitur |
| `containers/relayer/app/api/internal/` | Endpoint transaksi internal issue/revoke |
| `scripts/select-container-feature.mjs` | Menyisakan route yang sesuai saat build image fitur |
| `contracts/`, `test/`, `hardhat.config.ts` | Solidity, pengujian, konfigurasi compiler/network Hardhat |
| `scripts/deploy.ts`, `scripts/export-abi.mjs` | Deploy kontrak dan ekspor ABI |
| `src/app/` | Halaman dan API Next.js |
| `src/components/` | Form verifikasi, header, aksi ijazah, dan komponen UI |
| `src/lib/chain/` | ABI, koneksi Viem, relay client/auth |
| `src/lib/auth/`, `src/lib/security/`, `src/lib/supabase/` | Guard role/MFA, validasi/rate limit, akses Supabase |
| `supabase/migrations/` | Schema, RLS, audit log, serta konfigurasi bucket |
| `docs/` | Threat model dan panduan ini |

Path ini dapat dipindah bersama repository; gunakan root hasil `git rev-parse --show-toplevel`, bukan path mesin tertentu.

## 9. Pembersihan folder

Folder `.claude` di root adalah konfigurasi lokal yang diabaikan Git dan tidak menjadi input GitHub Actions. Folder tersebut telah dihapus dari workspace lokal. Karena tidak terlacak, penghapusannya **tidak muncul sebagai perubahan yang dapat dipush**. Tidak ada direktori source aplikasi/kontrak yang dihapus: workflow menggunakan banyak direktori secara langsung maupun tidak langsung untuk build, test, dan scan.

## 10. Usulan urutan slide

1. Tujuan aplikasi dan data yang on-chain/off-chain.
2. Dependabot: ecosystem, jadwal, PR update.
3. Trigger dan diagram CI/CD dari PR sampai GHCR.
4. Sembilan job pemeriksaan dan aturan lulus/gagal.
5. Cara membaca run, log, SARIF, artifact, dan penyebab merah.
6. Alur issue → verify → revoke pada blockchain beserta path source.
7. Delapan container self-host, routing gateway, dan batasan CI saat ini.
8. Kesimpulan: hasil yang sudah otomatis, hal yang masih manual, dan cara menjalankan lokal.
