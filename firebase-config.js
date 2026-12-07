// firebase-config.js
// Satu-satunya file yang perlu disesuaikan saat menyalin sistem ke kelas lain (mis. Kelas 7 atau Kelas 8)

export const JENJANG_KELAS = "9";
export const STORAGE_PREFIX = "exam9_";
export const ADMIN_EMAIL = "speropa9@gmail.com";

export const GITHUB_IMAGE_REPO = {
  owner: "speropa",
  repo: "gambarbanksoal",
  branch: "main"
};

export const SEKOLAH_COORDINATES = {
  lat: -7.868779,
  lng: 110.284737
};

export const firebaseConfig = {
  apiKey: "AIzaSyD27M23Ro_-AFW-hSWLBuizL7m5sTDi-W4",
  authDomain: "speropakelas9.firebaseapp.com",
  databaseURL: "https://speropakelas9-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "speropakelas9",
  storageBucket: "speropakelas9.firebasestorage.app",
  messagingSenderId: "1071570636428",
  appId: "1:1071570636428:web:2bfabcdd21069d578af5a9"
};

/**
 * Membersihkan teks agar aman dipakai sebagai key/path Firebase (tanpa spasi & karakter terlarang . $ # [ ] /)
 */
export function sanitizeFirebaseKey(text) {
  return String(text || "")
    .trim()
    .replace(/[\.\#\$\[\]\/\\]/g, "-")
    .replace(/\s+/g, "");
}

/**
 * Membentuk key token standar: KODE_MapelTanpaSpasi (contoh: PAI234_PendidikanAgamaKristen)
 */
export function buildTokenKey(kode, mapel) {
  const cleanKode = String(kode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const cleanMapel = sanitizeFirebaseKey(mapel);
  return `${cleanKode}_${cleanMapel}`;
}

/**
 * Membentuk path standar bersama untuk ringkasan bank soal, isi soal siswa, dan kunci jawaban admin
 */
export function buildSoalPaths(tahunAjaran, topik, mapel) {
  const safeTA = String(tahunAjaran || "").trim().replace(/[\.\#\$\[\]\/\\]/g, "-");
  const safeTopik = sanitizeFirebaseKey(topik);
  const safeMapel = sanitizeFirebaseKey(mapel);
  const suffix = `${safeTA}/${safeTopik}/${safeMapel}`;
  return {
    safeTA,
    safeTopik,
    safeMapel,
    bankSoalPath: `bank_soal/${suffix}`,
    soalPath: `soal/${suffix}`,
    kunciPath: `kunci/${suffix}`
  };
}

/**
 * Parser kunjab bersama: memisahkan string kunci jawaban (pemisah koma; PGK/BS dibungkus [ ])
 * Contoh: "A,B,[A,C],[B,S,B]" -> ["A", "B", "A,C", "B,S,B"]
 */
export function parseKunjab(kunjabString) {
  if (!kunjabString || typeof kunjabString !== "string") return [];
  const matches = kunjabString.match(/\[[^\]]*\]|[^,]+/g) || [];
  return matches.map(item => {
    const cleaned = item.replace(/^\[|\]$/g, "").trim().toUpperCase();
    if (cleaned.includes(",")) {
      const parts = cleaned.split(",").map(p => p.trim()).filter(Boolean);
      const isBS = parts.every(p => p === "B" || p === "S");
      return isBS ? parts.join(",") : Array.from(new Set(parts)).sort().join(",");
    }
    return cleaned;
  });
}

/**
 * Fungsi pembaca soal bersama: menerima array maupun objek berkunci "001","002",...,
 * membuang null/kosong, mengurutkan kunci secara numerik, dan mengembalikan array mulai index 0.
 * Mendukung fallback kunci dari kunjab bila disediakan (untuk admin/preview/banksoal).
 */
export function normalisasiSoal(rawSoal, kunjabString = "") {
  if (!rawSoal) return [];
  const parsedKeys = parseKunjab(kunjabString);
  let entries = [];

  if (Array.isArray(rawSoal)) {
    rawSoal.forEach((item, idx) => {
      if (item && typeof item === "object") {
        entries.push({ sortOrder: idx, key: String(idx).padStart(3, "0"), item });
      }
    });
  } else if (typeof rawSoal === "object") {
    Object.keys(rawSoal)
      .sort((a, b) => {
        const na = parseInt(a, 10);
        const nb = parseInt(b, 10);
        if (!isNaN(na) && !isNaN(nb)) return na - nb;
        return a.localeCompare(b);
      })
      .forEach((k, idx) => {
        const item = rawSoal[k];
        if (item && typeof item === "object") {
          entries.push({ sortOrder: idx, key: k, item });
        }
      });
  }

  return entries.map((entry, zeroIdx) => {
    const s = entry.item;
    let kunci = (s.kunciJawaban || "").trim().toUpperCase();
    if (!kunci && parsedKeys[zeroIdx]) {
      kunci = parsedKeys[zeroIdx];
    }

    let tipe = (s.tipe || "").trim().toUpperCase();
    if (!["PG", "PGK", "BS"].includes(tipe)) {
      if (kunci.includes(",")) {
        const parts = kunci.split(",").map(p => p.trim());
        const isBS = parts.every(p => p === "B" || p === "S");
        tipe = isBS ? "BS" : "PGK";
      } else {
        tipe = "PG";
      }
    }

    return {
      key: entry.key,
      tipe,
      pertanyaan: s.pertanyaan || "",
      pilihanA: s.pilihanA || "",
      pilihanB: s.pilihanB || "",
      pilihanC: s.pilihanC || "",
      pilihanD: s.pilihanD || "",
      pilihanE: s.pilihanE || "",
      kunciJawaban: kunci
    };
  });
}
