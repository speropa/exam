// Konfigurasi khusus angkatan ini.
// Untuk menyalin sistem ke kelas lain, ganti isi file ini saja.

export const firebaseConfig = {
  apiKey: "AIzaSyD27M23Ro_-AFW-hSWLBuizL7m5sTDi-W4",
  authDomain: "speropakelas9.firebaseapp.com",
  databaseURL: "https://speropakelas9-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "speropakelas9",
  storageBucket: "speropakelas9.firebasestorage.app",
  messagingSenderId: "1071570636428",
  appId: "1:1071570636428:web:2bfabcdd21069d578af5a9"
};

// Nama angkatan (dipakai untuk judul, tema warna, dan awalan penyimpanan browser).
export const KELAS = "9";

// Repo GitHub untuk gambar soal. Token GitHub TIDAK ditulis di sini
// (disimpan di database, hanya bisa dibaca admin).
export const GITHUB_USER = "speropa";
export const GITHUB_REPO_GAMBAR = "gambarbanksoal";

// Folder di dalam repo gambar, supaya gambar sistem ini tidak bercampur
// dengan gambar sistem lama. Kosongkan ("") jika tidak diperlukan.
export const FOLDER_GAMBAR = "exam9";
