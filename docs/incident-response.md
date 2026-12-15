# SOP Respon Insiden — Vault Ijazah Digital

Dokumen ini dipakai saat alert keamanan berbunyi atau layanan bermasalah. Alur mengikuti NIST SP 800-61 r2: persiapan, deteksi dan analisis, penahanan, pemulihan, lalu evaluasi pasca-insiden.

Setiap alert Grafana dan pesan Discord membawa tautan `runbook` ke salah satu playbook di bawah.

---

## 1. Peran

| Peran | Tugas | Dipegang oleh |
|---|---|---|
| Incident Commander (IC) | Memimpin, memutuskan penahanan, menulis kronologi | Ketua tim |
| Ops | Menjalankan rollback, rotasi secret, memeriksa log | Anggota DevOps |
| Admin kontrak | Memegang dompet `DEFAULT_ADMIN_ROLE`, mencabut / memberi peran on-chain | Pejabat kampus (demo: ketua tim) |
| Komunikasi | Memberi tahu pihak kampus dan verifier bila layanan terdampak | Anggota tim |

Satu orang boleh memegang lebih dari satu peran, tetapi IC harus jelas sejak awal.

## 2. Tingkat keparahan

| Level | Contoh | Respons awal | Target pulih |
|---|---|---|---|
| SEV-1 | Kunci relayer / service role bocor, pencabutan ijazah massal, production down | Maksimal 15 menit | 1 jam |
| SEV-2 | Brute force login, lonjakan ijazah palsu, kejadian `critical` di audit log | Maksimal 1 jam | 4 jam |
| SEV-3 | Rate limit sering terpicu, unggahan berbahaya ditolak, CVE baru di dependensi | Hari kerja yang sama | 3 hari kerja |

## 3. Sumber deteksi

| Sumber | Yang dipantau | Ke mana alert dikirim |
|---|---|---|
| Grafana (`docker/grafana`) | `audit_logs` dan log container di Loki: critical, verifikasi palsu, rate limit, pencabutan massal, 403, login gagal, 5xx | Discord `#keamanan` |
| `.github/workflows/uptime.yml` | `GET /api/health?deep=1` production setiap 15 menit | Discord + email GitHub |
| Job `deploy` di pipeline | Health check setelah deploy | Rollback otomatis + Discord |
| Pipeline mingguan (Senin 02.00 UTC) | CVE baru (npm audit, Trivy) | Tab Actions / Security |

## 4. Alur umum

1. **Deteksi dan triase (≤ 15 menit).** Buka alert, tentukan SEV, tunjuk IC. Buat thread di Discord `#insiden` dan catat jam mulai.
2. **Analisis.** Buka dashboard Grafana *Vault Ijazah - Keamanan & Audit*. Cari IP, aktor (`actor_id`), dan aksi di tabel kejadian terbaru. Untuk log mentah, buka Explore → Loki: `{job="vault-ijazah", service="backend"}`.
3. **Penahanan.** Jalankan langkah di playbook yang sesuai. Utamakan langkah yang bisa dibalik (cabut peran, rollback, blokir IP).
4. **Pemulihan.** Pulihkan layanan, pastikan `/api/health?deep=1` hijau dan alert kembali *Normal*.
5. **Pasca-insiden (≤ 3 hari kerja).** Tulis laporan dengan templat di bagian 6, perbarui threat model di Threat Dragon bila ada ancaman baru.

---

## 5. Playbook

### PB-1. Deploy rusak atau layanan down

**Pemicu:** job `deploy` gagal health check, `uptime.yml` merah, alert *Error 5xx di gateway*.

1. Lihat run terakhir di tab Actions. Bila job `deploy` sudah melakukan rollback otomatis, lanjut ke langkah 4.
2. Rollback manual ke deployment sebelumnya:
   ```bash
   vercel ls --prod                       # cari URL deployment terakhir yang sehat
   vercel rollback <url-deployment-sehat> --token=$VERCEL_TOKEN
   ```
   Bisa juga lewat dashboard Vercel → Deployments → *Instant Rollback*.
3. Bila penyebabnya Supabase atau RPC blockchain (lihat `checks` di respons `/api/health?deep=1`), periksa status page penyedia. Rollback kode tidak menolong di kasus ini.
4. Pastikan `curl https://<domain>/api/health?deep=1` mengembalikan `"status":"ok"`.
5. Perbaiki penyebab di branch baru. Pipeline dan Security gate wajib lolos sebelum deploy ulang.

### PB-2. Akun staf diambil alih

**Pemicu:** *Login gagal berulang*, *Percobaan akses tanpa hak*, *Pencabutan ijazah massal*, *Unggahan PDF berbahaya berulang*.

1. Identifikasi akun dari kolom `actor_id` dan IP di dashboard.
2. Kunci akun: Supabase → Authentication → Users → *Ban user*, lalu set `role = null` di tabel `profiles`. Semua request API berikutnya ditolak karena `requireRole()` membaca peran dari database.
3. Cabut semua sesi: Supabase → Users → *Sign out user*.
4. Bila ada pencabutan ijazah yang tidak sah, catat `serialKey` dari `audit_logs.metadata`. Status di blockchain tidak bisa dihapus. Terbitkan ulang ijazah dengan nomor seri baru dan beri tahu pemiliknya.
5. Untuk brute force dari banyak IP, tambahkan aturan blokir di Vercel Firewall (lihat `docs/network-cloud-security.md`).
6. Minta pemilik akun mengganti password dan mendaftarkan ulang MFA sebelum peran dikembalikan.

### PB-3. Lonjakan ijazah palsu atau enumerasi

**Pemicu:** *Lonjakan verifikasi dokumen tidak dikenal*.

1. Cek panel *IP dengan kejadian warning/critical terbanyak*. Satu IP dengan ratusan `verify.not_found` berarti enumerasi nomor seri. Banyak IP sedikit-sedikit berarti ijazah palsu sedang beredar.
2. Enumerasi: blokir IP / ASN di Vercel Firewall, turunkan `RATE_LIMIT_VERIFY_MAX` bila perlu.
3. Ijazah palsu beredar: kumpulkan waktu dan sumber laporan, beri tahu bagian akademik. Sistem sudah bekerja benar (palsu = NOT_FOUND). Tidak ada data yang perlu diperbaiki.

### PB-4. Data on-chain dan database tidak sinkron

**Pemicu:** *Kejadian critical di aplikasi* dengan aksi `diploma.metadata_failed`.

1. Ambil `serialKey` dan `txHash` dari `audit_logs.metadata`.
2. Pastikan transaksi sukses di explorer (Base Sepolia).
3. Unggah ulang PDF yang sama lewat dasbor. Kontrak menolak hash ganda, jadi isi metadata langsung di tabel `diplomas` (service role) memakai `txHash` yang tercatat. File PDF masih ada di bucket bila unggahan storage berhasil.
4. Verifikasi lewat `/verify/<serial>` bahwa statusnya VALID.

### PB-5. Banjir request (DoS)

**Pemicu:** *Rate limit verifikasi sering terpicu*, lonjakan 429 di Kong, Vercel mengirim notifikasi traffic spike.

1. Production: aktifkan *Attack Challenge Mode* di Vercel Firewall. Semua pengunjung harus lolos tantangan browser.
2. Stack Docker: Kong sudah membatasi 60 request/menit/IP ke `/api/verify` dan 30/menit ke `/auth/v1`. Turunkan angka di `docker/kong/kong.yml` lalu `docker compose restart kong`.
3. Setelah serangan reda, matikan Attack Challenge Mode dan catat IP/ASN penyerang di laporan.

### PB-6. Kunci relayer atau secret bocor

**Pemicu:** Gitleaks / pre-commit menemukan secret yang sudah ter-push, transaksi `issue`/`revoke` yang tidak tercatat di `audit_logs`, laporan pihak luar.

**Kunci relayer (`ISSUER_RELAYER_PRIVATE_KEY`):**

1. Buat kunci baru: `npm run keys:generate`.
2. Dengan dompet admin, cabut peran dari alamat lama dan beri ke alamat baru:
   ```bash
   COMPROMISED_ISSUER=0xAlamatLama NEW_ISSUER=0xAlamatBaru \
     npx hardhat run scripts/incident-rotate-issuer.ts --network baseSepolia
   ```
   Skenario cabut-peran ini sudah diuji di `test/DiplomaRegistry.ts`.
3. Ganti `ISSUER_RELAYER_PRIVATE_KEY` di Vercel (Production), lalu redeploy lewat pipeline.
4. Bandingkan event `DiplomaIssued`/`DiplomaRevoked` di explorer dengan `audit_logs`. Transaksi yang tidak punya pasangan di `audit_logs` dibuat oleh penyerang. Cabut ijazah palsu itu dengan relayer baru.

**Supabase service role / JWT secret:**

1. Supabase → Project Settings → API → *Roll* service role key (atau JWT secret).
2. Ganti `SUPABASE_SERVICE_ROLE_KEY` di Vercel, redeploy.
3. Periksa `audit_logs` dan log Supabase untuk akses tidak wajar selama jendela kebocoran.

**Secret yang ter-commit ke git:** anggap sudah bocor walaupun commit dihapus. Rotasi dulu, baru bersihkan riwayat. Jangan `git push --force` ke `main` tanpa kesepakatan tim.

---

## 6. Templat laporan pasca-insiden

```markdown
# Insiden <YYYY-MM-DD> — <judul singkat>

- SEV            :
- IC             :
- Mulai / selesai:
- Dampak         : (layanan apa, berapa lama, data apa)

## Kronologi
| Waktu | Kejadian |
|---|---|

## Akar masalah

## Yang berjalan baik / yang perlu diperbaiki

## Tindak lanjut
| Aksi | PIC | Tenggat |
|---|---|---|
```

## 7. Latihan

Jalankan simulasi minimal sekali per semester. Contoh yang bisa diulang di stack Docker lokal:

| Simulasi | Cara memicu | Alert yang diharapkan |
|---|---|---|
| Enumerasi nomor seri | 15 kali verifikasi nomor seri acak dalam 5 menit | *Lonjakan verifikasi dokumen tidak dikenal* |
| Scraping | 40 request `POST /api/verify` dalam 1 menit | *Rate limit verifikasi sering terpicu* |
| Brute force | 6 kali login dengan password salah | *Login gagal berulang* |
| Kunci relayer bocor | `scripts/incident-rotate-issuer.ts` di Hardhat lokal | Penerbitan dengan kunci lama ditolak kontrak |
