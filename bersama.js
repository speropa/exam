// Fungsi bersama untuk semua halaman (ujian, preview, admin, banksoal).
// Tidak bergantung pada kelas, jadi tidak perlu diubah saat disalin ke kelas lain.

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
