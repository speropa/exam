// Fungsi bersama untuk semua halaman (ujian, preview, admin, banksoal, kartu) dan semua kelas (7, 8, 9).
// Kelas aktif diambil dari firebase-config.js (terdeteksi dari URL). Semua fungsi yang butuh kelas
// menerima argumen kelas opsional; jika dikosongkan dipakai kelas aktif.

import { kelasAktif } from './firebase-config.js';

// Menerima data soal dari Firebase (array atau objek berkunci "001","002",...),
// membuang elemen kosong (null), mengurutkan berdasarkan nomor kunci,
// lalu mengembalikan array biasa yang dimulai dari index 0.
export function normalisasiSoal(data) {
    if (!data || typeof data !== 'object') return [];
    const pasangan = Array.isArray(data)
        ? data.map((nilai, i) => [String(i), nilai])
        : Object.entries(data);
    const angka = (k) => (/^\d+$/.test(k) ? parseInt(k, 10) : NaN);
    return pasangan
        .filter(([, nilai]) => nilai !== null && typeof nilai === 'object')
        .sort((a, b) => {
            const x = angka(a[0]);
            const y = angka(b[0]);
            if (!isNaN(x) && !isNaN(y)) return x - y;
            return a[0].localeCompare(b[0]);
        })
        .map(([, nilai]) => nilai);
}

// ===== Penyimpanan browser (localStorage / sessionStorage) =====
// Semua kunci berawalan exam{KELAS}_ sehingga data kelas 7, 8, 9 tidak pernah bertabrakan,
// walaupun dibuka di browser yang sama.
function pastikanKelasDipakai(kelas) {
    const k = String(kelas ?? kelasAktif ?? '');
    if (!/^[789]$/.test(k)) throw new Error('Kelas tidak diketahui: tidak dapat membuat kunci penyimpanan.');
    return k;
}

export function awalanPenyimpanan(kelas) {
    return `exam${pastikanKelasDipakai(kelas)}_`;
}

// Contoh: kunciPenyimpanan('adminLoginTime') -> "exam9_adminLoginTime"
export function kunciPenyimpanan(nama, kelas) {
    return awalanPenyimpanan(kelas) + String(nama);
}

// ===== Sesi admin =====
// Panel admin menyimpan waktu login di localStorage (kunci berawalan exam{KELAS}_).
// Halaman lain (banksoal, preview, kartu) memakai sesi Firebase yang sama dan
// hanya mengecek bahwa sesi belum lebih dari 24 jam.
export const SESI_ADMIN_MS = 24 * 60 * 60 * 1000;

export function kunciWaktuLoginAdmin(kelas) {
    return kunciPenyimpanan('adminLoginTime', kelas);
}

export function catatLoginAdmin(kelas) {
    try { localStorage.setItem(kunciWaktuLoginAdmin(kelas), String(Date.now())); } catch (e) { /* abaikan */ }
}

export function hapusLoginAdmin(kelas) {
    try { localStorage.removeItem(kunciWaktuLoginAdmin(kelas)); } catch (e) { /* abaikan */ }
}

export function sesiAdminValid(kelas) {
    try {
        const waktu = parseInt(localStorage.getItem(kunciWaktuLoginAdmin(kelas)), 10);
        const selisih = Date.now() - waktu;
        // selisih < 0 berarti jam perangkat diubah mundur; dianggap tidak valid.
        return !!waktu && selisih >= 0 && selisih < SESI_ADMIN_MS;
    } catch (e) {
        return false;
    }
}

// ===== Nama dan jalur (path) database =====
// Nama mapel/topik di key ditulis tanpa spasi dan tanpa karakter terlarang Firebase (. $ # [ ] /).
// Nama aslinya disimpan di dalam isi data.
export function bersihkanNama(teks) {
    return String(teks ?? '').replace(/[\s.$#\[\]\/\\\u0000-\u001f\u007f]+/g, '');
}

// Tahun ajaran "2026/2027" menjadi "2026-2027".
export function bersihkanTA(teks) {
    return String(teks ?? '').trim().replace(/\//g, '-').replace(/[\s.$#\[\]\\\u0000-\u001f\u007f]+/g, '');
}

// Jalur soal: "TahunAjaran/Topik/Mapel". Dipakai sama persis di banksoal, token, ujian, preview, dan admin.
export function buatJalur(tahunAjaran, topik, mapel) {
    const ta = bersihkanTA(tahunAjaran);
    const tp = bersihkanNama(topik);
    const mp = bersihkanNama(mapel);
    if (!ta || !tp || !mp) throw new Error('Tahun ajaran, topik ujian, dan mata pelajaran wajib diisi.');
    return `${ta}/${tp}/${mp}`;
}

// ===== Kunci jawaban =====
// Format kunjab: satu string, dipisah koma. PGK dan BS dibungkus [ ], contoh: "A,[A,C],[B,S,B],D"
export function parseKunjab(teks) {
    if (typeof teks !== 'string' || teks === '') return [];
    const potongan = teks.match(/\[[^\]]*\]|[^,]+/g) || [];
    return potongan.map(p => p.replace(/[\[\]\s]/g, '').toUpperCase());
}

export function bungkusKunjab(daftarKunci) {
    return daftarKunci.map(k => {
        const kunci = String(k ?? '');
        if (kunci.includes(',')) return `[${kunci}]`;
        return kunci || ' ';
    }).join(',');
}

// Merapikan teks kunci menurut tipe soal.
// PGK: huruf diurutkan A-Z dan duplikat dibuang (jawaban siswa selalu tersimpan urut abjad).
// PG dan BS: hanya dibersihkan dari spasi/tanda baca yang tidak perlu.
export function normalisasiKunci(tipe, teks) {
    const bersih = String(teks ?? '')
        .replace(/<[^>]*>?/gm, '')
        .replace(/[\[\]\s]/g, '')
        .toUpperCase();
    if (tipe === 'PGK') {
        const huruf = [...new Set(bersih.split(',').filter(Boolean))].sort();
        return huruf.join(',');
    }
    return bersih;
}

// Nomor soal di database: "001", "002", ... (nol di depan agar Firebase tidak mengubahnya menjadi array).
export function kunciNomorSoal(indeks, total) {
    const lebar = Math.max(3, String(total).length);
    return String(indeks + 1).padStart(lebar, '0');
}
