# Sistem Ujian Speropa (satu project, satu angkatan)

## 1. Struktur folder (repo `speropa/exam`)

```
exam/
├─ firebase-config.js      ← satu-satunya file yang diganti untuk kelas lain
├─ bersama.js              ← fungsi bersama (jalur, kunci, normalisasiSoal, sesi admin)
├─ database.rules.json     ← rules (tempel di Firebase Console, tidak perlu diunggah ke GitHub)
├─ aset/                   ← barcode.png, ttd.png, ttdrev1.png
├─ ujian/index.html        ← dari ujian.html
├─ admin/index.html        ← dari admin.html
├─ admin/admin.css
├─ admin/admin.js
├─ banksoal/index.html     ← dari banksoal.html
├─ preview/index.html      ← dari preview.html
└─ kartu/index.html        ← dari kartu.html
```

URL: `speropa.github.io/exam/ujian`, `/admin`, `/banksoal`, `/preview`, `/kartu`.

Setiap halaman mengimpor `../firebase-config.js?v=1` dan `../bersama.js?v=1`.
Saat mengubah salah satu file, naikkan angka `?v=` di halaman yang memanggilnya
(dan di `admin.css?v=` / `admin.js?v=` pada admin/index.html) agar browser memuat versi baru.

## 2. Setup Firebase (sekali per angkatan)

1. **Authentication → Sign-in method:** aktifkan **Email/Password** dan **Anonymous**.
2. **Authentication → Users → Add user:** buat akun admin (email dan password Anda sendiri).
   Salin **User UID**-nya.
3. **Realtime Database → Rules:** tempel isi `database.rules.json`, ganti UID admin
   (`1ateopHrcKR21uCSjZyMd7rX2uB3`) dengan UID akun admin project ini (ada 5 tempat, gunakan ganti-semua), lalu **Publish**.
4. **Realtime Database → Data → Import JSON** (di root):

```json
{
  "pengaturan": {
    "lokasi": { "isLocationEnabled": false, "allowedRadiusKm": 0.075, "currentKey": "" },
    "acak": { "soal": true, "pilgan": true },
    "durasi_minimal": { "isMinDurationEnabled": false, "minDurationSeconds": 1800 },
    "bypass": "GANTI_DENGAN_KODE_ANDA"
  },
  "rahasia": { "github_token": "TOKEN_GITHUB_ANDA" }
}
```

5. **Authentication → Settings → Authorized domains:** tambahkan `speropa.github.io`.
6. **Google Cloud Console → APIs & Services → Credentials → API key:** batasi dengan
   *HTTP referrers* ke `https://speropa.github.io/*`.
7. Login ke `/admin`, lalu isi **Bank Soal → Mata Pelajaran, Tahun Ajaran, Topik Ujian**.
   Selanjutnya buat bank soal di `/banksoal`, impor peserta (CSV) dan buat token di `/admin`.

## 3. Daftar `indexOn`

Hanya satu, sudah ada di rules:

| Node | indexOn |
|---|---|
| `siswa` | `rombel` |

`token` dicari lewat key (`orderByKey`), jadi tidak perlu index.

## 4. Daftar node database

| Node | Isi | Siapa |
|---|---|---|
| `pengaturan/lokasi, acak, durasi_minimal, bypass` | pengaturan ujian | siswa baca, admin tulis |
| `pengaturan/kartu` | data kartu peserta | admin |
| `rahasia/github_token` | token GitHub untuk gambar | admin |
| `master/mapel, tahun_ajaran, topik_ujian` | daftar pilihan (`{nama, aktif}`) | admin |
| `bank_soal/{TA}/{topik}/{mapel}` | ringkasan bank soal | admin |
| `soal/{TA}/{topik}/{mapel}` | isi soal (tanpa kunci) | siswa baca |
| `kunci/{TA}/{topik}/{mapel}` | kunci jawaban (`kunjab`) | admin |
| `token/{KODE_Mapel}` | token ujian | siswa (cari lewat kode) |
| `rombel/{9A..}` | daftar kelas | siswa baca |
| `siswa/{NIS}` | data peserta | siswa (query per rombel) |
| `status_akses/{token}/{NIS}` | status login/progres | pemilik NIS + admin |
| `jawaban/{token}/{NIS}` | jawaban siswa | pemilik NIS + admin |
| `selesai/{token}/{NIS}` | penanda sudah mengirim | siswa tulis sekali |
| `nilai/{token}/{NIS}` | nilai | admin |

## 5. Mengganti ke kelas lain (7 / 8)

1. Buat project Firebase baru untuk kelas itu, lalu ulangi bagian 2 (termasuk UID admin di rules).
2. Salin seluruh repo. Ganti **hanya** `firebase-config.js`:
   - `firebaseConfig` → konfigurasi project baru,
   - `KELAS = "7"` (memengaruhi judul, tema warna, daftar kelas 7A–7F, dan awalan penyimpanan browser),
   - `FOLDER_GAMBAR = "exam7"` agar gambar tidak bercampur.
3. Ganti `aset/barcode.png` dengan barcode tautan ujian kelas itu.
4. Naikkan `?v=` agar browser tidak memakai berkas lama.

## 6. Catatan keamanan

- Tidak ada password atau kredensial di kode. Admin mengetik email dan password sendiri saat login.
- **Kode lama berisi email dan password admin yang tertulis di berkas publik** (preview.html dan banksoal.html lama).
  Ganti password akun itu di project lama dan jangan memakai password yang sama untuk project baru.
- Risiko yang tidak bisa dihilangkan dengan login anonim: siapa pun yang punya API key bisa membuat
  akun anonim. Rules membatasi apa yang boleh dibaca dan ditulis, tetapi soal bisa terbaca oleh yang tahu
  jalurnya, dan siswa yang belum login bisa dipilih oleh siapa pun yang tahu namanya.
  Kode bypass dan aplikasi ujian (SEB) adalah lapisan tambahan.
- Kunci jawaban ada di `kunci/` dan tidak bisa dibaca siswa.

## 7. Anggaran Google Cloud (paket Blaze) dan pemantauan pemakaian

**Peringatan anggaran** (anggaran hanya memberi peringatan, tidak menghentikan layanan):

1. Google Cloud Console → **Billing → Budgets & alerts → Create budget**.
2. Pilih project Firebase, isi jumlah kecil (misalnya setara 1–5 USD per bulan).
3. Atur ambang peringatan 50 %, 90 %, 100 % dan nyalakan email ke pemilik billing.

**Memantau pemakaian RTDB:** Firebase Console → Realtime Database → tab **Usage**
(Connections, Storage, Downloads, Load). Lihat sebelum dan sesudah setiap hari ujian.
Cek angka kuota gratis terbaru di halaman harga Firebase, karena bisa berubah.

## 8. Checklist uji beban 200 siswa serentak

**Persiapan (H-3)**

- [ ] Paket Blaze aktif dan peringatan anggaran terpasang (paket gratis membatasi koneksi serentak).
- [ ] Ukur ukuran isi soal: di Console, buka `soal/{TA}/{topik}/{mapel}`, ekspor JSON, catat ukuran (KB).
      Perkiraan unduhan satu mapel = ukuran soal × 200 siswa. Contoh: 300 KB × 200 = 60 MB per mapel per sesi.
- [ ] Hitung perkiraan harian: ukuran soal × 200 × jumlah mapel per hari, tambah ±10 % untuk login, status, dan Refresh Soal.
- [ ] Bandingkan dengan batas unduhan yang Anda pakai (±360 MB per project).
- [ ] Impor 200 peserta uji (CSV), buat satu token uji dengan bank soal ukuran nyata.

**Uji bertahap**

- [ ] 10 perangkat: login bersamaan, kerjakan 5 menit, kirim. Catat kenaikan angka Downloads di tab Usage.
- [ ] Kalikan hasilnya untuk memperkirakan 200 siswa. Bandingkan dengan perhitungan di atas.
- [ ] 50 perangkat: login dalam 1 menit. Cek tidak ada pesan "Akses ditolak" atau gagal memulai ujian.

**Uji penuh 200 serentak**

- [ ] Buka token tepat pada jam yang sama, 200 siswa login dalam ±2 menit. Tab Usage: Connections mendekati 200.
- [ ] Panel admin (Status Peserta) tetap terbuka dan lancar; jumlah tab admin dibatasi (satu cukup).
- [ ] Semua siswa menjawab 5 menit. Pastikan progres di Status Peserta bergerak, tidak ada yang "Offline" palsu.
- [ ] Matikan Wi-Fi satu perangkat 30 detik, nyalakan lagi: jawaban tersimpan dan ujian lanjut.
- [ ] Reset satu siswa dari admin, siswa login lagi: sisa waktu benar (tidak bertambah).
- [ ] Admin Update Soal (ubah satu soal): tombol Update muncul di perangkat siswa, jawaban tidak hilang.
- [ ] Kirim jawaban semua siswa dalam 1–2 menit: semua tercatat di `selesai/`, tidak ada pesan gagal palsu.
- [ ] Nilai Ujian → Ambil Data Nilai Terbaru: 200 nilai terhitung. Ubah satu kunci, Hitung Ulang Nilai.
- [ ] Backup diunduh dan restore diuji di project cadangan (bukan project ujian).

**Lulus jika:** tidak ada error di Console browser perangkat siswa, unduhan total sesuai perkiraan
(selisih kurang dari ±20 %), dan semua siswa dapat mengirim jawaban.

## 9. Checklist uji per halaman (ringkas)

- **ujian:** tanpa `?bypass=` muncul "Akses hanya melalui aplikasi ujian"; login rombel → nama → token; pulih setelah reload;
  Update/Refresh Soal; kirim jawaban dengan sinyal lemah.
- **banksoal:** impor ZIP + gambar; kunci PGK dirapikan; hapus soal bergambar tidak menghapus gambar soal lain; simpan atomik.
- **admin:** semua menu pada checklist Tahap 4.
- **kartu:** PDF 10 kartu per halaman, barcode dan tanda tangan muncul.
- **preview:** buka lewat `?jalur=TA/topik/mapel`, tombol Lihat Kunci, tombol Update Soal.
