// Konfigurasi semua angkatan (7, 8, 9) dalam satu file.
// Kelas aktif dideteksi otomatis dari URL halaman yang dibuka:
//   .../ujian7/  .../admin8/  .../banksoal9/  .../kartu7/  .../preview8/
// Tidak ada kelas bawaan: jika URL tidak dikenali, kelas dianggap TIDAK TERDETEKSI
// (supaya siswa/admin tidak pernah salah menulis ke database angkatan lain).
// Cadangan untuk uji lokal: tambahkan ?kelas=7 di URL (hanya dipakai jika path tidak memuat kelas).

export const DAFTAR_KELAS = ["7", "8", "9"];

export const KONFIGURASI_KELAS = {
  "7": {
    firebaseConfig: {
      apiKey: "AIzaSyB_2ZZiSgDWeQd5Wx3fdQTfRZAsLT-RcEM",
      authDomain: "speropakelas7.firebaseapp.com",
      databaseURL: "https://speropakelas7-default-rtdb.asia-southeast1.firebasedatabase.app",
      projectId: "speropakelas7",
      storageBucket: "speropakelas7.firebasestorage.app",
      messagingSenderId: "279025211719",
      appId: "1:279025211719:web:734597e114af1f17419462"
    },
    KELAS: "7",
    FOLDER_GAMBAR: "exam7",
    ADMIN_UID: "h82og8LKQVcWPEoe2xXyAf4nA6M2"
  },
  "8": {
    firebaseConfig: {
      apiKey: "AIzaSyC6uIydZrH-suZTcI5STy1Jq3_QOEYQPi0",
      authDomain: "speropakelas8.firebaseapp.com",
      databaseURL: "https://speropakelas8-default-rtdb.asia-southeast1.firebasedatabase.app",
      projectId: "speropakelas8",
      storageBucket: "speropakelas8.firebasestorage.app",
      messagingSenderId: "1079676764190",
      appId: "1:1079676764190:web:2c9f66cf0a4d36713eee0f"
    },
    KELAS: "8",
    FOLDER_GAMBAR: "exam8",
    ADMIN_UID: "2wXTw44wCRehkU1QDgpzIyQn4gr2"
  },
  "9": {
    firebaseConfig: {
      apiKey: "AIzaSyD27M23Ro_-AFW-hSWLBuizL7m5sTDi-W4",
      authDomain: "speropakelas9.firebaseapp.com",
      databaseURL: "https://speropakelas9-default-rtdb.asia-southeast1.firebasedatabase.app",
      projectId: "speropakelas9",
      storageBucket: "speropakelas9.firebasestorage.app",
      messagingSenderId: "1071570636428",
      appId: "1:1071570636428:web:2bfabcdd21069d578af5a9"
    },
    KELAS: "9",
    FOLDER_GAMBAR: "exam9",
    ADMIN_UID: "1ateopHrcKR21uCSjZyMd7rX2uB3"
  }
};

// Repo GitHub untuk gambar soal (sama untuk semua angkatan; dipisah lewat FOLDER_GAMBAR).
// Token GitHub TIDAK ditulis di sini (disimpan di database, hanya bisa dibaca admin).
export const GITHUB_USER = "speropa";
export const GITHUB_REPO_GAMBAR = "gambarbanksoal";

// ===== Deteksi kelas dari URL =====
// Segmen path yang dikenali: ujian7, admin8, banksoal9, kartu7, preview8, kelas9, exam7, atau hanya "7".
const POLA_SEGMEN = /^(?:ujian|admin|banksoal|kartu|preview|kelas|exam)?-?([789])$/;

// Mengembalikan "7" | "8" | "9", atau null jika tidak dapat ditentukan.
export function deteksiKelas(pathname, search) {
  try {
    if (pathname === undefined && typeof window !== "undefined") {
      pathname = window.location.pathname;
      search = window.location.search;
    }
    const segmen = String(pathname || "")
      .split("/")
      .filter(Boolean)
      .map(s => {
        let t = s;
        try { t = decodeURIComponent(s); } catch (e) { /* biarkan apa adanya */ }
        return t.toLowerCase().replace(/\.html?$/, "");
      });
    // Dari segmen paling belakang ke depan: yang paling dekat dengan halaman yang menang.
    for (let i = segmen.length - 1; i >= 0; i--) {
      const m = segmen[i].match(POLA_SEGMEN);
      if (m && KONFIGURASI_KELAS[m[1]]) return m[1];
    }
    // Cadangan (uji lokal): ?kelas=7
    const q = new URLSearchParams(search || "").get("kelas");
    if (q && KONFIGURASI_KELAS[String(q).trim()]) return String(q).trim();
  } catch (e) { /* jatuh ke null */ }
  return null;
}

export function ambilKonfigurasiKelas(kelas) {
  return KONFIGURASI_KELAS[String(kelas)] || null;
}

// ===== Kelas aktif (dihitung sekali saat modul dimuat) =====
export const kelasAktif = deteksiKelas();
export const kelasTerdeteksi = kelasAktif !== null;
const aktif = kelasTerdeteksi ? KONFIGURASI_KELAS[kelasAktif] : null;

// Nama-nama ini sama dengan versi lama, jadi halaman yang sudah ada tetap bisa mengimpornya.
// Bernilai null jika kelas tidak terdeteksi; panggil pastikanKelas() lebih dulu.
export const firebaseConfig = aktif ? aktif.firebaseConfig : null;
export const KELAS = aktif ? aktif.KELAS : null;
export const FOLDER_GAMBAR = aktif ? aktif.FOLDER_GAMBAR : null;
export const ADMIN_UID = aktif ? aktif.ADMIN_UID : null;

// Memastikan kelas terdeteksi. Jika tidak, menampilkan pesan di halaman dan melempar error
// sehingga aplikasi berhenti sebelum menyentuh database mana pun.
// Pakai di awal skrip tiap halaman:  const cfg = pastikanKelas();
export function pastikanKelas() {
  if (aktif) return aktif;
  const pesan = "Kelas tidak dikenali dari alamat halaman. Buka melalui tautan resmi (misalnya ujian7, ujian8, atau ujian9).";
  try {
    if (typeof document !== "undefined") {
      const tampil = () => {
        const el = document.createElement("div");
        el.textContent = pesan;
        el.setAttribute("style",
          "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;" +
          "padding:24px;background:#fff;color:#b00020;font:600 18px system-ui,sans-serif;text-align:center");
        document.body.appendChild(el);
      };
      if (document.body) tampil();
      else document.addEventListener("DOMContentLoaded", tampil);
    }
  } catch (e) { /* abaikan */ }
  throw new Error(pesan);
}

// Apakah pengguna Firebase yang sedang login adalah admin kelas ini?
// (Pengecekan sisi klien hanya untuk tampilan; keamanan sebenarnya ada di database.rules.json.)
export function adalahAdmin(user) {
  return !!(aktif && user && user.uid === aktif.ADMIN_UID);
}
