# Skenario Uji Blockchain — Vault Ijazah Digital

Tujuan: membuktikan bahwa blockchain benar-benar mendeteksi perubahan data ijazah, dan bahwa
perubahan di database tidak bisa mengubah hasil verifikasi.

> Semua data di sini **fiktif**. Script hanya berjalan di Hardhat lokal (31337) dan Base Sepolia (84532).

---

## 1. Data Uji

### Ijazah asli (diterbitkan `npm run seed:demo`)

| Nomor seri | Nama | Program studi | Status on-chain |
|---|---|---|---|
| DEMO-2026-0001 | Andi Pratama Wijaya | S1 Teknik Informatika | VALID |
| DEMO-2026-0002 | Nadia Kusuma Wardani | S1 Sistem Informasi | VALID |
| DEMO-2026-0003 | Fajar Hidayat Saputra | S1 Teknik Elektro | VALID |
| DEMO-2026-0004 | Putri Ayu Maharani | S1 Manajemen | VALID |
| DEMO-2026-0005 | Rizky Ramadhan Akbar | S1 Akuntansi | DICABUT |

File PDF-nya ada di `demo-pdfs/`. Akun login: `admin@kampus-demo.ac.id` dan `issuer@kampus-demo.ac.id`
(kata sandi acak, ditampilkan sekali saat seed).

### File uji (`demo-pdfs/uji/`)

Semua turunan dari ijazah DEMO-2026-0001, kecuali disebutkan lain.

| ID | File | Perubahan | Hasil yang benar |
|---|---|---|---|
| U01 | `U01-salinan-asli.pdf` | Tidak ada (salinan byte-identik) | VALID |
| U02 | `U02-nama-diubah.pdf` | Nama ditambah gelar | TIDAK DITEMUKAN |
| U03 | `U03-nim-diubah.pdf` | NIM 2201001 → 2201009 | TIDAK DITEMUKAN |
| U04 | `U04-tanggal-diubah.pdf` | Tahun lulus 2026 → 2025 | TIDAK DITEMUKAN |
| U05 | `U05-prodi-diubah.pdf` | Teknik Informatika → Kedokteran | TIDAK DITEMUKAN |
| U06 | `U06-nomor-seri-ditukar.pdf` | Nomor seri diganti ke seri lain yang sah (0002) | TIDAK DITEMUKAN |
| U07 | `U07-perubahan-tak-terlihat.pdf` | Tampilan identik, 1 baris tersembunyi ditambah | TIDAK DITEMUKAN |
| U08 | `U08-ijazah-dicabut.pdf` | Ijazah DEMO-2026-0005 asli | DICABUT |
| U09 | `U09-tidak-pernah-terbit.pdf` | Ijazah karangan (DEMO-2026-0099) | TIDAK DITEMUKAN |

U07 adalah skenario terpenting: mata manusia tidak bisa membedakannya dari aslinya, tetapi hash-nya berbeda.

---

## 2. Cara Menjalankan

```bash
npm run seed:demo                                   # 1x: akun + 5 ijazah on-chain
npm run verify:demo                                 # Uji A & B, langsung ke kontrak
npm run verify:demo -- --url https://<domain>       # Uji A & B, lewat aplikasi online
npm run verify:demo -- --audit-db                   # + Uji C (database vs blockchain)
```

Script memberi status **LULUS/GAGAL** per skenario dan keluar dengan kode 1 bila ada yang gagal.

---

## 3. Skema Pengujian

### Uji A — Perubahan isi dokumen (otomatis)

**Pertanyaan:** apakah perubahan sekecil apa pun pada file PDF terdeteksi?

**Cara kerja:** hash SHA-256 tiap file uji dicari di kontrak lewat `getByHash()`.
Untuk hasil VALID/DICABUT, script juga memastikan hash menunjuk ke nomor seri yang benar.

**Lulus bila:** U01 = VALID, U08 = DICABUT, U02–U07 dan U09 = TIDAK DITEMUKAN.

**Uji manual di aplikasi:** buka `/verify`, unggah file dari `demo-pdfs/uji/` satu per satu.

### Uji B — Verifikasi nomor seri / QR (otomatis)

| ID | Nomor seri | Hasil yang benar |
|---|---|---|
| S01 | DEMO-2026-0001 | VALID |
| S02 | DEMO-2026-0005 | DICABUT |
| S03 | DEMO-2026-0099 | TIDAK DITEMUKAN |
| S04 | demo-2026-0001 (huruf kecil) | TIDAK DITEMUKAN |

**Uji manual:** buka `/verify/DEMO-2026-0001`, dst.

S04 mendokumentasikan perilaku saat ini: nomor seri **peka huruf besar/kecil**, karena kunci on-chain
adalah `keccak256(nomor seri)` apa adanya.

### Uji C — Perubahan data di database (semi-otomatis)

**Pertanyaan:** bila seseorang dengan akses database (orang dalam, atau database diretas) mengubah
data, apakah hasil verifikasi ikut berubah?

**Langkah:**

1. Buka Supabase → SQL Editor (berjalan sebagai `postgres`, melewati RLS — mensimulasikan akses penuh ke database).
2. Jalankan perubahan:

   ```sql
   -- C1: ubah nama mahasiswa
   update public.diplomas set student_name = 'Nama Palsu' where serial_number = 'DEMO-2026-0002';
   -- C2: ganti hash dokumen
   update public.diplomas set doc_hash = '0x' || repeat('a', 64) where serial_number = 'DEMO-2026-0003';
   -- C3: "hidupkan" lagi ijazah yang sudah dicabut
   update public.diplomas set status = 'issued' where serial_number = 'DEMO-2026-0005';
   ```

3. Jalankan `npm run verify:demo -- --audit-db` dan buka `/verify/DEMO-2026-0005` di aplikasi.

**Hasil yang benar:**

| Perubahan | Uji A & B | Audit database vs blockchain |
|---|---|---|
| C1 nama | Tetap lulus | KONSISTEN (nama tidak disimpan on-chain) |
| C2 doc_hash | Tetap lulus | TIDAK KONSISTEN: doc_hash berbeda dari blockchain |
| C3 status | Tetap lulus; `/verify/DEMO-2026-0005` tetap **DICABUT** | TIDAK KONSISTEN: status berbeda |

**Kesimpulan yang dibuktikan:** verifikasi membaca blockchain, bukan database. Mengubah database
tidak bisa membuat ijazah palsu menjadi valid atau menghidupkan ijazah yang dicabut, dan audit
mendeteksi ketidaksesuaiannya.

**Batasan yang jujur (C1):** nama, NIM, prodi, dan tanggal hanya ada di database, sehingga perubahannya
di sana tidak terdeteksi oleh audit. Keaslian data tersebut dibuktikan lewat file PDF asli (Uji A),
yang tetap tersimpan utuh di bucket privat.

4. Kembalikan data:

   ```sql
   update public.diplomas set student_name = 'Nadia Kusuma Wardani' where serial_number = 'DEMO-2026-0002';
   update public.diplomas set status = 'revoked' where serial_number = 'DEMO-2026-0005';
   -- doc_hash asli DEMO-2026-0003: lihat output `npm run seed:demo -- --pdf-only`
   update public.diplomas set doc_hash = '<hash DEMO-2026-0003>' where serial_number = 'DEMO-2026-0003';
   ```

   Jalankan lagi `--audit-db`; semua baris harus KONSISTEN.

### Uji D — Perlindungan penulisan ke blockchain (otomatis, unit test)

**Pertanyaan:** bisakah blockchain ditulisi oleh pihak yang tidak berhak, atau catatannya ditimpa?

```bash
npm run contracts:test
```

| Upaya | Hasil yang benar | Test |
|---|---|---|
| Akun bukan issuer menerbitkan ijazah | Ditolak | `menolak akun yang bukan issuer` |
| Menerbitkan ulang nomor seri yang sama (menimpa) | Ditolak (`AlreadyIssued`) | `menolak nomor seri ganda` |
| Mendaftarkan PDF yang sama ke nomor seri lain | Ditolak (`HashAlreadyRegistered`) | `menolak file PDF yang sama didaftarkan dua kali` |
| Mencabut dua kali | Ditolak | `menolak mencabut dua kali` |
| Kunci relayer bocor | Admin mencabut `ISSUER_ROLE`, kunci lama tidak bisa dipakai | `admin dapat mencabut peran issuer…` |

**Uji manual di aplikasi:** login sebagai issuer, terbitkan ulang `DEMO-2026-0001.pdf` dengan nomor seri
baru → harus ditolak ("Nomor seri atau dokumen ini sudah pernah diterbitkan").

### Uji E — Bukti publik di block explorer (manual, khusus Base Sepolia)

Buka `https://sepolia.basescan.org/address/<DIPLOMA_REGISTRY_ADDRESS>` → tab **Events**.
Harus terlihat 5 event `DiplomaIssued` dan 1 event `DiplomaRevoked`, lengkap dengan waktu dan alamat
pengirim (relayer). Catatan ini publik dan tidak bisa dihapus oleh siapa pun, termasuk kampus.

---

## 4. Membaca Hasil

| Gejala | Artinya |
|---|---|
| Semua LULUS | Blockchain berfungsi sesuai harapan |
| U02–U07 menjadi VALID | **Masalah serius:** hash tidak dihitung dari isi file |
| U01 / S01 TIDAK DITEMUKAN | Seed belum dijalankan, atau `DIPLOMA_REGISTRY_ADDRESS`/`CHAIN_ID` menunjuk kontrak lain |
| ERROR di mode `--url` | Aplikasi online bermasalah (env, rate limit, atau RPC); cek log Vercel |

---

## 5. Hasil Uji Lokal (Hardhat, 1 Desember 2026)

| Pengujian | Hasil |
|---|---|
| Uji A + B terhadap kontrak berisi data demo | **13/13 LULUS**, exit code 0 |
| Uji negatif: skrip dijalankan terhadap kontrak baru yang kosong | U01, U08, S01, S02 **GAGAL**, exit code 1 — membuktikan skrip benar-benar memeriksa, bukan selalu lulus |
| Uji D (`npm run contracts:test`) | **13/13 lulus** (sebelumnya 9 gagal karena `chai-as-promised` tidak terdaftar setelah Mocha ter-upgrade ke v11; diperbaiki di `test/DiplomaRegistry.ts`) |
| Uji C (`--audit-db`) | Belum dijalankan: Supabase belum dikonfigurasi di lingkungan lokal |
| Uji A + B lewat aplikasi online (`--url`) | Belum dijalankan: menunggu env Vercel lengkap |
