import { initializeApp } from "https://www.gstatic.com/firebasejs/11.9.1/firebase-app.js";
    import { getDatabase, ref, onValue, update, remove, get, set } from "https://www.gstatic.com/firebasejs/11.9.1/firebase-database.js";
    import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut, EmailAuthProvider, reauthenticateWithCredential, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/11.9.1/firebase-auth.js";
    import { firebaseConfig, KELAS, GITHUB_USER, GITHUB_REPO_GAMBAR, FOLDER_GAMBAR } from "../firebase-config.js?v=1";
    import { normalisasiSoal, parseKunjab, bersihkanNama, bersihkanTA, buatJalur, kunciWaktuLoginAdmin, SESI_ADMIN_MS } from "../bersama.js?v=1";

    const app = initializeApp(firebaseConfig);
    const auth = getAuth(app);
    const db = getDatabase(app);

    // Semua data browser diberi awalan unik agar tidak bentrok dengan repo lain di origin yang sama.
    const NS = `exam${KELAS}_`;
    const KUNCI_LOGIN = kunciWaktuLoginAdmin(KELAS);

    const defaultLocationCoordinate = '-7.8589546, 110.2655596';
    const FIFTEEN_MINUTES_IN_MS = 15 * 60 * 1000;
    const VALID_ROMBELS = ['A', 'B', 'C', 'D', 'E', 'F'].map(h => `${KELAS}${h}`);
    const DASHBOARD_DISPLAY_GRACE_MS = 30 * 60 * 1000;
    const PROGRESS_STUCK_ZERO_MS = 10 * 60 * 1000;
    const PROGRESS_STUCK_MOVING_MS = 15 * 60 * 1000;

    const getNumericClass = () => KELAS;
    const padStudentId = (id) => String(id);

    const FOLDER_DASAR = String(FOLDER_GAMBAR || '').replace(/^\/+|\/+$/g, '');

    // Jalur database (satu tempat agar konsisten)
    const J = {
        token: (k) => `token/${k}`,
        siswa: (nis) => `siswa/${nis}`,
        status: (k, nis) => `status_akses/${k}/${nis}`,
        jawaban: (k, nis) => `jawaban/${k}/${nis}`,
        selesai: (k, nis) => `selesai/${k}/${nis}`,
        nilai: (k, nis) => `nilai/${k}/${nis}`
    };

    // Menyusun pembaruan multi-path untuk operasi pada satu siswa di satu token.
    function pembaruanReset(updates, k, nis) {
        updates[`${J.status(k, nis)}/isLoggedIn`] = false;
        updates[`${J.status(k, nis)}/lastResetTime`] = Date.now();
    }
    function pembaruanSubmit(updates, k, nis) {
        updates[J.selesai(k, nis)] = { isSubmitted: true, timestamp: Date.now() };
        updates[`${J.status(k, nis)}/isLoggedIn`] = false;
    }
    function pembaruanHapusJawaban(updates, k, nis) {
        updates[J.selesai(k, nis)] = null;
        updates[J.nilai(k, nis)] = null;
        updates[J.jawaban(k, nis)] = null;
        updates[J.status(k, nis)] = null;
    }

    function computeStuckThresholdMinutes(computedStatus, jumlahDijawab, totalSoal, examStartTime, lastAnswerSaveTimestamp) {
        if (computedStatus !== 'Sedang mengerjakan') return false;

        if (totalSoal && jumlahDijawab !== null && jumlahDijawab !== undefined && jumlahDijawab >= totalSoal) return false;

        const belumAdaJawaban = (jumlahDijawab === null || jumlahDijawab === undefined || jumlahDijawab <= 0);
        if (belumAdaJawaban) {
            return (examStartTime && (Date.now() - examStartTime) > PROGRESS_STUCK_ZERO_MS) ? 10 : false;
        }
        const refTime = lastAnswerSaveTimestamp > 0 ? lastAnswerSaveTimestamp : examStartTime;
        return (refTime && (Date.now() - refTime) > PROGRESS_STUCK_MOVING_MS) ? 15 : false;
    }

    let isImporting = false;

    let tokenCache = [];
    let studentCache = [];

    let tokenAccessStatus = {};
    let submittedExamsCache = {};
    let studentAnswersCache = {};

    let consolidatedTokensMap = new Map();
    let countdownIntervals = {};
    const editFormContexts = new Map();

    let activeListeners = { access: {}, submitted: {}, nilai: {} };

    let currentConsolidatedTokenInfo = null;
    let currentStudentKey = null;
    let deleteStudentKey = null;
    let studentKeyForAction = null;
    let studentIdForAction = null;
    let studentNameForAction = null;
    let studentClassForAction = null;
    let currentTableIdToCopy = '';

    const localHeartbeatTracker = {};

    let selectedStatusKeys = new Set();
    let selectedManagementKeys = new Set();
    let pendingBulkActionType = null;
    let pendingBulkActionStudents = [];

    let selectedItemsPerPage = parseInt(localStorage.getItem(NS + 'selectedItemsPerPage') || '200', 10);
    let currentPageManagement = parseInt(localStorage.getItem(NS + 'currentPageManagement') || '1', 10);
    let currentPageStatus = parseInt(localStorage.getItem(NS + 'currentPageStatus') || '1', 10);
    let currentPageScore = parseInt(localStorage.getItem(NS + 'currentPageScore') || '1', 10);

    let filteredStudentsManagement = [];
    let filteredStudentsStatus = [];
    let filteredScores = [];
    window.currentScoreGradeFilter = 'ALL';

    let isLocationEnabledAdmin = false;
    let allowedRadiusMeterAdmin = 75;
    let currentLocationKeyAdmin = '';
    let keyLastGeneratedAdmin = 0;
    let minSubmitDurationSecondsAdmin = 30 * 60;
    let isMinDurationEnabledAdmin = false;
    let shuffleSettingsCache = { soal: true, pilgan: true };
    let bypassCodeAdmin = '';

    let lastSelectedTokens = { [KELAS]: 'DEFAULT' };

    window.bsApp = window.bsApp || {};
    let bsState = { mapels: {}, tahunAjaran: {}, topik: {}, bankSoal: [] };
    let bsGithubToken = null;

    const bsModals = {
        mapel: document.getElementById('bs-mapel-modal'),
        ta: document.getElementById('bs-ta-modal'),
        ujian: document.getElementById('bs-ujian-modal'),
        confirm: document.getElementById('bs-confirm-modal')
    };

    const sidebar = document.getElementById('sidebar');
    const loginSection = document.getElementById('loginSection');
    const dashboardContent = document.getElementById('dashboardContent');
    const loadingOverlay = document.getElementById('loadingOverlay');
    const highlightCardsContainer = document.getElementById('highlightCards');
    const progressCardsContainer = document.getElementById('progressCardsContainer');
    const tokenTableBody = document.getElementById('tokenTableBody');
    const studentTableBody = document.getElementById('studentTableBody');
    const studentStatusTableBody = document.getElementById('studentStatusTableBody');
    const studentTableContainer = document.getElementById('studentTableContainer');
    const studentStatusTableContainer = document.getElementById('studentStatusTableContainer');
    const studentStatusInitialMessage = document.getElementById('studentStatusInitialMessage');
    const scoreTableHeader = document.getElementById('scoreTableHeader');
    const scoreTableBody = document.getElementById('scoreTableBody');
    const scoreTableMessage = document.getElementById('scoreTableMessage');
    const locationSettingsTableBody = document.getElementById('locationSettingsTableBody');
    const minDurationSettingsTableBody = document.getElementById('minDurationSettingsTableBody');
    const shuffleSettingsTableBody = document.getElementById('shuffleSettingsTableBody');

    const studentPaginationDiv = document.getElementById('studentPagination');
    const studentStatusPaginationDiv = document.getElementById('studentStatusPagination');
    const scorePaginationDiv = document.getElementById('scorePagination');
    const gradeTokenSelect = document.getElementById('examTokenSelect');

    const floatingBulkActions = document.getElementById('floatingBulkActions');
    const floatingManagementBulkActions = document.getElementById('floatingManagementBulkActions');
    const selectedCountDisplay = document.getElementById('selectedCountDisplay');
    const selectedManagementCountDisplay = document.getElementById('selectedManagementCountDisplay');

    let currentConfirmAction = null;

    const padRoomNumber = (room) => { if (!room) return '-'; const numRoom = parseInt(room, 10); return !isNaN(numRoom) ? String(numRoom).padStart(2, '0') : String(room).toUpperCase(); };
    const formatDisplayTime = (dateTimeString) => { if (!dateTimeString) return '-'; const date = new Date(dateTimeString); return date.toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }); };

    const escapeHtmlAttributeForJsString = (s) => String(s).replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&#x3E;');
    const escapeHtml = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const showNotification = (message, isError = false) => {
        const n = document.getElementById('notification');
        n.innerText = message;
        n.className = isError ? 'notification error' : 'notification';
        n.style.display = 'block';
        setTimeout(() => { n.style.display = 'none'; }, 3000);
    };

    function formatSecondsToHMS(totalSeconds) {
        if (totalSeconds < 0) totalSeconds = 0;
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }

    function generateRandomKey(length) {
        const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let result = '';
        for (let i = 0; i < length; i++) {
            result += characters.charAt(Math.floor(Math.random() * characters.length));
        }
        return result;
    }

    function syncBankSoalSubmenuActive() {
        document.querySelectorAll('.submenu-item').forEach(b => b.classList.remove('active'));
        const activeLink = document.querySelector('.bs-nav-link.active');
        if (activeLink) document.getElementById(`sidebar-${activeLink.id}`)?.classList.add('active');
    }

    window.toggleBankSoalSubmenu = (buttonElement) => {
        const section = document.getElementById('bankSoalSection');
        const wasVisible = !!section && section.style.display !== 'none' && section.style.display !== '';
        window.handleMenuClick(buttonElement);
        const submenu = document.getElementById('bankSoalSubmenu');
        const caret = document.getElementById('bankSoalCaret');
        const shouldOpen = wasVisible ? !submenu.classList.contains('open') : true;
        submenu.classList.toggle('open', shouldOpen);
        if (caret) caret.classList.toggle('rotated', shouldOpen);
    };

    window.handleBankSoalSubmenuClick = (tabId) => {
        window.showSection('bankSoalSection');
        window.bsSwitchTab(tabId);
        const submenu = document.getElementById('bankSoalSubmenu');
        if (submenu && !submenu.classList.contains('open')) {
            submenu.classList.add('open');
            document.getElementById('bankSoalCaret')?.classList.add('rotated');
        }
    };

    function initializeAppUI() {
        loginSection.style.display = 'none';
        sidebar.style.display = 'flex';
        dashboardContent.style.display = 'flex';
        document.body.style.flexDirection = 'row';
        document.body.style.alignItems = 'stretch';
        document.body.style.justifyContent = 'flex-start';
        showSection('dashboardSection');
    }

    function tampilkanLogin() {
        loginSection.style.display = 'block';
        dashboardContent.style.display = 'none';
        sidebar.style.display = 'none';
        loadingOverlay.style.display = 'none';
    }

    let appStarted = false;

    onAuthStateChanged(auth, async (user) => {
        // Login anonim milik siswa (di browser yang sama) bukan sesi admin.
        if (!user || user.isAnonymous) {
            appStarted = false;
            tampilkanLogin();
            return;
        }

        const loginTime = parseInt(localStorage.getItem(KUNCI_LOGIN), 10);
        if (!loginTime || (Date.now() - loginTime) > SESI_ADMIN_MS) {
            showNotification('Sesi Anda telah habis (24 jam). Silakan login ulang.', true);
            localStorage.removeItem(KUNCI_LOGIN);
            signOut(auth);
            return;
        }

        if (appStarted) return;
        appStarted = true;
        loadingOverlay.style.display = 'flex';

        try {
            await loadOneTimeData();
            await bsFetchGithubToken();
            bsAttachDataListeners();
            setupRealtimeListeners();
        } catch (error) {
            console.error("Gagal memulai panel admin:", error);
            showNotification('Gagal memuat data: ' + error.message, true);
            loadingOverlay.style.display = 'none';
        }
    });

    window.login = async () => {
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value.trim();
        const loginError = document.getElementById("loginError");
        loginError.innerText = "";
        if (!email || !password) { loginError.innerText = "Email dan password wajib diisi."; return; }
        loadingOverlay.style.display = 'flex';

        try {
            await setPersistence(auth, browserLocalPersistence);
            localStorage.setItem(KUNCI_LOGIN, Date.now());
            await signInWithEmailAndPassword(auth, email, password);
        } catch (error) {
            console.error(error);
            loginError.innerText = "Email atau password salah.";
            loadingOverlay.style.display = 'none';
            localStorage.removeItem(KUNCI_LOGIN);
        }
    };

    async function loadAndSetPrintCardUrl() {
        const frame = document.getElementById('printCardFrame');
        if (frame) { frame.src = '../kartu/?v=1'; }
    }

    async function loadOneTimeData() {
        itemsPerPageSelect.value = selectedItemsPerPage;
        loadAndSetPrintCardUrl();
        await Promise.all([loadSetlokasiSettings(), loadMinDurationSettings(), loadShuffleSettings(), loadBypassSetting(), loadLastSelectedTokens()]);
    }

    async function bsFetchGithubToken() {
        try {
            const snapshot = await get(ref(db, 'rahasia/github_token'));
            if (snapshot.exists()) bsGithubToken = snapshot.val();
        } catch (e) { console.error("Gagal mengambil token GitHub untuk Bank Soal."); }
    }

    function loadLastSelectedTokens() {
        try {
            const tersimpan = JSON.parse(localStorage.getItem(NS + 'lastSelectedTokens'));
            lastSelectedTokens = (tersimpan && typeof tersimpan === 'object') ? { [KELAS]: tersimpan[KELAS] || 'DEFAULT' } : { [KELAS]: 'DEFAULT' };
        } catch (e) {
            lastSelectedTokens = { [KELAS]: 'DEFAULT' };
        }
        return Promise.resolve();
    }

    const bsOpenModal = (modalName) => bsModals[modalName].style.display = 'flex';
    const bsCloseModal = (modalName) => bsModals[modalName].style.display = 'none';

    window.bsSwitchTab = (tabId) => {
        document.querySelectorAll('.bs-nav-link').forEach(l => l.classList.remove('active'));
        document.querySelectorAll('.bs-content-view').forEach(v => v.classList.remove('active'));
        document.getElementById(`bs-tab-${tabId}`).classList.add('active');
        document.getElementById(`${tabId}-view`).classList.add('active');

        document.querySelectorAll('.submenu-item').forEach(b => b.classList.remove('active'));
        document.getElementById(`sidebar-bs-tab-${tabId}`)?.classList.add('active');
    };

    // Mapel, tahun ajaran, dan topik disimpan sebagai objek berkunci nama (bukan array).
    // Bentuk: master/{jenis}/{NamaTanpaSpasi} = { nama: "Nama Asli", aktif: true }
    const MASTER_JALUR = { mapel: 'master/mapel', ta: 'master/tahun_ajaran', ujian: 'master/topik_ujian' };

    function bsAttachDataListeners() {
        onValue(ref(db, MASTER_JALUR.mapel), s => { bsState.mapels = s.val() || {}; bsRenderMapelTable(); });
        onValue(ref(db, MASTER_JALUR.ta), s => { bsState.tahunAjaran = s.val() || {}; bsRenderTATable(); });
        onValue(ref(db, MASTER_JALUR.ujian), s => { bsState.topik = s.val() || {}; bsRenderUjianTable(); });
        onValue(ref(db, 'bank_soal'), (s) => bsProcessBankSoalSnapshot(s));
    }

    function bsProcessBankSoalSnapshot(snapshot) {
        const entries = [];
        if (snapshot.exists()) {
            const data = snapshot.val();
            for (const ta in data) for (const topik in data[ta]) for (const mp in data[ta][topik]) {
                const b = data[ta][topik][mp];
                if (!b) continue;
                entries.push({
                    keyTahun: ta, keyUjian: topik, keyMapel: mp,
                    jalur: `${ta}/${topik}/${mp}`,
                    tahunAjaran: b.tahunAjaran || ta.replace('-', '/'),
                    ujian: b.topik || topik,
                    mapel: b.mapel || mp,
                    jmlSoal: b.jumlahSoal || 0,
                    jmlPG: b.jumlahPG || 0, jmlPGK: b.jumlahPGK || 0, jmlBS: b.jumlahBS || 0,
                    updateTerakhir: b.terakhirUpdate ? new Date(b.terakhirUpdate).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '-'
                });
            }
        }
        bsState.bankSoal = entries;
        bsRenderBankSoalHierarchy();
    }

    function bsDaftarMaster(objek) {
        return Object.entries(objek).map(([key, v]) => ({ key, nama: (v && v.nama) || key, aktif: !(v && v.aktif === false) }))
            .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { numeric: true }));
    }

    const bsIkonEdit = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path></svg>';
    const bsIkonHapus = '<svg class="delete-btn" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>';

    function bsRenderMasterTable(tbodyId, jenis, objek, kolomStatus) {
        const tb = document.getElementById(tbodyId);
        const daftar = bsDaftarMaster(objek);
        const lebar = kolomStatus ? 4 : 3;
        tb.innerHTML = daftar.length ? daftar.map((m, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(m.nama)}</td>${kolomStatus ? `<td><label class="bs-toggle-switch"><input type="checkbox" onchange="window.bsApp.toggleMaster('${jenis}', '${escapeHtmlAttributeForJsString(m.key)}')" ${m.aktif ? 'checked' : ''}><span class="slider"></span></label></td>` : ''}<td class="bs-actions-cell"><button onclick="window.bsApp.editMaster('${jenis}', '${escapeHtmlAttributeForJsString(m.key)}')">${bsIkonEdit}</button><button onclick="window.bsApp.deleteMaster('${jenis}', '${escapeHtmlAttributeForJsString(m.key)}')">${bsIkonHapus}</button></td></tr>`).join('')
            : `<tr><td colspan="${lebar}" class="bs-empty-state">Belum ada data.</td></tr>`;
    }

    function bsRenderMapelTable() { bsRenderMasterTable('mapel-table-body', 'mapel', bsState.mapels, false); }
    function bsRenderTATable() { bsRenderMasterTable('ta-table-body', 'ta', bsState.tahunAjaran, true); }
    function bsRenderUjianTable() { bsRenderMasterTable('ujian-table-body', 'ujian', bsState.topik, true); }

    function bsJenisInfo(jenis) {
        return {
            mapel: { modal: 'mapel', form: 'bs-mapel-form', input: 'bs-mapel-name', objek: () => bsState.mapels, label: 'Mata Pelajaran', kunci: bersihkanNama },
            ta: { modal: 'ta', form: 'bs-ta-form', input: 'bs-ta-name', objek: () => bsState.tahunAjaran, label: 'Tahun Ajaran', kunci: bersihkanTA },
            ujian: { modal: 'ujian', form: 'bs-ujian-form', input: 'bs-ujian-name', objek: () => bsState.topik, label: 'Topik Ujian', kunci: bersihkanNama }
        }[jenis];
    }

    window.bsApp.bukaTambah = (jenis) => {
        const info = bsJenisInfo(jenis);
        const form = document.getElementById(info.form);
        form.reset();
        delete form.dataset.key;
        bsOpenModal(info.modal);
    };

    window.bsApp.editMaster = (jenis, key) => {
        const info = bsJenisInfo(jenis);
        const form = document.getElementById(info.form);
        const data = info.objek()[key];
        if (!data) return;
        form.dataset.key = key;
        document.getElementById(info.input).value = data.nama || key;
        bsOpenModal(info.modal);
    };

    window.bsApp.toggleMaster = async (jenis, key) => {
        const data = bsJenisInfo(jenis).objek()[key];
        if (!data) return;
        await update(ref(db, `${MASTER_JALUR[jenis]}/${key}`), { aktif: data.aktif === false });
    };

    window.bsApp.deleteMaster = (jenis, key) => {
        const info = bsJenisInfo(jenis);
        const data = info.objek()[key];
        if (!data) return;
        bsShowConfirmation(`Hapus ${info.label}`, `Hapus "${data.nama || key}"? Bank soal yang sudah dibuat tidak ikut terhapus.`, async () => {
            loadingOverlay.style.display = 'flex';
            try { await remove(ref(db, `${MASTER_JALUR[jenis]}/${key}`)); } catch (e) { showNotification('Gagal: ' + e.message, true); }
            loadingOverlay.style.display = 'none';
        });
    };

    window.bsApp.kosongkan = (jenis) => {
        const info = bsJenisInfo(jenis);
        bsShowConfirmation('Kosongkan', `Hapus semua data ${info.label}?`, async () => {
            loadingOverlay.style.display = 'flex';
            try { await remove(ref(db, MASTER_JALUR[jenis])); } catch (e) { showNotification('Gagal: ' + e.message, true); }
            loadingOverlay.style.display = 'none';
        });
    };

    ['mapel', 'ta', 'ujian'].forEach(jenis => {
        const info = bsJenisInfo(jenis);
        document.getElementById(info.form).addEventListener('submit', async (e) => {
            e.preventDefault();
            const form = e.target;
            const nama = document.getElementById(info.input).value.trim();
            const keyBaru = info.kunci(nama);
            if (!nama || !keyBaru) { showNotification('Nama tidak valid.', true); return; }

            const keyLama = form.dataset.key || null;
            if (keyBaru !== keyLama && info.objek()[keyBaru]) { showNotification(`${info.label} "${nama}" sudah ada.`, true); return; }

            loadingOverlay.style.display = 'flex';
            try {
                const aktif = keyLama ? !(info.objek()[keyLama] && info.objek()[keyLama].aktif === false) : true;
                const pembaruan = { [`${MASTER_JALUR[jenis]}/${keyBaru}`]: { nama, aktif } };
                if (keyLama && keyLama !== keyBaru) pembaruan[`${MASTER_JALUR[jenis]}/${keyLama}`] = null;
                await update(ref(db), pembaruan);
                bsCloseModal(info.modal);
                showNotification('Tersimpan.');
            } catch (err) { showNotification('Gagal: ' + err.message, true); }
            loadingOverlay.style.display = 'none';
        });
    });

    function bsRenderBankSoalHierarchy() {
        const c = document.getElementById('bank-soal-hierarchy');
        c.innerHTML = '';
        if (bsState.bankSoal.length === 0) { c.innerHTML = `<div class="bs-empty-state">Tidak ada data bank soal.</div>`; return; }
        const g = {};
        bsState.bankSoal.forEach(i => {
            if (!g[i.keyTahun]) g[i.keyTahun] = { nama: i.tahunAjaran, topik: {} };
            if (!g[i.keyTahun].topik[i.keyUjian]) g[i.keyTahun].topik[i.keyUjian] = { nama: i.ujian, mapel: [] };
            g[i.keyTahun].topik[i.keyUjian].mapel.push(i);
        });

        const ikonHapus = '<svg style="width:16px;height:16px;" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>';
        const ikonKalender = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" style="width:20px;height:20px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>';
        const ikonBuku = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" style="width:18px;height:18px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"></path></svg>';
        const chevron = '<svg class="bs-chevron" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path></svg>';
        const ikonLihat = '<svg style="width:18px;height:18px;" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"></path></svg>';
        const attr = escapeHtmlAttributeForJsString;

        Object.keys(g).sort().reverse().forEach(ta => {
            const d1 = document.createElement('div');
            d1.className = 'bs-accordion-item level-1';
            d1.innerHTML = `<div class="bs-accordion-header bs-level-1-header" onclick="window.bsApp.toggleAccordion(this)"><div class="bs-accordion-title-wrapper"><div class="bs-accordion-title">${ikonKalender}${escapeHtml(g[ta].nama)}</div><button class="bs-btn-danger-sm" style="margin-left: auto;" onclick="event.stopPropagation(); window.bsApp.deleteHierarchy('tahun', '${attr(ta)}')" title="Hapus Tahun">${ikonHapus}</button></div>${chevron}</div><div class="bs-accordion-content"><div class="level-2-wrapper"></div></div>`;
            const w2 = d1.querySelector('.level-2-wrapper');

            Object.keys(g[ta].topik).sort().forEach(uj => {
                const d2 = document.createElement('div');
                d2.className = 'bs-accordion-item level-2';
                d2.innerHTML = `<div class="bs-accordion-header bs-level-2-header" onclick="window.bsApp.toggleAccordion(this)"><div class="bs-accordion-title-wrapper"><div class="bs-accordion-title">${ikonBuku}${escapeHtml(g[ta].topik[uj].nama)}</div><button class="bs-btn-danger-sm" style="margin-left: auto;" onclick="event.stopPropagation(); window.bsApp.deleteHierarchy('ujian', '${attr(ta)}', '${attr(uj)}')" title="Hapus Topik">${ikonHapus}</button></div>${chevron}</div><div class="bs-accordion-content"><div class="bs-mapel-grid"></div></div>`;
                const grid = d2.querySelector('.bs-mapel-grid');

                g[ta].topik[uj].mapel.sort((a, b) => a.mapel.localeCompare(b.mapel)).forEach(i => {
                    const kartu = document.createElement('div');
                    kartu.className = 'bs-mapel-card';
                    kartu.innerHTML = `<div class="bs-mapel-info"><h4>${escapeHtml(i.mapel)}</h4><div class="bs-mapel-meta"><span class="bs-badge-count">${i.jmlSoal} Soal</span><span><small>PG ${i.jmlPG} | PGK ${i.jmlPGK} | BS ${i.jmlBS}</small></span><span><small>${i.updateTerakhir}</small></span></div></div><div style="display:flex; gap:6px;"><a class="bs-btn-danger-sm" style="background:#e0f2fe; color:#0369a1; border-color:#bae6fd; text-decoration:none;" href="../preview/?jalur=${encodeURIComponent(i.jalur)}" target="_blank" rel="noopener" title="Preview">${ikonLihat}</a><button class="bs-btn-danger-sm" onclick="window.bsApp.deleteBankSoal('${attr(i.jalur)}')" title="Hapus">${ikonHapus}</button></div>`;
                    grid.appendChild(kartu);
                });
                w2.appendChild(d2);
            });
            c.appendChild(d1);
        });
    }

    window.bsApp.toggleAccordion = (h) => {
        h.parentElement.classList.toggle('active');
        h.nextElementSibling.classList.toggle('open');
    };

    window.bsApp.deleteHierarchy = (level, ta, topik = null) => {
        let msg = "", jalur = ta;
        if (level === 'tahun') { msg = `Hapus Tahun Ajaran "${ta.replace('-', '/')}" dan SEMUA bank soal di dalamnya?`; }
        else { msg = `Hapus Topik "${topik}" (${ta.replace('-', '/')}) dan semua bank soal di dalamnya?`; jalur = `${ta}/${topik}`; }
        bsShowConfirmation('Hapus Data', msg, () => bsExecuteDeleteHierarchy(jalur));
    };

    window.bsApp.deleteBankSoal = (jalur) => {
        const b = bsState.bankSoal.find(x => x.jalur === jalur);
        bsShowConfirmation('Hapus Bank Soal', `Hapus ${b ? b.mapel : jalur}?`, () => bsExecuteDeleteHierarchy(jalur));
    };

    // Menghapus data di database (soal, kunci, ringkasan) dan gambar di GitHub untuk satu jalur (tahun, tahun/topik, atau tahun/topik/mapel).
    async function bsExecuteDeleteHierarchy(jalur) {
        loadingOverlay.style.display = 'flex';
        if (!bsGithubToken) { showNotification('Token GitHub tidak tersedia.', true); loadingOverlay.style.display = 'none'; return; }
        try {
            await bsRecursiveDeleteGithubFolder([FOLDER_DASAR, jalur].filter(Boolean).join('/'));
            await update(ref(db), { [`soal/${jalur}`]: null, [`kunci/${jalur}`]: null, [`bank_soal/${jalur}`]: null });
            showNotification('Penghapusan selesai.');
        } catch (e) { showNotification(`Error: ${e.message}`, true); } finally { loadingOverlay.style.display = 'none'; }
    }

    async function bsRecursiveDeleteGithubFolder(path) {
        try {
            const r = await fetch(`https://api.github.com/repos/${GITHUB_USER}/${GITHUB_REPO_GAMBAR}/contents/${path}`, { headers: { 'Authorization': `token ${bsGithubToken}` } });
            if (r.ok) {
                const i = await r.json();
                if (Array.isArray(i)) for (const x of i) {
                    if (x.type === 'dir') await bsRecursiveDeleteGithubFolder(x.path);
                    else await fetch(x.url, { method: 'DELETE', headers: { 'Authorization': `token ${bsGithubToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: `Del: ${x.name}`, sha: x.sha }) });
                }
            }
        } catch (e) { console.warn('Gagal membersihkan folder gambar:', e); }
    }

    function bsShowConfirmation(judul, teks, callback) {
        document.getElementById('bs-confirm-title').textContent = judul;
        document.getElementById('bs-confirm-text').textContent = teks;
        document.getElementById('bs-confirm-ok').onclick = () => { bsCloseModal('confirm'); callback(); };
        bsOpenModal('confirm');
    }

    document.querySelectorAll('.bs-modal-overlay').forEach(m => m.addEventListener('click', e => { if (e.target === m) bsCloseModal(m.id.replace('bs-', '').replace('-modal', '')); }));
    document.querySelectorAll('.bs-close-btn, .bs-modal-cancel-btn').forEach(b => b.addEventListener('click', () => bsCloseModal(b.closest('.bs-modal-overlay').id.replace('bs-', '').replace('-modal', ''))));

    document.getElementById('add-mapel-btn').addEventListener('click', () => window.bsApp.bukaTambah('mapel'));
    document.getElementById('empty-mapel-btn').addEventListener('click', () => window.bsApp.kosongkan('mapel'));
    document.getElementById('add-ta-btn').addEventListener('click', () => window.bsApp.bukaTambah('ta'));
    document.getElementById('empty-ta-btn').addEventListener('click', () => window.bsApp.kosongkan('ta'));
    document.getElementById('add-ujian-btn').addEventListener('click', () => window.bsApp.bukaTambah('ujian'));
    document.getElementById('empty-ujian-btn').addEventListener('click', () => window.bsApp.kosongkan('ujian'));

    // Token dan siswa dibaca sekali dan diperbarui otomatis (jumlahnya kecil). Status, selesai, dan nilai
    // hanya didengarkan untuk token yang sedang aktif / dipilih agar hemat bandwidth.
    function setupRealtimeListeners() {
        let loadedListeners = 0;
        let initialLoadDone = false;
        let uiUpdateTimeout = null;

        const checkLoadComplete = () => {
            if (!initialLoadDone) {
                loadedListeners++;
                if (loadedListeners >= 2) {
                    initialLoadDone = true;
                    buildConsolidatedTokensMap();
                    initializeAppUI();
                    loadingOverlay.style.display = 'none';
                }
            } else {
                if (uiUpdateTimeout) return;
                uiUpdateTimeout = setTimeout(() => {
                    buildConsolidatedTokensMap();
                    updateAllDependentUI();
                    uiUpdateTimeout = null;
                }, 500);
            }
        };

        const onDataReceived = () => {
            manageTokenListeners();
            checkLoadComplete();
        };

        onValue(ref(db, 'token'), (snapshot) => {
            const daftar = [];
            snapshot.forEach(c => {
                const data = c.val() || {};
                daftar.push({
                    ...data,
                    key: c.key,
                    token: data.kode || c.key.split('_')[0],
                    kelas: KELAS,
                    subject: data.mapel || c.key.split('_').slice(1).join('_'),
                    ujianName: data.topik || '',
                    firebaseGroup: KELAS
                });
            });
            tokenCache = daftar;
            onDataReceived();
        }, (error) => {
            console.warn('Gagal memuat Token:', error);
            showNotification(`Gagal memuat Token: ${error.code || error.message}`, true);
            checkLoadComplete();
        });

        onValue(ref(db, 'siswa'), (snapshot) => {
            const daftar = [];
            snapshot.forEach(c => {
                const d = c.val() || {};
                daftar.push({ key: c.key, id: c.key, name: d.name || '', class: d.rombel || '', room: d.room || '', firebaseGroup: KELAS });
            });
            studentCache = daftar;
            onDataReceived();
        }, (error) => {
            console.warn('Gagal memuat Siswa:', error);
            showNotification(`Gagal memuat Siswa: ${error.code || error.message}`, true);
            checkLoadComplete();
        });
    }

    function tokenYangDipantau(termasukNilai) {
        return tokenCache.filter(t => {
            if (t.isForceActive) return true;

            const now = Date.now();
            const startTime = new Date(t.startTime).getTime();
            const endTime = new Date(t.endTime).getTime();
            if (now >= startTime && now < (endTime + DASHBOARD_DISPLAY_GRACE_MS)) return true;

            const selectedId = lastSelectedTokens[KELAS];
            if (selectedId && selectedId !== 'DEFAULT') {
                const [selToken, selKelas] = selectedId.split('_');
                if (t.token === selToken && t.kelas === selKelas) return true;
            }

            if (termasukNilai && window.currentScoreGradeFilter === KELAS) return true;

            return false;
        });
    }

    function manageTokenListeners() {
        const statusKeys = new Set(tokenYangDipantau(false).map(t => t.key));
        const submitKeys = new Set(tokenYangDipantau(true).map(t => t.key));

        function triggerDebouncedUIUpdate() {
            if (!window.realtimeUIThrottle) {
                window.realtimeUIThrottle = setTimeout(() => {
                    if (window.requestAnimationFrame) window.requestAnimationFrame(updateAllDependentUI);
                    else updateAllDependentUI();
                    window.realtimeUIThrottle = null;
                }, 300);
            }
        }

        // Nilai disimpan terpisah dari penanda selesai; digabung di memori agar tampilan tetap sama.
        const gabungSelesai = (key) => {
            const selesai = activeListeners.submitted[key]?.data || {};
            const nilai = activeListeners.nilai[key]?.data || {};
            const hasil = {};
            Object.keys(selesai).forEach(nis => {
                hasil[nis] = { ...selesai[nis] };
                if (nilai[nis] !== undefined && nilai[nis] !== null) hasil[nis].nilai = nilai[nis];
            });
            submittedExamsCache[key] = hasil;
        };

        statusKeys.forEach(key => {
            if (!activeListeners.access[key]) {
                const unsub = onValue(ref(db, `status_akses/${key}`), (snapshot) => {
                    const val = snapshot.val() || {};
                    for (const nis in val) {
                        const data = val[nis];
                        if (data.lastAccessTimestamp) {
                            const trackingKey = `${key}_${nis}`;
                            if (!localHeartbeatTracker[trackingKey] || localHeartbeatTracker[trackingKey].lastTimestampValue !== data.lastAccessTimestamp) {
                                localHeartbeatTracker[trackingKey] = { lastTimestampValue: data.lastAccessTimestamp, localTimeReceived: Date.now() };
                            }
                        }
                    }
                    tokenAccessStatus[key] = val;
                    triggerDebouncedUIUpdate();
                });
                activeListeners.access[key] = { unsub };
            }
        });

        submitKeys.forEach(key => {
            if (!activeListeners.submitted[key]) {
                const entri = { data: {}, unsub: null };
                activeListeners.submitted[key] = entri;
                entri.unsub = onValue(ref(db, `selesai/${key}`), (snapshot) => {
                    entri.data = snapshot.val() || {};
                    gabungSelesai(key);
                    triggerDebouncedUIUpdate();
                });
            }

            if (!activeListeners.nilai[key]) {
                const entri = { data: {}, unsub: null };
                activeListeners.nilai[key] = entri;
                entri.unsub = onValue(ref(db, `nilai/${key}`), (snapshot) => {
                    entri.data = snapshot.val() || {};
                    gabungSelesai(key);
                    triggerDebouncedUIUpdate();
                });
            }
        });

        ['access', 'submitted', 'nilai'].forEach(jenis => {
            Object.keys(activeListeners[jenis]).forEach(key => {
                const dibutuhkan = jenis === 'access' ? statusKeys.has(key) : submitKeys.has(key);
                if (!dibutuhkan) {
                    const unsub = activeListeners[jenis][key].unsub;
                    if (typeof unsub === 'function') unsub();
                    delete activeListeners[jenis][key];
                    if (jenis === 'access') delete tokenAccessStatus[key];
                    if (jenis === 'submitted') delete submittedExamsCache[key];
                }
            });
        });
    }

    function buildConsolidatedTokensMap() {
        consolidatedTokensMap.clear();
        tokenCache.forEach(tokenData => {
            consolidatedTokensMap.set(`${tokenData.token}_${tokenData.kelas}`, { ...tokenData, firebaseKeys: new Set([tokenData.key]), firebaseGroups: new Set([tokenData.firebaseGroup]) });
        });
    }

    function updateStuckBadge() {
        const badge = document.getElementById('stuckStudentBadge');
        if (!badge) return;
        const now = Date.now();
        let count = 0;
        Object.keys(tokenAccessStatus).forEach(fbKey => {
            const perStudent = tokenAccessStatus[fbKey] || {};
            Object.keys(perStudent).forEach(studentIdPadded => {
                const a = perStudent[studentIdPadded];
                if (!a || !a.isLoggedIn) return;
                if (submittedExamsCache[fbKey]?.[studentIdPadded]?.isSubmitted) return;

                const last = a.lastAccessTimestamp || 0;
                let gap = 0;
                if (last > 0) {
                    const tracker = localHeartbeatTracker[`${fbKey}_${studentIdPadded}`];
                    gap = tracker ? now - tracker.localTimeReceived : now - last;
                    if ((now - last) > 300000) gap = now - last;
                }
                const status = (last > 0 && gap > 60000) ? 'Offline (Keluar aplikasi)' : 'Sedang mengerjakan';

                const jd = (a.jumlahDijawab === undefined) ? null : a.jumlahDijawab;
                const ts = (a.totalSoal === undefined) ? null : a.totalSoal;
                if (computeStuckThresholdMinutes(status, jd, ts, a.examStartTime, a.lastAnswerSaveTimestamp || 0)) count++;
            });
        });

        if (count > 0) {
            badge.textContent = count > 99 ? '99+' : String(count);
            badge.classList.add('show');
            badge.title = `${count} siswa lebih dari 10/15 menit tidak ada aktivitas, perlu dicek!`;
        } else {
            badge.classList.remove('show');
            badge.textContent = '';
        }
    }

    function updateAllDependentUI() {
        updateStuckBadge();
        const visibleSection = document.querySelector('#dashboardContent > .container[style*="display: block"], #dashboardContent > div > .container[style*="display: block"]');
        if (!visibleSection) return;

        updateDashboard();

        const actionMap = {
            'tokenSection': renderTokenTable,
            'studentStatusSection': () => renderStudentStatusTable(currentPageStatus),
            'studentSection': () => renderStudentManagementTable(currentPageManagement),
            'scoreSection': () => renderScoreTable(currentPageScore),
        };
        actionMap[visibleSection.id]?.();
    }

    const POLA_NIS = /^[A-Za-z0-9]{1,20}$/;

    function dataSiswaBaru(nis, name, rombel, room) {
        return { nis: String(nis), name, rombel, room };
    }

    // Daftar rombel dibuat dari data siswa itu sendiri (node kecil yang dibaca halaman login siswa).
    function pembaruanRombel(updates, daftarSiswaAkhir) {
        const rombel = {};
        daftarSiswaAkhir.forEach(s => { if (s.class) rombel[s.class] = true; });
        updates['rombel'] = Object.keys(rombel).length ? rombel : null;
    }

    async function handleAddStudent(e) {
        e.preventDefault();
        const nis = document.getElementById('newStudentId').value.trim();
        const name = document.getElementById('newStudentName').value.trim().toUpperCase().replace(/'/g, '');
        const studentClass = document.getElementById('newStudentClass').value.trim().toUpperCase();
        const room = document.getElementById('newStudentRoom').value.trim();
        const errorMsg = document.getElementById('addStudentErrorMsg');
        errorMsg.innerText = "";

        if (!VALID_ROMBELS.includes(studentClass)) return errorMsg.innerText = "Kelas tidak valid.";
        if (!POLA_NIS.test(nis)) return errorMsg.innerText = "NIS hanya boleh huruf/angka (maksimal 20 karakter)!";
        if (studentCache.some(s => s.id === nis)) { return errorMsg.innerText = "NIS sudah terdaftar."; }

        const updates = { [J.siswa(nis)]: dataSiswaBaru(nis, name, studentClass, padRoomNumber(room)) };
        pembaruanRombel(updates, [...studentCache, { class: studentClass }]);
        try {
            await update(ref(db), updates);
            showNotification('Siswa berhasil ditambahkan.');
            closeAddStudentModal();
        }
        catch (error) { errorMsg.innerText = "Gagal: " + error.message; }
    }

    window.openEditStudentModal = (key) => {
        const student = studentCache.find(s => s.key === key);
        if (!student) return;
        currentStudentKey = key;

        document.getElementById('modalStudentId').value = student.id;
        document.getElementById('modalStudentName').value = student.name;
        document.getElementById('modalStudentClass').value = student.class;
        document.getElementById('modalStudentRoom').value = student.room || '';
        document.getElementById('editStudentErrorMsg').innerText = "";
        document.getElementById('editStudentModal').style.display = 'flex';
    };

    window.confirmEditStudent = async () => {
        const newClass = document.getElementById('modalStudentClass').value.trim().toUpperCase();
        const room = document.getElementById('modalStudentRoom').value.trim();
        const errorMsg = document.getElementById('editStudentErrorMsg');
        errorMsg.innerText = "";
        if (!VALID_ROMBELS.includes(newClass)) return errorMsg.innerText = "Kelas tidak valid.";

        const originalStudent = studentCache.find(s => s.key === currentStudentKey);
        if (!originalStudent) return errorMsg.innerText = "Data siswa asli tidak ditemukan.";

        loadingOverlay.style.display = 'flex';
        try {
            const updates = { [`${J.siswa(originalStudent.id)}/rombel`]: newClass, [`${J.siswa(originalStudent.id)}/room`]: padRoomNumber(room) };
            pembaruanRombel(updates, studentCache.map(s => s.key === currentStudentKey ? { ...s, class: newClass } : s));
            await update(ref(db), updates);
            showNotification('Data siswa diperbarui.');
            closeEditStudentModal();
        }
        catch (error) { errorMsg.innerText = "Gagal: " + error.message; } finally { loadingOverlay.style.display = 'none'; }
    };

    window.openDeleteStudentConfirmModal = (key) => {
        deleteStudentKey = key;
        document.getElementById('deleteStudentConfirmModal').style.display = 'flex';
    };

    window.confirmDeleteStudent = async () => {
        if (!deleteStudentKey) return;
        loadingOverlay.style.display = 'flex';
        try {
            const updates = { [J.siswa(deleteStudentKey)]: null };
            pembaruanRombel(updates, studentCache.filter(s => s.key !== deleteStudentKey));
            await update(ref(db), updates);
            showNotification('Siswa berhasil dihapus.');
        }
        catch (error) { showNotification("Gagal: " + error.message, true); } finally { loadingOverlay.style.display = 'none'; closeDeleteStudentConfirmModal(); }
    };

    function showImportResult(importedCount, skippedCount, details) {
        document.getElementById('importResultSummary').innerHTML = `Berhasil: <b style="color:green;">${importedCount}</b>, Gagal: <b style="color:red;">${skippedCount}</b>`;
        const detailsList = document.getElementById('importResultDetails');
        detailsList.innerHTML = details.length > 0 ? details.map(d => `<li style="color:red;">${escapeHtml(d)}</li>`).join('') : "<li>Tidak ada detail kesalahan.</li>";
        document.getElementById('importResultModal').style.display = 'flex';
    }

    window.closeEmptyStudentModal = () => { document.getElementById('emptyStudentsModal').style.display = 'none'; };
    window.closeEmptyStudentsModal = window.closeEmptyStudentModal;

    window.processCsvFile = async () => {
        if (isImporting) return;
        const file = document.getElementById('csvFileInput').files[0];
        const errorEl = document.getElementById('importFileError');
        errorEl.innerText = '';
        if (!file) return errorEl.innerText = 'Pilih file CSV.';
        if (!file.name.toLowerCase().endsWith('.csv')) return errorEl.innerText = 'File harus berformat CSV.';

        isImporting = true;
        loadingOverlay.style.display = 'flex';
        const reader = new FileReader();
        reader.onload = async (e) => {
            const lines = e.target.result.replace(/^\uFEFF/, '').split('\n').filter(line => line.trim());
            let imported = 0, skipped = 0;
            const errors = [];
            const updates = {};
            const sudahAda = new Set(studentCache.map(s => s.id));
            const siswaAkhir = [...studentCache];

            if (lines.length <= 1) errors.push("File CSV kosong atau hanya header.");
            let delimiter = ',';
            if (lines.length > 0 && lines[0].includes(';')) { delimiter = ';'; }
            for (let i = 1; i < lines.length; i++) {
                const parts = lines[i].replace(/\r$/, '').split(delimiter).map(p => p.trim());
                if (parts.length !== 4) { skipped++; errors.push(`Baris ${i + 1}: Format kolom salah.`); continue; }
                const [nis, name, sClass, room] = parts;
                if (!POLA_NIS.test(nis) || !name || !VALID_ROMBELS.includes(sClass.toUpperCase())) { skipped++; errors.push(`Baris ${i + 1}: Data tidak valid.`); continue; }
                if (sudahAda.has(nis)) { skipped++; errors.push(`Baris ${i + 1}: NIS ${nis} sudah ada.`); continue; }
                sudahAda.add(nis);

                const kelasSiswa = sClass.toUpperCase();
                updates[J.siswa(nis)] = dataSiswaBaru(nis, name.toUpperCase().replace(/'/g, ''), kelasSiswa, padRoomNumber(room));
                siswaAkhir.push({ class: kelasSiswa });
                imported++;
            }
            try {
                if (imported > 0) {
                    pembaruanRombel(updates, siswaAkhir);
                    await update(ref(db), updates);
                }
                showNotification(`${imported} siswa berhasil diimpor!`);
            } catch (err) { errors.push(`Firebase Error: ${err.message}`); }
            isImporting = false;
            loadingOverlay.style.display = 'none';
            closeImportStudentModal();
            showImportResult(imported, skipped, errors);
        };
        reader.readAsText(file);
    };

    window.openEmptyStudentsModal = () => { document.getElementById('emptyStudentsPassword').value = ''; document.getElementById('emptyStudentsPasswordError').innerText = ''; document.getElementById('emptyStudentsModal').style.display = 'flex'; };

    window.confirmEmptyStudents = async () => {
        const password = document.getElementById('emptyStudentsPassword').value;
        await reauthenticateAndExecute(password, 'emptyStudentsPasswordError', async () => {
            await update(ref(db), { siswa: null, rombel: null, status_akses: null, selesai: null, jawaban: null, nilai: null });
            showNotification('Semua data peserta berhasil dikosongkan!');
            closeEmptyStudentModal();
        });
    };

    window.promptEmptyTokens = () => {
        document.getElementById('adminPasswordConfirmation').value = '';
        document.getElementById('adminPasswordConfirmationError').innerText = '';
        document.getElementById('emptyTokensModal').style.display = 'flex';
    };

    window.closeEmptyTokensModal = () => {
        document.getElementById('emptyTokensModal').style.display = 'none';
    };

    window.confirmEmptyTokens = async () => {
        const password = document.getElementById('adminPasswordConfirmation').value;
        await reauthenticateAndExecute(password, 'adminPasswordConfirmationError', async () => {
            loadingOverlay.style.display = 'flex';
            try {
                await update(ref(db), { token: null, status_akses: null, selesai: null, jawaban: null, nilai: null });
                showNotification('Semua token dan data ujian berhasil dihapus!');
                closeEmptyTokensModal();
            } catch (e) {
                showNotification('Gagal: ' + e.message, true);
            } finally {
                loadingOverlay.style.display = 'none';
            }
        });
    };

    async function reauthenticateAndExecute(password, errorElementId, actionFunction) {
        const user = auth.currentUser;
        const errorElement = document.getElementById(errorElementId);
        errorElement.innerText = '';
        if (!user || !user.email) return errorElement.innerText = 'Sesi tidak valid. Silakan login ulang.';
        if (!password) return errorElement.innerText = 'Password diperlukan.';

        loadingOverlay.style.display = 'flex';
        try {
            await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
        } catch (error) {
            errorElement.innerText = 'Password salah. Verifikasi gagal.';
            loadingOverlay.style.display = 'none';
            return;
        }
        try {
            await actionFunction();
        } catch (error) {
            errorElement.innerText = 'Gagal: ' + error.message;
        } finally { loadingOverlay.style.display = 'none'; }
    }

    window.confirmBulkEditStudent = async () => {
        const newClassRaw = document.getElementById('bulkEditClass').value.trim().toUpperCase();
        const newRoomRaw = document.getElementById('bulkEditRoom').value.trim();

        if (!newClassRaw && !newRoomRaw) {
            showNotification('Tidak ada data yang diisi untuk diubah.', true);
            return;
        }
        if (newClassRaw && !VALID_ROMBELS.includes(newClassRaw)) {
            showNotification('Kelas tidak valid.', true);
            return;
        }

        loadingOverlay.style.display = 'flex';
        try {
            const updates = {};
            const siswaAkhir = studentCache.map(s => {
                if (!selectedManagementKeys.has(s.key)) return s;
                if (newClassRaw) updates[`${J.siswa(s.id)}/rombel`] = newClassRaw;
                if (newRoomRaw) updates[`${J.siswa(s.id)}/room`] = padRoomNumber(newRoomRaw);
                return { ...s, class: newClassRaw || s.class };
            });
            pembaruanRombel(updates, siswaAkhir);
            await update(ref(db), updates);

            showNotification(`Berhasil mengedit ${selectedManagementKeys.size} peserta.`);
            closeBulkEditStudentModal();
            clearManagementSelection();
        } catch (e) {
            showNotification("Gagal edit massal: " + e.message, true);
        } finally {
            loadingOverlay.style.display = 'none';
        }
    };

    window.confirmBulkDeleteStudent = async () => {
        loadingOverlay.style.display = 'flex';
        try {
            const updates = {};
            selectedManagementKeys.forEach(key => { updates[J.siswa(key)] = null; });
            pembaruanRombel(updates, studentCache.filter(s => !selectedManagementKeys.has(s.key)));
            await update(ref(db), updates);
            showNotification(`Berhasil menghapus ${selectedManagementKeys.size} peserta.`);
            closeBulkDeleteStudentModal();
            clearManagementSelection();
        } catch (e) {
            showNotification("Gagal hapus massal: " + e.message, true);
        } finally {
            loadingOverlay.style.display = 'none';
        }
    };

    const POLA_KODE_TOKEN = /^[A-Z0-9]{3,12}$/;

    function formatWaktuLokal(tanggal) {
        const pad = (n) => String(n).padStart(2, '0');
        return `${tanggal.getFullYear()}-${pad(tanggal.getMonth() + 1)}-${pad(tanggal.getDate())}T${pad(tanggal.getHours())}:${pad(tanggal.getMinutes())}`;
    }

    function generateTokenFormHTML(type, uid) {
        const isEdit = type === 'edit';
        const title = isEdit ? 'Edit Token' : 'Tambah Token';
        const submitText = isEdit ? 'Simpan' : 'Tambah Token';

        let bottomButtonsHtml = '';
        if (isEdit) {
            bottomButtonsHtml = `<button type="submit" onclick="submitSpecificTokenForm(event, '${type}', '${uid}')">${submitText}</button>`;
        } else {
            bottomButtonsHtml = `
                <button type="submit" onclick="submitSpecificTokenForm(event, '${type}', '${uid}')">${submitText}</button>
                <button type="button" onclick="duplicateTokenForm('${type}', '${uid}')" class="cancel-button"><i class="fas fa-copy"></i> Duplikat Token</button>
            `;
        }

        return `
            <button type="button" class="modal-close-btn" onclick="closeSpecificTokenForm('${type}', '${uid}')" title="Tutup Modal" style="position: absolute; top: 30px; right: 30px; font-size: 1.5em;"><i class="fas fa-times"></i></button>
            <h4>${title}</h4>
            <form id="form_${uid}" data-type="${type}">
                <label for="tahunAjaran_${uid}">Tahun Ajaran</label>
                <select id="tahunAjaran_${uid}" required ${isEdit ? 'disabled' : ''}></select>

                <label for="ujianName_${uid}">Topik Ujian</label>
                <select id="ujianName_${uid}" required disabled></select>

                <label for="mapel_${uid}">Mata Pelajaran</label>
                <select id="mapel_${uid}" required disabled></select>

                <div id="bankSoalInfo_${uid}" class="bank-soal-info">${isEdit ? '' : 'Pilih mata pelajaran untuk melihat detail bank soal.'}</div>

                <label for="token_${uid}">Kode Token${isEdit ? ' (tidak dapat diubah)' : ''}</label>
                <input type="text" id="token_${uid}" ${isEdit ? 'disabled style="background-color:#eee; cursor:not-allowed;" title="Salah kode? Hapus token ini lalu buat ulang."' : 'placeholder="Huruf/Angka Kapital, 3-12 karakter" maxlength="12"'} required />

                <label for="startTime_${uid}">Waktu Token Dibuka</label>
                <input type="datetime-local" id="startTime_${uid}" required />

                <label for="durasi_${uid}">Durasi Ujian (Menit)</label>
                <input type="number" id="durasi_${uid}" placeholder="Contoh: 120" required min="1" />

                <p id="errorMsg_${uid}" class="error"></p>
                <div class="modal-buttons">
                    ${bottomButtonsHtml}
                </div>
            </form>
        `;
    }

    window.openAddTokenModal = () => {
        document.getElementById('addTokenModalContainer').innerHTML = '';
        spawnTokenForm('add');
        document.getElementById('addTokenModal').style.display = 'flex';
    };

    window.editTokenConsolidated = (baseToken) => {
        const tokenInfo = Array.from(consolidatedTokensMap.values()).find(t => t.token === unescape(baseToken));
        if (!tokenInfo) return;

        const container = document.getElementById('editTokenModalContainer');
        if (container.children.length >= 3) {
            showNotification('Maksimal 3 form edit yang dapat ditampilkan bersamaan.', true);
            return;
        }

        spawnTokenForm('edit', null, tokenInfo);
        document.getElementById('editModal').style.display = 'flex';
    };

    function spawnTokenForm(type, sourceData = null, tokenInfoContext = null) {
        const containerId = type === 'add' ? 'addTokenModalContainer' : 'editTokenModalContainer';
        const container = document.getElementById(containerId);

        if (container.children.length >= 3) {
            showNotification('Maksimal 3 modal yang dapat ditampilkan bersamaan.', true);
            return;
        }

        const uid = generateRandomKey(6);
        const content = document.createElement('div');
        content.className = 'modal-content';
        content.id = `modal-content-${uid}`;

        if (type === 'edit') {
            editFormContexts.set(uid, tokenInfoContext);
        }

        content.innerHTML = generateTokenFormHTML(type, uid);
        container.appendChild(content);

        const taSel = document.getElementById(`tahunAjaran_${uid}`);
        const ujianSel = document.getElementById(`ujianName_${uid}`);
        const mapelSel = document.getElementById(`mapel_${uid}`);

        taSel.addEventListener('change', () => scopedPopulateDropdowns(uid));
        ujianSel.addEventListener('change', () => scopedPopulateDropdowns(uid));
        mapelSel.addEventListener('change', () => scopedDisplayBankSoal(uid));

        let initialData = sourceData;
        if (type === 'edit' && !sourceData && tokenInfoContext) {
            initialData = {
                ta: tokenInfoContext.tahunAjaran,
                ujian: tokenInfoContext.ujianName,
                mapel: tokenInfoContext.subject,
                token: tokenInfoContext.token,
                startTime: tokenInfoContext.startTime,
                endTime: tokenInfoContext.endTime,
                durationMinutes: tokenInfoContext.durationMinutes
            };
        }

        if (initialData) {
            scopedPopulateDropdowns(uid, initialData.ta, initialData.ujian, initialData.mapel);
            document.getElementById(`token_${uid}`).value = initialData.token || '';
            document.getElementById(`startTime_${uid}`).value = initialData.startTime || '';

            let durasi = initialData.durationMinutes;
            if (!durasi && initialData.startTime && initialData.endTime) {
                durasi = Math.round((new Date(initialData.endTime).getTime() - new Date(initialData.startTime).getTime()) / 60000);
            }
            document.getElementById(`durasi_${uid}`).value = durasi || '';
        } else {
            scopedPopulateDropdowns(uid);
        }
    }

    window.duplicateTokenForm = (type, sourceUid) => {
        const startTime = document.getElementById(`startTime_${sourceUid}`).value;
        const durasi = parseInt(document.getElementById(`durasi_${sourceUid}`).value) || 0;
        let endTime = '';
        if (startTime && durasi) endTime = formatWaktuLokal(new Date(new Date(startTime).getTime() + durasi * 60000));

        const sourceData = {
            ta: document.getElementById(`tahunAjaran_${sourceUid}`).value,
            ujian: document.getElementById(`ujianName_${sourceUid}`).value,
            mapel: document.getElementById(`mapel_${sourceUid}`).value,
            token: '',
            startTime: startTime,
            durationMinutes: durasi,
            endTime: endTime
        };
        spawnTokenForm('add', sourceData);
    };

    window.closeSpecificTokenForm = (type, uid) => {
        const content = document.getElementById(`modal-content-${uid}`);
        if (content) content.remove();

        if (type === 'edit') {
            editFormContexts.delete(uid);
        }

        const containerId = type === 'add' ? 'addTokenModalContainer' : 'editTokenModalContainer';
        const modalId = type === 'add' ? 'addTokenModal' : 'editModal';
        const container = document.getElementById(containerId);

        if (container.children.length === 0) {
            document.getElementById(modalId).style.display = 'none';
        }
    };

    // Pilihan tahun ajaran -> topik -> mapel hanya dari bank soal yang sudah ada.
    function scopedPopulateDropdowns(uid, forcedTa = null, forcedUjian = null, forcedMapel = null) {
        const taSel = document.getElementById(`tahunAjaran_${uid}`);
        const ujianSel = document.getElementById(`ujianName_${uid}`);
        const mapelSel = document.getElementById(`mapel_${uid}`);

        const selectedTa = forcedTa || taSel.value;
        const selectedUjian = forcedUjian || ujianSel.value;
        const selectedMapel = forcedMapel || mapelSel.value;
        const sedangEdit = taSel.disabled && editFormContexts.has(uid);

        const resetSelect = (select, placeholder) => { select.innerHTML = `<option value="" disabled selected>${placeholder}</option>`; select.disabled = true; };
        const isiOpsi = (select, nilaiNilai) => nilaiNilai.forEach(v => { select.innerHTML += `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`; });
        const bank = bsState.bankSoal;

        resetSelect(taSel, '-- Pilih Tahun Ajaran --');
        isiOpsi(taSel, [...new Set(bank.map(b => b.tahunAjaran))].sort().reverse());
        taSel.disabled = sedangEdit || bank.length === 0;
        if (selectedTa && taSel.querySelector(`option[value="${CSS.escape(selectedTa)}"]`)) taSel.value = selectedTa;

        resetSelect(ujianSel, '-- Pilih Topik Ujian --');
        if (taSel.value) {
            isiOpsi(ujianSel, [...new Set(bank.filter(b => b.tahunAjaran === taSel.value).map(b => b.ujian))].sort());
            ujianSel.disabled = sedangEdit;
        }
        if (selectedUjian && ujianSel.querySelector(`option[value="${CSS.escape(selectedUjian)}"]`)) ujianSel.value = selectedUjian;

        resetSelect(mapelSel, '-- Pilih Mata Pelajaran --');
        if (taSel.value && ujianSel.value) {
            isiOpsi(mapelSel, [...new Set(bank.filter(b => b.tahunAjaran === taSel.value && b.ujian === ujianSel.value).map(b => b.mapel))].sort());
            mapelSel.disabled = sedangEdit;
        }
        if (selectedMapel && mapelSel.querySelector(`option[value="${CSS.escape(selectedMapel)}"]`)) mapelSel.value = selectedMapel;

        scopedDisplayBankSoal(uid);
    }

    function cariBankSoal(ta, ujian, mapel) {
        return bsState.bankSoal.find(b => b.tahunAjaran === ta && b.ujian === ujian && b.mapel === mapel);
    }

    function scopedDisplayBankSoal(uid) {
        const ta = document.getElementById(`tahunAjaran_${uid}`).value;
        const ujian = document.getElementById(`ujianName_${uid}`).value;
        const mapel = document.getElementById(`mapel_${uid}`).value;
        const infoDiv = document.getElementById(`bankSoalInfo_${uid}`);

        if (!ta || !ujian || !mapel) { infoDiv.textContent = 'Lengkapi pilihan untuk melihat detail bank soal.'; infoDiv.className = 'bank-soal-info'; return; }

        const b = cariBankSoal(ta, ujian, mapel);
        if (b) {
            infoDiv.innerHTML = `Bank soal ditemukan: <b>${b.jmlSoal} soal</b><br><span style="font-size: 0.9em; color: #555;">(PG: <b>${b.jmlPG}</b> | PG Kompleks: <b>${b.jmlPGK}</b> | B/S: <b>${b.jmlBS}</b>)</span><br>Update: ${b.updateTerakhir}`;
            infoDiv.className = 'bank-soal-info found';
        } else {
            infoDiv.textContent = 'Bank soal tidak ditemukan untuk pilihan ini.';
            infoDiv.className = 'bank-soal-info not-found';
        }
    }

    window.submitSpecificTokenForm = async (e, type, uid) => {
        e.preventDefault();

        const formEl = document.getElementById(`form_${uid}`);
        if (!formEl.checkValidity()) { formEl.reportValidity(); return; }

        const tahunAjaran = document.getElementById(`tahunAjaran_${uid}`).value;
        const ujianName = document.getElementById(`ujianName_${uid}`).value;
        const subject = document.getElementById(`mapel_${uid}`).value;
        const tokenStr = document.getElementById(`token_${uid}`).value.trim().toUpperCase();
        const startTime = document.getElementById(`startTime_${uid}`).value;
        const durationMinutesRaw = document.getElementById(`durasi_${uid}`).value;
        const errorMsg = document.getElementById(`errorMsg_${uid}`);
        errorMsg.innerText = "";

        if (!tahunAjaran || !ujianName || !subject || !tokenStr || !startTime || !durationMinutesRaw) { return errorMsg.innerText = "Semua field harus diisi!"; }

        const durationMinutes = parseInt(durationMinutesRaw, 10);
        if (isNaN(durationMinutes) || durationMinutes <= 0) return errorMsg.innerText = "Durasi harus lebih dari 0 menit!";

        const startTimeObj = new Date(startTime);
        if (isNaN(startTimeObj.getTime())) return errorMsg.innerText = "Waktu dibuka tidak valid!";
        const endTime = formatWaktuLokal(new Date(startTimeObj.getTime() + durationMinutes * 60000));

        if (type === 'add') {
            if (!POLA_KODE_TOKEN.test(tokenStr)) return errorMsg.innerText = "Kode token harus 3-12 karakter huruf/angka (tanpa spasi atau simbol).";
            if (tokenCache.some(item => item.token === tokenStr)) { return errorMsg.innerText = "Kode token sudah dipakai! Gunakan kode lain."; }

            const bank = cariBankSoal(tahunAjaran, ujianName, subject);
            if (!bank) return errorMsg.innerText = "Bank soal untuk pilihan ini tidak ditemukan.";

            loadingOverlay.style.display = 'flex';
            const key = `${tokenStr}_${bank.keyMapel}`;
            const data = { kode: tokenStr, mapel: subject, tahunAjaran, topik: ujianName, jalurSoal: bank.jalur, startTime, endTime, durationMinutes, createdAt: Date.now(), isActive: false, isForceActive: false };
            try {
                await update(ref(db), { [J.token(key)]: data });
                showNotification('Token berhasil ditambahkan.');
                closeSpecificTokenForm('add', uid);
            } catch (err) { errorMsg.innerText = "Gagal menyimpan token: " + err.message; } finally { loadingOverlay.style.display = 'none'; }

        } else if (type === 'edit') {
            const contextInfo = editFormContexts.get(uid);
            if (!contextInfo) return errorMsg.innerText = "Error: Konteks form hilang.";

            loadingOverlay.style.display = 'flex';
            try {
                await update(ref(db, J.token(contextInfo.key)), { startTime, endTime, durationMinutes });
                showNotification('Token berhasil diedit!');
                closeSpecificTokenForm('edit', uid);
            } catch (err) { errorMsg.innerText = "Gagal menyimpan: " + err.message; } finally { loadingOverlay.style.display = 'none'; }
        }
    };

    window.promptToggleForceActive = (token, kelas, isCurrentlyActive) => {
        const consolidatedToken = Array.from(consolidatedTokensMap.values()).find(t => t.token === unescape(token));
        if (!consolidatedToken) return;
        currentConsolidatedTokenInfo = consolidatedToken;
        if (isCurrentlyActive) { document.getElementById('forceInactiveModal').style.display = 'flex'; }
        else { document.getElementById('forceActiveModal').style.display = 'flex'; }
    };

    window.confirmForceActive = async () => {
        if (!currentConsolidatedTokenInfo) return;
        loadingOverlay.style.display = 'flex';
        try {
            await update(ref(db, J.token(currentConsolidatedTokenInfo.key)), { isForceActive: true, isActive: true });
            showNotification('Token diaktifkan secara paksa.');
            manageTokenListeners();
        } catch (error) { showNotification('Gagal mengaktifkan token: ' + error.message, true); } finally { loadingOverlay.style.display = 'none'; closeForceActiveModal(); }
    };

    window.confirmForceInactive = async () => {
        if (!currentConsolidatedTokenInfo) return;
        loadingOverlay.style.display = 'flex';
        try {
            await update(ref(db, J.token(currentConsolidatedTokenInfo.key)), { isForceActive: false });
            showNotification('Mode paksa dinonaktifkan.');
            periksaAndUpdateStatusToken();
            manageTokenListeners();
        } catch (e) { showNotification('Gagal: ' + e.message, true); } finally { loadingOverlay.style.display = 'none'; closeForceInactiveModal(); }
    };

    window.promptDeleteConsolidated = (baseToken) => {
        const token = Array.from(consolidatedTokensMap.values()).find(t => t.token === unescape(baseToken));
        if (!token) return;
        currentConsolidatedTokenInfo = token;
        document.getElementById('deleteModal').style.display = 'flex';
    };

    window.confirmDelete = async () => {
        if (!currentConsolidatedTokenInfo) return;
        loadingOverlay.style.display = 'flex';
        try {
            const k = currentConsolidatedTokenInfo.key;
            await update(ref(db), { [J.token(k)]: null, [`status_akses/${k}`]: null, [`selesai/${k}`]: null, [`jawaban/${k}`]: null, [`nilai/${k}`]: null });
            showNotification('Token dan semua data terkait berhasil dihapus!');
        } catch (err) { showNotification("Gagal menghapus: " + err.message, true); } finally { loadingOverlay.style.display = 'none'; closeDeleteModal(); }
    };

    window.closeAddTokenModal = () => {
        document.getElementById('addTokenModalContainer').innerHTML = '';
        document.getElementById('addTokenModal').style.display = 'none';
    };
    window.closeEditModal = () => {
        document.getElementById('editTokenModalContainer').innerHTML = '';
        editFormContexts.clear();
        document.getElementById('editModal').style.display = 'none';
    };

    window.openExamStatusModal = () => {
        populateExamSelectionDropdowns();
        document.getElementById('examStatusModal').style.display = 'flex';
    };
    window.closeExamStatusModal = () => {
        document.getElementById('examStatusModal').style.display = 'none';
    };

    window.onclick = (event) => {
        if (event.target.classList.contains('modal')) {
            if (event.target.id === 'addTokenModal') window.closeAddTokenModal();
            else if (event.target.id === 'editModal') window.closeEditModal();
            else if (event.target.id === 'examStatusModal') window.closeExamStatusModal();
            else event.target.style.display = 'none';
        }
    };

    window.attachEventListeners = function() {
        document.getElementById('tokenSearchSubject').addEventListener('keyup', renderTokenTable);
        document.getElementById('scoreSearchName').addEventListener('keyup', () => renderScoreTable(1));
        document.getElementById('scoreSearchClass').addEventListener('keyup', () => renderScoreTable(1));

        const studentSearchInput = document.getElementById('studentSearchInput');
        if (studentSearchInput) { studentSearchInput.addEventListener('keyup', () => renderStudentManagementTable(1)); }

        const studentStatusSearchInput = document.getElementById('studentStatusSearchInput');
        if (studentStatusSearchInput) { studentStatusSearchInput.addEventListener('keyup', () => renderStudentStatusTable(1)); }

        document.getElementById('addStudentForm').addEventListener('submit', handleAddStudent);

        const confirmationPasswordInputs = [
            { id: 'bulkActionPassword', action: window.confirmBulkAction },
            { id: 'deleteAnswerPassword', action: window.confirmDeleteAnswer },
            { id: 'emptyStudentsPassword', action: window.confirmEmptyStudents },
            { id: 'adminPasswordConfirmation', action: window.confirmEmptyTokens },
            { id: 'restoreAdminPassword', action: window.checkRestoreAdminPassword }
        ];

        confirmationPasswordInputs.forEach(item => {
            const input = document.getElementById(item.id);
            if (input) {
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); item.action(); }
                });
            }
        });

        document.body.addEventListener('click', function(e) {
            if (e.target.classList.contains('toggle-password')) {
                const input = e.target.previousElementSibling;
                if(input && (input.type === 'password' || input.type === 'text')) {
                    const type = input.getAttribute('type') === 'password' ? 'text' : 'password';
                    input.setAttribute('type', type);
                    e.target.classList.toggle('fa-eye');
                    e.target.classList.toggle('fa-eye-slash');
                }
            }
        });

        const emailInput = document.getElementById('email');
        const passwordInput = document.getElementById('password');
        if (emailInput) { emailInput.addEventListener('keydown', function(e) { if (e.key === 'Enter') { e.preventDefault(); if(passwordInput) passwordInput.focus(); } }); }
        if (passwordInput) { passwordInput.addEventListener('keydown', function(e) { if (e.key === 'Enter') { e.preventDefault(); window.login(); } }); }
    };

    document.addEventListener('DOMContentLoaded', () => {
        itemsPerPageSelect.value = localStorage.getItem(NS + 'selectedItemsPerPage') || '50';
        window.attachEventListeners();
    });

    // Kunci jawaban disimpan di node khusus admin; diambil seperlunya lalu disimpan di memori.
    const kunciCache = {};

    async function ambilKunjab(jalurSoal, paksaBaru = false) {
        if (!jalurSoal) return null;
        if (!paksaBaru && kunciCache[jalurSoal] !== undefined) return kunciCache[jalurSoal];
        const snap = await get(ref(db, `kunci/${jalurSoal}`));
        kunciCache[jalurSoal] = snap.exists() ? (snap.val().kunjab || null) : null;
        return kunciCache[jalurSoal];
    }

    // Menghitung nilai siswa yang sudah selesai. paksaHitungUlang=false: hanya yang nilainya masih kosong.
    // paksaHitungUlang=true: semua nilai dihitung ulang dari jawaban dengan kunci saat ini (rumus tidak berubah).
    async function hitungNilaiToken(token, selesaiVal, nilaiVal, paksaHitungUlang) {
        const targetNis = Object.keys(selesaiVal).filter(nis => selesaiVal[nis] && selesaiVal[nis].isSubmitted && (paksaHitungUlang || nilaiVal[nis] === undefined));
        const hasil = {};
        if (targetNis.length === 0) return hasil;

        const kunjab = await ambilKunjab(token.jalurSoal, paksaHitungUlang);
        if (!kunjab) return hasil;

        const snaps = await Promise.all(targetNis.map(nis => get(ref(db, J.jawaban(token.key, nis)))));
        snaps.forEach((snap, i) => {
            if (!snap.exists()) return;
            const jawaban = snap.val();
            if (!studentAnswersCache[token.key]) studentAnswersCache[token.key] = {};
            studentAnswersCache[token.key][targetNis[i]] = jawaban;
            if (jawaban.answers) hasil[targetNis[i]] = calculateScore(jawaban.answers, kunjab);
        });
        return hasil;
    }

    async function muatNilaiSemuaToken(paksaHitungUlang) {
        const updates = {};
        const hasilToken = await Promise.all(tokenCache.map(async token => {
            try {
                const [selSnap, nilaiSnap] = await Promise.all([get(ref(db, `selesai/${token.key}`)), get(ref(db, `nilai/${token.key}`))]);
                const selesaiVal = selSnap.val() || {};
                const nilaiVal = nilaiSnap.val() || {};
                const nilaiBaru = await hitungNilaiToken(token, selesaiVal, nilaiVal, paksaHitungUlang);
                return { token, selesaiVal, nilaiVal, nilaiBaru };
            } catch (e) {
                console.warn(`Gagal memuat nilai token ${token.token}`, e);
                return null;
            }
        }));

        hasilToken.forEach(res => {
            if (!res) return;
            const gabung = {};
            Object.keys(res.selesaiVal).forEach(nis => {
                gabung[nis] = { ...res.selesaiVal[nis] };
                const nilai = res.nilaiBaru[nis] !== undefined ? res.nilaiBaru[nis] : res.nilaiVal[nis];
                if (nilai !== undefined) gabung[nis].nilai = nilai;
            });
            Object.keys(res.nilaiBaru).forEach(nis => { updates[J.nilai(res.token.key, nis)] = res.nilaiBaru[nis]; });
            submittedExamsCache[res.token.key] = gabung;
        });

        if (Object.keys(updates).length > 0) {
            await update(ref(db), updates);
        }
        return Object.keys(updates).length;
    }

    window.loadScoresForGrade = async () => {
        loadingOverlay.style.display = 'flex';
        try {
            if (tokenCache.length === 0) {
                window.currentScoreGradeFilter = KELAS;
                renderScoreTable(1);
                showNotification('Belum ada data ujian.', false);
                return;
            }
            await muatNilaiSemuaToken(false);
            window.currentScoreGradeFilter = KELAS;
            showNotification('Data nilai berhasil dimuat.', false);
            renderScoreTable(1);
            manageTokenListeners();
        } catch (error) {
            console.error(error);
            showNotification("Gagal memuat nilai: " + error.message, true);
        } finally {
            loadingOverlay.style.display = 'none';
        }
    };

    window.refreshDataNilai = async () => {
        await window.loadScoresForGrade();
    };

    // Dipakai setelah kunci jawaban direvisi: semua nilai dihitung ulang dengan rumus yang sama.
    window.hitungUlangNilai = () => {
        openGenericConfirmModal(
            'Hitung Ulang Nilai',
            'Semua nilai akan dihitung ulang dari jawaban siswa memakai kunci jawaban saat ini. Nilai lama akan ditimpa. Lanjutkan?',
            async () => {
                loadingOverlay.style.display = 'flex';
                try {
                    const jumlah = await muatNilaiSemuaToken(true);
                    window.currentScoreGradeFilter = KELAS;
                    renderScoreTable(1);
                    manageTokenListeners();
                    showNotification(`Selesai. ${jumlah} nilai dihitung ulang.`);
                } catch (error) {
                    console.error(error);
                    showNotification('Gagal menghitung ulang nilai: ' + error.message, true);
                } finally {
                    loadingOverlay.style.display = 'none';
                }
            }
        );
    };

    window.showSection = (sectionId) => {
        document.querySelectorAll('#dashboardContent > .container, #dashboardContent > div > .container').forEach(s => s.style.display = 'none');
        document.getElementById(sectionId).style.display = 'block';

        if (sectionId === 'bankSoalSection') {
            document.getElementById(sectionId).style.display = 'flex';
        }

        document.querySelectorAll('.sidebar-nav button').forEach(b => b.classList.remove('active'));
        const activeBtn = document.querySelector(`.sidebar-nav button[data-section-id="${sectionId}"]`);
        if (activeBtn) activeBtn.classList.add('active');
        if (sectionId === 'bankSoalSection') syncBankSoalSubmenuActive();

        clearSelection();
        clearManagementSelection();

        if (sectionId === 'scoreSection') {
            window.currentScoreGradeFilter = 'ALL';
            resetScoreTable();
        }

        const actionMap = {
            'dashboardSection': updateDashboard,
            'bankSoalSection': () => {},
            'tokenSection': renderTokenTable,
            'rulesSection': () => { updateSetlokasiStatusDisplay(); renderMinDurationSettingsTable(); renderShuffleSettingsTable(); renderBypassTable(); },
            'studentStatusSection': () => renderStudentStatusTable(currentPageStatus),
            'studentSection': () => renderStudentManagementTable(currentPageManagement),
            'scoreSection': () => { }
        };
        actionMap[sectionId]?.();

        if (tokenCache.length > 0) manageTokenListeners();
    };

    window.handleMenuClick = (buttonElement) => {
        const sectionId = buttonElement.dataset.sectionId;
        const action = buttonElement.dataset.action;
        if (action === 'promptLogout') { window.promptLogout(); }
        else if (sectionId) { window.showSection(sectionId); }
    };

    function renderTokenTable() {
        tokenTableBody.innerHTML = '';
        let consolidatedTokens = Array.from(consolidatedTokensMap.values());
        const searchSubject = document.getElementById('tokenSearchSubject').value.trim().toUpperCase();
        if (searchSubject) {
            consolidatedTokens = consolidatedTokens.filter(token => token.subject.toUpperCase().includes(searchSubject));
        }

        consolidatedTokens.sort((a, b) => {
            const timeA = new Date(a.startTime).getTime();
            const timeB = new Date(b.startTime).getTime();
            if (timeA !== timeB) return timeA - timeB;
            const subjectCompare = a.subject.localeCompare(b.subject);
            if (subjectCompare !== 0) return subjectCompare;
            const classA = parseInt(String(a.kelas).match(/\d+/)?.[0] || '0', 10);
            const classB = parseInt(String(b.kelas).match(/\d+/)?.[0] || '0', 10);
            return classA - classB;
        });

        const nowTime = Date.now();

        consolidatedTokens.forEach((data, index) => {
            const row = document.createElement('tr');

            const isExpired = !data.isForceActive && (nowTime >= new Date(data.endTime).getTime());
            if (isExpired) {
                row.classList.add('expired-row');
            }

            const studentsInClass = studentCache.filter(s => getNumericClass(s.class) === getNumericClass(data.kelas));
            let sudahSubmitCount = 0;
            let sudahAksesCount = 0;
            studentsInClass.forEach(student => {
                let hasAccessed = false;
                for (const fbKey of data.firebaseKeys) {
                    if (tokenAccessStatus[fbKey]?.[padStudentId(student.id)]) hasAccessed = true;
                    if (submittedExamsCache[fbKey]?.[padStudentId(student.id)]?.isSubmitted) {
                        sudahSubmitCount++;
                        break;
                    }
                }
                if (hasAccessed) sudahAksesCount++;
            });
            const progresHtml = `Status Submit: <b>${sudahSubmitCount}/${sudahAksesCount}</b><br>Belum Login: <b>${studentsInClass.length - sudahAksesCount}</b>`;
            const isCurrentlyActive = data.isForceActive || data.isActive;
            const statusClass = isCurrentlyActive ? 'on' : 'off';
            const statusText = isCurrentlyActive ? 'ON' : 'OFF';
            const tokenDisplayHtml = `${data.token} <span class="token-status ${statusClass}" onclick="promptToggleForceActive('${escape(data.token)}', '${data.kelas}', ${isCurrentlyActive})">(${statusText})</span>`;

            const ujianTaDisplay = `<div style="white-space: normal; line-height: 1.3;"><b>${escapeHtmlAttributeForJsString(data.ujianName || '-')}</b><br><span style="font-size: 0.85em; color: #7f8c8d;">${escapeHtmlAttributeForJsString(data.tahunAjaran || '-')}</span></div>`;

            row.innerHTML = `
                <td>${index + 1}</td>
                <td class="mapel-cell"><div class="subject-display">${escapeHtmlAttributeForJsString(data.subject)}</div></td>
                <td>${data.kelas}</td>
                <td>${ujianTaDisplay}</td>
                <td>${tokenDisplayHtml}</td>
                <td class="time-cell">${formatDisplayTime(data.startTime)}</td>
                <td class="time-cell">${formatDisplayTime(data.endTime)}</td>
                <td class="duration-cell">${data.durationMinutes ? `${data.durationMinutes} menit` : '-'}</td>
                <td><div style="text-align: left; line-height: 1.5; font-size: 13px;">${progresHtml}</div></td>
                <td>
                    <div class="action-buttons-group">
                        <button class="icon-button edit" onclick="editTokenConsolidated('${escape(data.token)}', '${data.kelas}')" title="Edit Token"><i class="fas fa-edit"></i></button>
                        <button class="icon-button delete" onclick="promptDeleteConsolidated('${escape(data.token)}', '${data.kelas}')" title="Hapus Token"><i class="fas fa-trash-alt"></i></button>
                    </div>
                </td>`;
            tokenTableBody.appendChild(row);
        });
    }

    window.promptResetStudent = (key, id, name, sClass) => { studentKeyForAction = key; studentIdForAction = id; studentNameForAction = unescape(name); studentClassForAction = sClass; document.getElementById('resetStudentNameDisplay').innerText = unescape(name); document.getElementById('resetStudentIdDisplay').innerText = id; document.getElementById('resetStudentModal').style.display = 'flex'; };
    window.promptSubmitAnswer = (key, id, name, sClass) => { studentKeyForAction = key; studentIdForAction = id; studentNameForAction = unescape(name); studentClassForAction = sClass; document.getElementById('submitStudentNameDisplay').innerText = unescape(name); document.getElementById('submitStudentIdDisplay').innerText = id; document.getElementById('submitAnswerModal').style.display = 'flex'; };
    window.promptDeleteAnswer = (key, id, name, sClass) => { studentKeyForAction = key; studentIdForAction = id; studentNameForAction = unescape(name); studentClassForAction = sClass; document.getElementById('deleteAnswerStudentNameDisplay').innerText = unescape(name); document.getElementById('deleteAnswerStudentIdDisplay').innerText = id; document.getElementById('deleteAnswerPassword').value = ''; document.getElementById('deleteAnswerPasswordError').innerText = ''; document.getElementById('deleteAnswerModal').style.display = 'flex'; };

    window.toggleStudentManagementSelection = (key) => {
        if (selectedManagementKeys.has(key)) { selectedManagementKeys.delete(key); } else { selectedManagementKeys.add(key); }
        updateManagementBulkControlVisibility();
        const selectAllCheckbox = document.getElementById('selectAllManagement');
        if (selectAllCheckbox) {
             const studentsForPage = filteredStudentsManagement.slice((currentPageManagement - 1) * selectedItemsPerPage, currentPageManagement * selectedItemsPerPage);
             const allSelected = studentsForPage.length > 0 && studentsForPage.every(s => selectedManagementKeys.has(s.key));
             selectAllCheckbox.checked = allSelected;
        }
    };

    window.toggleSelectAllManagement = (checkbox) => {
        const isChecked = checkbox.checked;
        const studentsForPage = filteredStudentsManagement.slice((currentPageManagement - 1) * selectedItemsPerPage, currentPageManagement * selectedItemsPerPage);
        studentsForPage.forEach(student => {
            if (isChecked) { selectedManagementKeys.add(student.key); } else { selectedManagementKeys.delete(student.key); }
        });
        updateManagementBulkControlVisibility();
        renderStudentManagementTable(currentPageManagement);
    };

    window.clearManagementSelection = () => {
        selectedManagementKeys.clear();
        updateManagementBulkControlVisibility();
        renderStudentManagementTable(currentPageManagement);
    };

    function updateManagementBulkControlVisibility() {
        if (selectedManagementKeys.size > 0) {
            floatingManagementBulkActions.classList.add('visible');
            selectedManagementCountDisplay.innerText = `${selectedManagementKeys.size} Terpilih`;
        } else {
            floatingManagementBulkActions.classList.remove('visible');
        }
    }

    window.renderStudentManagementTable = function(page = 1) {
        currentPageManagement = page;
        localStorage.setItem(NS + 'currentPageManagement', currentPageManagement);
        let studentsToDisplay = [...studentCache].sort((a,b) => {
            const classComparison = a.class.toString().localeCompare(b.class.toString(), undefined, {numeric: true, sensitivity: 'base'});
            if (classComparison !== 0) return classComparison;
            return a.name.toString().localeCompare(b.name.toString(), undefined, {sensitivity: 'base'});
        });

        const searchInput = document.getElementById('studentSearchInput').value.trim().toUpperCase();
        if (searchInput) {
            studentsToDisplay = studentsToDisplay.filter(s => s.id.toUpperCase().includes(searchInput) || s.name.toUpperCase().includes(searchInput) || s.class.toUpperCase().includes(searchInput));
        }

        filteredStudentsManagement = studentsToDisplay;
        const totalPages = Math.ceil(filteredStudentsManagement.length / selectedItemsPerPage);
        const studentsForPage = filteredStudentsManagement.slice((page - 1) * selectedItemsPerPage, page * selectedItemsPerPage);

        studentTableBody.innerHTML = '';

        const allSelected = studentsForPage.length > 0 && studentsForPage.every(s => selectedManagementKeys.has(s.key));
        const selectAllCheckbox = document.getElementById('selectAllManagement');
        if(selectAllCheckbox) selectAllCheckbox.checked = allSelected;
        updateManagementBulkControlVisibility();

        studentsForPage.forEach((student, index) => {
            const row = document.createElement('tr');
            const isChecked = selectedManagementKeys.has(student.key);

            row.innerHTML = `
                <td style="text-align: center;">
                    <div style="display: flex; align-items: center; justify-content: center; gap: 5px;">
                        <input type="checkbox" class="management-checkbox" value="${student.key}" style="margin: 0; width: 16px; height: 16px;" ${isChecked ? 'checked' : ''} onchange="toggleStudentManagementSelection('${student.key}')">
                        <span>${(page - 1) * selectedItemsPerPage + index + 1}</span>
                    </div>
                </td>
                <td>${escapeHtml(student.id)}</td>
                <td>${escapeHtml(student.name)}</td>
                <td>${escapeHtml(student.class)}</td>
                <td>${padRoomNumber(student.room)}</td>
                <td>
                    <div class="action-buttons-group">
                        <button class="icon-button edit" onclick="openEditStudentModal('${student.key}', '${student.firebaseGroup}')" title="Edit Data Siswa"><i class="fas fa-edit"></i></button>
                        <button class="icon-button delete" onclick="openDeleteStudentConfirmModal('${student.key}', '${student.firebaseGroup}')" title="Hapus Siswa"><i class="fas fa-trash-alt"></i></button>
                    </div>
                </td>`;
            studentTableBody.appendChild(row);
        });
        renderPaginationControls(studentPaginationDiv, page, totalPages, 'renderStudentManagementTable');
    }

    window.renderStudentStatusTable = function(page = 1) {
        currentPageStatus = page;
        localStorage.setItem(NS + 'currentPageStatus', currentPageStatus);
        const tokenKeysForDisplay = [];
        let anySelected = false;

        const selectedExamInfoDiv = document.getElementById('selectedExamInfo');
        let infoHtml = '<h4 style="margin: 0 0 8px 0; color: #0d47a1; font-size: 1em;"> <i class="fas fa-info-circle"></i> Filter Ujian Aktif:</h4><div style="display: flex; flex-wrap: wrap; gap: 10px;">';
        let hasInfoToDisplay = false;

        Object.entries(lastSelectedTokens).forEach(([grade, id]) => {
            if (id !== 'DEFAULT') {
                const [token, kelas] = id.split('_');
                const consolidated = Array.from(consolidatedTokensMap.values()).find(t => t.token === token && t.kelas === kelas);
                if (consolidated) {
                    anySelected = true;
                    tokenKeysForDisplay.push(...Array.from(consolidated.firebaseKeys));
                    hasInfoToDisplay = true;
                    infoHtml += `<div style="background: white; padding: 6px 12px; border-radius: 4px; border: 1px solid #bbdefb; font-size: 0.9em; display: flex; align-items: center; gap: 8px; box-shadow: 0 1px 2px rgba(0,0,0,0.05);"><span style="font-weight: bold; color: #1565c0; background-color: #e3f2fd; padding: 2px 6px; border-radius: 3px;">Kelas ${grade}</span><span style="font-weight: 500; color: #333;">${consolidated.subject}</span><span style="color: #7f8c8d; font-size: 0.85em;">•</span><span style="color: #e67e22; font-weight: bold; font-family: monospace; font-size: 1.05em;">${consolidated.token}</span><button onclick="clearExamFilter('${grade}')" style="background: none; border: none; cursor: pointer; color: #ef5350; padding: 2px 0 2px 8px; margin: 0; font-size: 1.1em; display: flex; align-items: center; transition: color 0.2s;" onmouseover="this.style.color='#c62828'" onmouseout="this.style.color='#ef5350'" title="Hapus Filter Kelas ${grade}"><i class="fas fa-times"></i></button></div>`;
                }
            }
        });
        infoHtml += '</div>';

        if (selectedExamInfoDiv) {
            if (hasInfoToDisplay) { selectedExamInfoDiv.innerHTML = infoHtml; selectedExamInfoDiv.style.display = 'block'; }
            else { selectedExamInfoDiv.style.display = 'none'; }
        }

        if (!anySelected) {
            studentStatusInitialMessage.style.display = 'block';
            studentStatusTableContainer.style.display = 'none';
            studentStatusPaginationDiv.innerHTML = '';
            if(floatingBulkActions) floatingBulkActions.classList.remove('visible');
            return;
        }

        studentStatusInitialMessage.style.display = 'none';
        studentStatusTableContainer.style.display = 'block';

        let studentsToDisplay = studentCache.filter(student => {
            const studentGrade = getNumericClass(student.class);
            return tokenCache.some(tc => tokenKeysForDisplay.includes(tc.key) && getNumericClass(tc.kelas) === studentGrade);
        });

        const searchInput = document.getElementById('studentStatusSearchInput').value.trim().toUpperCase();
        if (searchInput) {
            studentsToDisplay = studentsToDisplay.filter(s => s.id.toUpperCase().includes(searchInput) || s.name.toUpperCase().includes(searchInput) || s.class.toUpperCase().includes(searchInput));
        }

        let studentsWithStatus = studentsToDisplay.map(student => {
            const studentIdPadded = padStudentId(student.id);
            let isLoggedInAny = false, isSubmittedAny = false, hasAccessedAny = false;
            let activeFbKey = null, examStartTime = null, durationMinutes = null, lastResetTime = null, lastAccessTimestamp = 0;
            let jumlahDijawab = null, totalSoal = null, lastAnswerSaveTimestamp = 0;

            tokenKeysForDisplay.forEach(fbKey => {
                const token = tokenCache.find(t => t.key === fbKey);
                if (token && getNumericClass(token.kelas) === getNumericClass(student.class)) {
                    const accessData = tokenAccessStatus[fbKey]?.[studentIdPadded];
                    if (submittedExamsCache[fbKey]?.[studentIdPadded]?.isSubmitted) isSubmittedAny = true;
                    if (accessData) {
                        if (accessData.examStartTime) {
                            examStartTime = accessData.examStartTime;
                            durationMinutes = token.durationMinutes;
                            activeFbKey = fbKey;
                        }
                        if (accessData.lastResetTime) lastResetTime = accessData.lastResetTime;
                        if (accessData.isLoggedIn) isLoggedInAny = true;
                        if (accessData.accessCount > 0) hasAccessedAny = true;
                        if (accessData.lastAccessTimestamp) lastAccessTimestamp = Math.max(lastAccessTimestamp, accessData.lastAccessTimestamp);
                        if (accessData.jumlahDijawab !== undefined) jumlahDijawab = accessData.jumlahDijawab;
                        if (accessData.totalSoal !== undefined) totalSoal = accessData.totalSoal;
                        if (accessData.lastAnswerSaveTimestamp) lastAnswerSaveTimestamp = Math.max(lastAnswerSaveTimestamp, accessData.lastAnswerSaveTimestamp);
                    }
                }
            });

            let timeSinceLastPing = 0;
            if (lastAccessTimestamp > 0 && activeFbKey) {
                const trackingKey = `${activeFbKey}_${studentIdPadded}`;
                const localTracker = localHeartbeatTracker[trackingKey];

                if (localTracker) {
                    timeSinceLastPing = Date.now() - localTracker.localTimeReceived;
                } else {
                    timeSinceLastPing = Date.now() - lastAccessTimestamp;
                }

                if ((Date.now() - lastAccessTimestamp) > 300000) {
                    timeSinceLastPing = Date.now() - lastAccessTimestamp;
                }
            }

            let computedStatus = 'Belum Login';
            if (isSubmittedAny) computedStatus = 'Sudah submit';
            else if (isLoggedInAny) {
                if (lastAccessTimestamp > 0 && timeSinceLastPing > 60000) {
                    computedStatus = 'Offline (Keluar aplikasi)';
                } else {
                    computedStatus = 'Sedang mengerjakan';
                }
            }
            else if (hasAccessedAny) computedStatus = 'Belum Login (reset)';

            const stuckMinutes = computeStuckThresholdMinutes(computedStatus, jumlahDijawab, totalSoal, examStartTime, lastAnswerSaveTimestamp);
            const isStuck = !!stuckMinutes;

            return {
                ...student,
                _computedStatus: computedStatus,
                _activeFbKey: activeFbKey,
                _examStartTime: examStartTime,
                _durationMinutes: durationMinutes,
                _lastResetTime: lastResetTime,
                _lastAccessTimestamp: lastAccessTimestamp,
                _timeSinceLastPing: timeSinceLastPing,
                _jumlahDijawab: jumlahDijawab,
                _totalSoal: totalSoal,
                _lastAnswerSaveTimestamp: lastAnswerSaveTimestamp,
                _isStuck: isStuck,
                _stuckMinutes: stuckMinutes
            };
        });

        const statusFilter = document.getElementById('studentStatusFilterStatus').value;
        if (statusFilter !== 'ALL') {
            studentsWithStatus = studentsWithStatus.filter(s => {
                if (statusFilter === 'BELUM_LOGIN') return s._computedStatus === 'Belum Login' || s._computedStatus === 'Belum Login (reset)';
                if (statusFilter === 'SEDANG_MENGERJAKAN') return s._computedStatus === 'Sedang mengerjakan';
                if (statusFilter === 'OFFLINE') return s._computedStatus === 'Offline (Keluar aplikasi)';
                if (statusFilter === 'SUDAH_SUBMIT') return s._computedStatus === 'Sudah submit';
                return true;
            });
        }

        studentsWithStatus.sort((a,b) => {
            const isStuckA = a._isStuck ? 1 : 0;
            const isStuckB = b._isStuck ? 1 : 0;
            if (isStuckA !== isStuckB) return isStuckB - isStuckA;

            const isOfflineA = a._computedStatus === 'Offline (Keluar aplikasi)' ? 1 : 0;
            const isOfflineB = b._computedStatus === 'Offline (Keluar aplikasi)' ? 1 : 0;
            if (isOfflineA !== isOfflineB) return isOfflineB - isOfflineA;

            const classComparison = a.class.toString().localeCompare(b.class.toString(), undefined, {numeric: true, sensitivity: 'base'});
            if (classComparison !== 0) return classComparison;
            return a.name.toString().localeCompare(b.name.toString(), undefined, {sensitivity: 'base'});
        });

        window.filteredStudentsStatus = studentsWithStatus;
        const totalPages = Math.ceil(studentsWithStatus.length / selectedItemsPerPage);
        const studentsForPage = studentsWithStatus.slice((page - 1) * selectedItemsPerPage, page * selectedItemsPerPage);

        const fragment = document.createDocumentFragment();
        const allSelected = studentsForPage.length > 0 && studentsForPage.every(s => selectedStatusKeys.has(s.key));
        const selectAllCheckbox = document.getElementById('selectAllStatus');
        if(selectAllCheckbox) selectAllCheckbox.checked = allSelected;
        updateBulkControlVisibility();

        studentsForPage.forEach((student, index) => {
            const status = student._computedStatus;
            const isChecked = selectedStatusKeys.has(student.key);
            const stateHash = `${status}_${student._examStartTime}_${student._lastResetTime}_${isChecked}_${index}_${student._jumlahDijawab}_${student._totalSoal}_${student._stuckMinutes}`;

            let row = document.getElementById(`status-row-${student.key}`);

            if (row && row.getAttribute('data-state-hash') === stateHash) {

                fragment.appendChild(row);
            } else {
                if (!row) {
                    row = document.createElement('tr');
                    row.id = `status-row-${student.key}`;
                }
                row.setAttribute('data-state-hash', stateHash);

                let currentTimerValue = '--:--:--';
                const existingTimer = row.querySelector('.live-student-timer');
                if (existingTimer && existingTimer.innerText !== '--:--:--') {
                     currentTimerValue = existingTimer.innerText;
                }

                const statusColor = student._isStuck ? '#c0392b' : ({'Sudah submit': '#27ae60', 'Sedang mengerjakan': '#f39c12', 'Offline (Keluar aplikasi)': '#c0392b', 'Belum Login (reset)': '#8e44ad', 'Belum Login': '#e74c3c'}[status] || 'black');
                const statusDisplayText = student._isStuck ? `Lebih ${student._stuckMinutes} menit tidak ada aktivitas (Server Terputus), Perlu dicek!` : status;
                const statusCellHtml = `<td style="color: ${statusColor}; font-weight: bold;" ${student._isStuck ? `title="Status tercatat sistem: ${status}. Tidak ada progres jawaban baru masuk, kemungkinan device siswa terputus dari server."` : ''}>${statusDisplayText}</td>`;

                let sisaWaktuHtml = '<td style="text-align: center; color: #7f8c8d;">-</td>';
                if (status === 'Sudah submit') {
                    sisaWaktuHtml = '<td style="text-align: center; color: #27ae60; font-weight: bold;">Selesai</td>';
                } else if (status === 'Belum Login (reset)' && student._examStartTime && student._durationMinutes && student._lastResetTime) {
                    const targetEndTime = student._examStartTime + (student._durationMinutes * 60 * 1000);
                    const remainingMs = targetEndTime - student._lastResetTime;
                    if (remainingMs > 0) {
                        sisaWaktuHtml = `<td style="text-align: center; color: #f39c12; font-weight: bold;" title="Waktu Dijeda">${formatSecondsToHMS(Math.floor(remainingMs / 1000))} (Jeda)</td>`;
                    } else {
                        sisaWaktuHtml = `<td style="text-align: center; color: #e74c3c; font-weight: bold;">00:00:00</td>`;
                    }
                } else if ((status === 'Sedang mengerjakan' || status === 'Offline (Keluar aplikasi)') && student._examStartTime && student._durationMinutes) {
                    const targetEndTime = student._examStartTime + (student._durationMinutes * 60 * 1000);
                    sisaWaktuHtml = `<td style="text-align: center;"><span class="live-student-timer" data-endtime="${targetEndTime}" data-student-id="${student.id}" data-class="${student.class}" data-token-key="${student._activeFbKey}" style="font-family: monospace; font-size: 1.1em; font-weight: bold; color: ${status === 'Offline (Keluar aplikasi)' ? '#c0392b' : '#d35400'};">${currentTimerValue}</span></td>`;
                }

                const isWorking = status === 'Sedang mengerjakan' || status === 'Offline (Keluar aplikasi)';
                const isSubmitted = status === 'Sudah submit';
                const isResetStatus = status === 'Belum Login (reset)';
                const resetDisabled = !isWorking;
                const submitDisabled = !(isWorking || isResetStatus);
                const deleteDisabled = !isSubmitted;
                const actionButtonsHtml = `<button class="icon-button reset" onclick="promptResetStudent('${student.key}', '${student.id}', '${escape(student.name)}', '${student.class}')" title="Reset Status Login" ${resetDisabled ? 'disabled' : ''}><i class="fas fa-redo"></i></button><button class="icon-button submit" onclick="promptSubmitAnswer('${student.key}', '${student.id}', '${escape(student.name)}', '${student.class}')" title="Kirim Jawaban Manual" ${submitDisabled ? 'disabled' : ''}><i class="fas fa-paper-plane"></i></button><button class="icon-button erase" onclick="promptDeleteAnswer('${student.key}', '${student.id}', '${escape(student.name)}', '${student.class}')" title="Hapus Jawaban" ${deleteDisabled ? 'disabled' : ''}><i class="fas fa-eraser"></i></button>`;

                let progresHtml = '<td style="text-align: center; color: #bdc3c7;">-</td>';
                const stuckBadge = student._isStuck ? ` <i class="fas fa-triangle-exclamation" style="color:#c0392b;" title="Lebih ${student._stuckMinutes} menit tidak ada aktivitas. Cek koneksi/device siswa ini."></i>` : '';
                if (isSubmitted) {
                    progresHtml = '<td style="text-align: center; color: #27ae60;">Terkirim</td>';
                } else if (isWorking) {
                    const jd = student._jumlahDijawab;
                    const ts = student._totalSoal;
                    if (jd !== null && jd !== undefined && ts) {
                        const progresColor = jd <= 0 ? '#e74c3c' : (jd >= ts ? '#27ae60' : '#f39c12');
                        progresHtml = `<td style="text-align: center; font-weight: bold; color: ${progresColor};">${jd}/${ts}${stuckBadge}</td>`;
                    } else {

                        progresHtml = `<td style="text-align: center; font-weight: bold; color: #e74c3c;" title="Belum ada data progres masuk dari device siswa">-/-${stuckBadge}</td>`;
                    }
                }

                row.innerHTML = `<td style="text-align: center;"><div style="display: flex; align-items: center; justify-content: center; gap: 5px;"><input type="checkbox" class="status-checkbox" value="${student.key}" style="margin: 0; width: 16px; height: 16px;" ${isChecked ? 'checked' : ''} onchange="toggleStudentStatusSelection('${student.key}')"><span>${(page - 1) * selectedItemsPerPage + index + 1}</span></div></td><td>${escapeHtml(student.id)}</td><td>${escapeHtml(student.name)}</td><td>${escapeHtml(student.class)}</td><td>${padRoomNumber(student.room)}</td>${statusCellHtml}${sisaWaktuHtml}${progresHtml}<td><div class="action-buttons-group">${actionButtonsHtml}</div></td>`;
                fragment.appendChild(row);
            }
        });

        studentStatusTableBody.innerHTML = '';
        studentStatusTableBody.appendChild(fragment);
        renderPaginationControls(studentStatusPaginationDiv, page, totalPages, 'renderStudentStatusTable');
    }

    window.toggleStudentStatusSelection = (key) => {
        if (selectedStatusKeys.has(key)) { selectedStatusKeys.delete(key); } else { selectedStatusKeys.add(key); }
        updateBulkControlVisibility();
        const selectAllCheckbox = document.getElementById('selectAllStatus');
        if (selectAllCheckbox) {
             const studentsForPage = filteredStudentsStatus.slice((currentPageStatus - 1) * selectedItemsPerPage, currentPageStatus * selectedItemsPerPage);
             const allSelected = studentsForPage.length > 0 && studentsForPage.every(s => selectedStatusKeys.has(s.key));
             selectAllCheckbox.checked = allSelected;
        }
    };

    window.clearExamFilter = (grade) => {
        lastSelectedTokens[grade] = 'DEFAULT';
        localStorage.setItem(NS + 'lastSelectedTokens', JSON.stringify(lastSelectedTokens));
        const dropdown = document.getElementById(`grade${grade}TokenSelect`);
        if (dropdown) dropdown.value = 'DEFAULT';
        renderStudentStatusTable(1);
        manageTokenListeners();
    };

    window.toggleSelectAllStatus = (checkbox) => {
        const isChecked = checkbox.checked;
        const studentsForPage = filteredStudentsStatus.slice((currentPageStatus - 1) * selectedItemsPerPage, currentPageStatus * selectedItemsPerPage);
        studentsForPage.forEach(student => {
            if (isChecked) { selectedStatusKeys.add(student.key); } else { selectedStatusKeys.delete(student.key); }
        });
        updateBulkControlVisibility();
        renderStudentStatusTable(currentPageStatus);
    };

    window.clearSelection = () => {
        selectedStatusKeys.clear();
        updateBulkControlVisibility();
        renderStudentStatusTable(currentPageStatus);
    };

    function updateBulkControlVisibility() {
        if (selectedStatusKeys.size > 0) { floatingBulkActions.classList.add('visible'); selectedCountDisplay.innerText = `${selectedStatusKeys.size} Terpilih`; }
        else { floatingBulkActions.classList.remove('visible'); }
    }

    window.initiateBulkReset = () => { prepareBulkAction('RESET'); };
    window.initiateBulkSubmit = () => { prepareBulkAction('SUBMIT'); };
    window.initiateBulkDelete = () => { prepareBulkAction('DELETE'); };

    function prepareBulkAction(actionType) {
        pendingBulkActionType = actionType;
        pendingBulkActionStudents = [];
        const tokenKeysForDisplay = [];
        Object.values(lastSelectedTokens).forEach(id => {
            if (id !== 'DEFAULT') {
                const [token, kelas] = id.split('_');
                const consolidated = Array.from(consolidatedTokensMap.values()).find(t => t.token === token && t.kelas === kelas);
                if (consolidated) tokenKeysForDisplay.push(...Array.from(consolidated.firebaseKeys));
            }
        });

        selectedStatusKeys.forEach(studentKey => {
            const student = studentCache.find(s => s.key === studentKey);
            if (!student) return;
            let status = 'Belum Login';
            const studentIdPadded = padStudentId(student.id);
            let isLoggedInAny = false, isSubmittedAny = false, hasAccessedAny = false;
            let lastAccessTimestamp = 0;
            let activeFbKeyBulk = null;

            tokenKeysForDisplay.forEach(fbKey => {
                const token = tokenCache.find(t => t.key === fbKey);
                if(token && getNumericClass(token.kelas) === getNumericClass(student.class)) {
                    const accessData = tokenAccessStatus[fbKey]?.[studentIdPadded];
                    if (submittedExamsCache[fbKey]?.[studentIdPadded]?.isSubmitted) isSubmittedAny = true;
                    if (accessData) {
                        activeFbKeyBulk = fbKey;
                        if (accessData.isLoggedIn) isLoggedInAny = true;
                        if (accessData.accessCount > 0) hasAccessedAny = true;
                        if (accessData.lastAccessTimestamp) lastAccessTimestamp = Math.max(lastAccessTimestamp, accessData.lastAccessTimestamp);
                    }
                }
            });

            let timeSinceLastPing = 0;
            if (lastAccessTimestamp > 0 && activeFbKeyBulk) {
                 const trackingKey = `${activeFbKeyBulk}_${studentIdPadded}`;
                 const localTracker = localHeartbeatTracker[trackingKey];
                 if (localTracker) timeSinceLastPing = Date.now() - localTracker.localTimeReceived;
                 else timeSinceLastPing = Date.now() - lastAccessTimestamp;
                 if ((Date.now() - lastAccessTimestamp) > 300000) timeSinceLastPing = Date.now() - lastAccessTimestamp;
            }

            if (isSubmittedAny) status = 'Sudah submit';
            else if (isLoggedInAny) {
                if (lastAccessTimestamp > 0 && timeSinceLastPing > 60000) status = 'Offline (Keluar aplikasi)';
                else status = 'Sedang mengerjakan';
            }
            else if (hasAccessedAny) status = 'Belum Login (reset)';

            let isValid = false;
            if (actionType === 'RESET') { if (status === 'Sedang mengerjakan' || status === 'Offline (Keluar aplikasi)') isValid = true; }
            else if (actionType === 'SUBMIT') { if (status === 'Sedang mengerjakan' || status === 'Belum Login (reset)' || status === 'Offline (Keluar aplikasi)') isValid = true; }
            else if (actionType === 'DELETE') { if (status === 'Sudah submit') isValid = true; }
            if (isValid) { pendingBulkActionStudents.push({ student: student, status: status }); }
        });

        if (pendingBulkActionStudents.length === 0) {
            let requiredStatusMsg = '';
            if (actionType === 'RESET') requiredStatusMsg = "'Sedang mengerjakan'";
            if (actionType === 'SUBMIT') requiredStatusMsg = "'Sedang mengerjakan' atau 'Belum Login (reset)'";
            if (actionType === 'DELETE') requiredStatusMsg = "'Sudah submit'";
            showNotification(`Tidak ada siswa terpilih yang memenuhi syarat (Status harus: ${requiredStatusMsg}).`, true);
            return;
        }

        let title = ''; let statusColor = '';
        if (actionType === 'RESET') { title = 'Reset Login Massal'; statusColor = '#f39c12'; }
        else if (actionType === 'SUBMIT') { title = 'Kirim Jawaban Massal'; statusColor = '#27ae60'; }
        else { title = 'Hapus Jawaban Massal'; statusColor = '#e74c3c'; }

        document.getElementById('bulkActionTitle').innerText = title;
        document.getElementById('bulkActionMessage').innerHTML = `Anda akan melakukan <b>${title}</b>. <br>Dari <b>${selectedStatusKeys.size}</b> siswa yang dipilih, hanya <b>${pendingBulkActionStudents.length}</b> siswa yang memenuhi syarat.`;
        const tbody = document.getElementById('bulkActionTableBody');
        tbody.innerHTML = '';
        pendingBulkActionStudents.forEach(item => {
            const row = document.createElement('tr');
            row.innerHTML = `<td>${escapeHtml(item.student.id)}</td><td>${escapeHtml(item.student.name)}</td><td>${escapeHtml(item.student.class)}</td><td style="color: ${statusColor}; font-weight: bold;">${item.status}</td>`;
            tbody.appendChild(row);
        });

        const passwordContainer = document.getElementById('bulkActionPasswordContainer');
        const passwordInput = document.getElementById('bulkActionPassword');
        const passwordError = document.getElementById('bulkActionPasswordError');
        passwordInput.value = ''; passwordError.innerText = '';
        if (actionType === 'DELETE') { passwordContainer.style.display = 'block'; } else { passwordContainer.style.display = 'none'; }
        document.getElementById('bulkActionModal').style.display = 'flex';
    }

    window.closeBulkActionModal = () => { document.getElementById('bulkActionModal').style.display = 'none'; pendingBulkActionType = null; pendingBulkActionStudents = []; document.getElementById('bulkActionPasswordContainer').style.display = 'none'; };

    function renderPaginationControls(container, currentPage, totalPages, renderFunction) {
        container.innerHTML = '';
        if (totalPages <= 1) return;
        const prevButton = document.createElement('button');
        prevButton.innerText = 'Sebelumnya';
        prevButton.disabled = currentPage === 1;
        prevButton.onclick = () => window[renderFunction](currentPage - 1);
        container.appendChild(prevButton);
        container.appendChild(document.createElement('span')).innerText = `Halaman ${currentPage} dari ${totalPages}`;
        const nextButton = document.createElement('button');
        nextButton.innerText = 'Berikutnya';
        nextButton.disabled = currentPage === totalPages;
        nextButton.onclick = () => window[renderFunction](currentPage + 1);
        container.appendChild(nextButton);
    }

    window.updateItemsPerPage = (value) => {
        selectedItemsPerPage = parseInt(value, 10);
        localStorage.setItem(NS + 'selectedItemsPerPage', selectedItemsPerPage);
        renderStudentManagementTable(1);
        renderStudentStatusTable(1);
        renderScoreTable(1);
    };

    window.openBulkEditStudentModal = () => {
        document.getElementById('bulkEditCount').innerText = selectedManagementKeys.size;
        document.getElementById('bulkEditClass').value = '';
        document.getElementById('bulkEditRoom').value = '';
        document.getElementById('bulkEditStudentModal').style.display = 'flex';
    };

    window.closeBulkEditStudentModal = () => {
        document.getElementById('bulkEditStudentModal').style.display = 'none';
    };

    window.openBulkDeleteStudentModal = () => {
        document.getElementById('bulkDeleteCount').innerText = selectedManagementKeys.size;
        document.getElementById('bulkDeleteStudentModal').style.display = 'flex';
    };

    window.closeBulkDeleteStudentModal = () => {
        document.getElementById('bulkDeleteStudentModal').style.display = 'none';
    };

    function periksaAndUpdateStatusToken() {
        const now = new Date();
        let statusChanged = false;
        tokenCache.forEach(token => {
            const newIsActive = token.isForceActive || (now >= new Date(token.startTime) && now < new Date(token.endTime));
            if (token.isActive !== newIsActive) {
                update(ref(db, J.token(token.key)), { isActive: newIsActive });
                statusChanged = true;
            }
        });
        if (statusChanged) manageTokenListeners();
    }

    function loadSetlokasiSettings() { return new Promise(r => onValue(ref(db, 'pengaturan/lokasi'), s => { const val = s.val() || {}; isLocationEnabledAdmin = val.isLocationEnabled || false; allowedRadiusMeterAdmin = (val.allowedRadiusKm || 0.075) * 1000; currentLocationKeyAdmin = val.currentKey || ''; keyLastGeneratedAdmin = val.keyLastGenerated || 0; if (isLocationEnabledAdmin && Date.now() - keyLastGeneratedAdmin > FIFTEEN_MINUTES_IN_MS) update(ref(db, 'pengaturan/lokasi'), { currentKey: generateRandomKey(5), keyLastGenerated: Date.now() }); r(); }, { onlyOnce: true })); }

    function loadMinDurationSettings() { return new Promise(r => onValue(ref(db, 'pengaturan/durasi_minimal'), s => { const val = s.val() || {}; isMinDurationEnabledAdmin = val.isMinDurationEnabled || false; minSubmitDurationSecondsAdmin = val.minDurationSeconds || 1800; r(); }, { onlyOnce: true })); }

    function loadShuffleSettings() { return new Promise(r => onValue(ref(db, 'pengaturan/acak'), s => { shuffleSettingsCache = s.val() || { soal: true, pilgan: true }; r(); }, { onlyOnce: true })); }

    function loadBypassSetting() { return new Promise(r => onValue(ref(db, 'pengaturan/bypass'), s => { bypassCodeAdmin = s.exists() ? String(s.val() || '') : ''; r(); }, { onlyOnce: true })); }

    function renderShuffleSettingsTable() { shuffleSettingsTableBody.innerHTML = `<tr><td>Acak Urutan Soal</td><td style="color:${shuffleSettingsCache.soal ? 'green' : 'red'};font-weight:bold;">${shuffleSettingsCache.soal ? 'ON' : 'OFF'}</td><td><label class="switch"><input type="checkbox" onchange="toggleShuffleSetting('soal')" ${shuffleSettingsCache.soal ? 'checked' : ''}><span class="slider"></span></label></td></tr><tr><td>Acak Urutan Pilihan Ganda</td><td style="color:${shuffleSettingsCache.pilgan ? 'green' : 'red'};font-weight:bold;">${shuffleSettingsCache.pilgan ? 'ON' : 'OFF'}</td><td><label class="switch"><input type="checkbox" onchange="toggleShuffleSetting('pilgan')" ${shuffleSettingsCache.pilgan ? 'checked' : ''}><span class="slider"></span></label></td></tr>`; }

    window.toggleShuffleSetting = async (setting) => {
        const newValue = !shuffleSettingsCache[setting];
        loadingOverlay.style.display = 'flex';
        try {
            await update(ref(db, 'pengaturan/acak'), { [setting]: newValue });
            showNotification(`Pengaturan '${setting}' berhasil diperbarui.`);
            await loadShuffleSettings();
            renderShuffleSettingsTable();
        } catch (error) { showNotification(`Gagal memperbarui pengaturan: ${error.message}`, true); } finally { loadingOverlay.style.display = 'none'; }
    };

    function updateSetlokasiStatusDisplay() { const statusText = isLocationEnabledAdmin ? 'ON' : 'OFF'; const statusColor = isLocationEnabledAdmin ? 'green' : 'red'; locationSettingsTableBody.innerHTML = `<tr><td>${currentLocationKeyAdmin}</td><td>${defaultLocationCoordinate}</td><td>${allowedRadiusMeterAdmin}m</td><td style="color:${statusColor};font-weight:bold;">${statusText}</td><td><button class="icon-button edit" onclick="openSetlokasiModal()"><i class="fas fa-edit"></i></button></td></tr>`; }
    function renderMinDurationSettingsTable() { const statusText = isMinDurationEnabledAdmin ? 'ON' : 'OFF'; const statusColor = isMinDurationEnabledAdmin ? 'green' : 'red'; const displayString = `${formatSecondsToHMS(minSubmitDurationSecondsAdmin)} (${minSubmitDurationSecondsAdmin / 60} menit)`; minDurationSettingsTableBody.innerHTML = `<tr><td>${displayString}</td><td style="color:${statusColor};font-weight:bold;">${statusText}</td><td><button class="icon-button edit" onclick="openSetMinDurationModal()"><i class="fas fa-edit"></i></button></td></tr>`; }

    function tautanUjianDenganBypass() {
        if (!bypassCodeAdmin) return '';
        const dasar = new URL('../ujian/', window.location.href).href;
        return `${dasar}?bypass=${encodeURIComponent(bypassCodeAdmin)}`;
    }

    function renderBypassTable() {
        const tautan = tautanUjianDenganBypass();
        document.getElementById('bypassSettingsTableBody').innerHTML = `<tr><td>${bypassCodeAdmin ? escapeHtml(bypassCodeAdmin) : '<i style="color:#e74c3c;">Belum diatur (siswa tidak bisa masuk)</i>'}</td><td style="white-space:normal; word-break:break-all; font-size:0.85em;">${tautan ? escapeHtml(tautan) : '-'}</td><td><button class="icon-button edit" onclick="openBypassModal()" title="Ubah kode"><i class="fas fa-edit"></i></button>${tautan ? ' <button class="icon-button" onclick="copyBypassLink()" title="Salin tautan"><i class="fas fa-copy"></i></button>' : ''}</td></tr>`;
    }

    window.openBypassModal = () => { document.getElementById('bypassCodeInput').value = bypassCodeAdmin; document.getElementById('bypassErrorMsg').innerText = ''; document.getElementById('bypassModal').style.display = 'flex'; };
    window.closeBypassModal = () => document.getElementById('bypassModal').style.display = 'none';
    window.simpanBypass = async () => {
        const kode = document.getElementById('bypassCodeInput').value.trim();
        const err = document.getElementById('bypassErrorMsg');
        if (!/^[A-Za-z0-9_-]{4,40}$/.test(kode)) { err.innerText = 'Kode 4-40 karakter: huruf, angka, - atau _ (tanpa spasi).'; return; }
        try {
            await set(ref(db, 'pengaturan/bypass'), kode);
            showNotification('Kode bypass disimpan.');
            closeBypassModal();
            await loadBypassSetting();
            renderBypassTable();
        } catch (e) { err.innerText = 'Gagal: ' + e.message; }
    };
    window.copyBypassLink = async () => {
        try { await navigator.clipboard.writeText(tautanUjianDenganBypass()); showNotification('Tautan disalin.'); }
        catch (e) { showNotification('Gagal menyalin. Salin manual dari tabel.', true); }
    };

    window.openSetlokasiModal = () => document.getElementById('setlokasiModal').style.display = 'flex';
    window.closeSetlokasiModal = () => document.getElementById('setlokasiModal').style.display = 'none';
    window.openGantiRadiusModal = () => { document.getElementById('gantiRadiusModal').style.display = 'flex'; document.getElementById('radiusMeter').value = allowedRadiusMeterAdmin; closeSetlokasiModal(); };
    window.closeGantiRadiusModal = () => document.getElementById('gantiRadiusModal').style.display = 'none';
    window.aktifkanLokasi = async () => { await update(ref(db, 'pengaturan/lokasi'), { isLocationEnabled: true }); showNotification('Lokasi diaktifkan.'); closeSetlokasiModal(); await loadSetlokasiSettings(); updateSetlokasiStatusDisplay(); };
    window.nonaktifkanLokasi = async () => { await update(ref(db, 'pengaturan/lokasi'), { isLocationEnabled: false }); showNotification('Lokasi dinonaktifkan.'); closeSetlokasiModal(); await loadSetlokasiSettings(); updateSetlokasiStatusDisplay(); };
    window.gantiRadiusDanAktifkan = async () => { const r = parseInt(document.getElementById('radiusMeter').value); if (isNaN(r) || r <= 0) return; await update(ref(db, 'pengaturan/lokasi'), { allowedRadiusKm: r / 1000, isLocationEnabled: true }); showNotification(`Radius diubah jadi ${r}m & diaktifkan.`); closeGantiRadiusModal(); await loadSetlokasiSettings(); updateSetlokasiStatusDisplay(); };

    window.openSetMinDurationModal = () => { document.getElementById('setMinDurationModal').style.display = 'flex'; document.getElementById('minDurationMinutesInput').value = minSubmitDurationSecondsAdmin / 60; };
    window.closeSetMinDurationModal = () => document.getElementById('setMinDurationModal').style.display = 'none';
    window.aktifkanMinDuration = async () => { await update(ref(db, 'pengaturan/durasi_minimal'), { isMinDurationEnabled: true }); showNotification('Durasi minimal diaktifkan.'); closeSetMinDurationModal(); await loadMinDurationSettings(); renderMinDurationSettingsTable(); };
    window.nonaktifkanMinDuration = async () => { await update(ref(db, 'pengaturan/durasi_minimal'), { isMinDurationEnabled: false }); showNotification('Durasi minimal dinonaktifkan.'); closeSetMinDurationModal(); await loadMinDurationSettings(); renderMinDurationSettingsTable(); };
    window.setMinDurationAndActivate = async () => { const m = parseInt(document.getElementById('minDurationMinutesInput').value); if (isNaN(m)) return; await update(ref(db, 'pengaturan/durasi_minimal'), { minDurationSeconds: m * 60, isMinDurationEnabled: true }); showNotification(`Durasi minimal diubah & diaktifkan.`); closeSetMinDurationModal(); await loadMinDurationSettings(); renderMinDurationSettingsTable(); };

    function updateDashboard() { if(document.getElementById('dashboardSection').style.display === 'block') { updateHighlightCards(); renderProgressCards(); } }

    function renderProgressCards() {
        const activeTokens = Array.from(consolidatedTokensMap.values()).filter(t => {
            if (t.isForceActive) return true;
            const endTime = new Date(t.endTime).getTime();
            const startTime = new Date(t.startTime).getTime();
            const now = Date.now();
            return (now >= startTime && now < (endTime + DASHBOARD_DISPLAY_GRACE_MS));
        });

        if(activeTokens.length === 0) {
            progressCardsContainer.innerHTML = '<p>Tidak ada ujian yang sedang aktif.</p>';
            Object.values(countdownIntervals).forEach(clearInterval);
            countdownIntervals = {};
            return;
        }

        const activeKeys = new Set(activeTokens.map(t => t.key));
        const existingCards = progressCardsContainer.querySelectorAll('.progress-card');
        existingCards.forEach(card => {
            const key = card.id.replace('card-', '');
            if (!activeKeys.has(key)) {
                if(countdownIntervals[key]) clearInterval(countdownIntervals[key]);
                delete countdownIntervals[key];
                card.remove();
            }
        });

        activeTokens.forEach(token => {
            const studentsInClass = studentCache.filter(s => getNumericClass(s.class) === getNumericClass(token.kelas));
            let submitted = 0, working = 0;
            studentsInClass.forEach(student => {
                 let isSubmitted = false, isLoggedIn = false;
                 for (const fbKey of token.firebaseKeys) {
                     if (submittedExamsCache[fbKey]?.[padStudentId(student.id)]?.isSubmitted) { isSubmitted = true; break; }
                     if(tokenAccessStatus[fbKey]?.[padStudentId(student.id)]?.isLoggedIn) { isLoggedIn = true; }
                 }
                 if(isSubmitted) submitted++;
                 else if (isLoggedIn) working++;
            });

            const bodyContent = `
                ${createProgressBar('Submit', submitted, studentsInClass.length, '#27ae60')}
                ${createProgressBar('Mengerjakan', working, studentsInClass.length, '#f39c12')}
                ${createProgressBar('Belum Login', studentsInClass.length - submitted - working, studentsInClass.length, '#bdc3c7')}
            `;

            let card = document.getElementById(`card-${token.key}`);

            if (!card) {
                card = document.createElement('div');
                card.className = 'progress-card';
                card.id = `card-${token.key}`;
                card.dataset.forceActive = token.isForceActive;
                card.innerHTML = `
                    <div class="progress-card-header"><h4>${token.subject} - KLS ${token.kelas}</h4><span class="token-code">${token.token}</span></div>
                    <div class="progress-card-body" id="body-${token.key}">
                        ${bodyContent}
                    </div>
                    <div class="progress-card-footer">
                        <div class="status-text" id="status-${token.key}"></div>
                        <button class="text-button light-blue" style="padding:5px 10px;font-size:0.8em;" onclick="navigateToStudentManagement('${getNumericClass(token.kelas)}', '${escape(token.token)}')">Kelola</button>
                    </div>`;
                progressCardsContainer.appendChild(card);
                startCardTimer(token);
            } else {
                const bodyEl = document.getElementById(`body-${token.key}`);
                if(bodyEl) bodyEl.innerHTML = bodyContent;
                if (card.dataset.forceActive !== String(token.isForceActive)) {
                    card.dataset.forceActive = token.isForceActive;
                    startCardTimer(token);
                }
            }
        });
    }

    function startCardTimer(token) {
        const statusEl = document.getElementById(`status-${token.key}`);
        if (!statusEl) return;
        if (countdownIntervals[token.key]) clearInterval(countdownIntervals[token.key]);
        if (token.isForceActive) { statusEl.innerHTML = "<span class='forced'>PAKSA AKTIF</span>"; }
        else {
            const updateTimer = () => {
                const dist = new Date(token.endTime) - new Date();
                if (dist < 0) {
                    clearInterval(countdownIntervals[token.key]);
                    if (Math.abs(dist) < DASHBOARD_DISPLAY_GRACE_MS) { statusEl.innerHTML = "<span class='expired'>WAKTU HABIS (Monitoring)</span>"; }
                    else { statusEl.innerHTML = "<span class='expired'>WAKTU HABIS</span>"; }
                } else { statusEl.innerHTML = `<span class="countdown">${formatSecondsToHMS(Math.floor(dist/1000))}</span>`; }
            };
            updateTimer();
            countdownIntervals[token.key] = setInterval(updateTimer, 1000);
        }
    }

    function createProgressBar(label, value, total, color) { const p = total > 0 ? (value / total) * 100 : 0; return `<div class="progress-item"><div class="progress-text-info"><span>${label}</span><span>${value}/${total} (${Math.round(p)}%)</span></div><div class="progress-bar-container"><div class="progress-bar-fill" style="width:${p}%;background-color:${color};">${p > 15 ? `${Math.round(p)}%` : ''}</div></div></div>`; }

    window.navigateToStudentManagement = (kelasRaw, tokenString) => {
        const kelas = String(kelasRaw);
        const specificToken = tokenString ? unescape(tokenString) : null;
        const token = Array.from(consolidatedTokensMap.values()).find(t => {
            const isTargetClass = getNumericClass(t.kelas) === kelas;
            if (!isTargetClass) return false;
            if (specificToken) { return t.token === specificToken; }
            if (t.isForceActive) return true;
            const endTime = new Date(t.endTime).getTime();
            const now = Date.now();
            return (t.isActive || (now >= new Date(t.startTime).getTime() && now < (endTime + DASHBOARD_DISPLAY_GRACE_MS)));
        });

        const newValue = token ? `${token.token}_${token.kelas}` : 'DEFAULT';
        lastSelectedTokens[kelas] = newValue;
        localStorage.setItem(NS + 'lastSelectedTokens', JSON.stringify(lastSelectedTokens));
        const dropdown = document.getElementById(`grade${kelas}TokenSelect`);
        if (dropdown) { dropdown.value = newValue; const option = dropdown.querySelector(`option[value="${newValue}"]`); if (option) option.selected = true; }
        showSection('studentStatusSection');
    }

    // Token ujian yang dipilih di menu "Status Ujian" (satu pilihan karena hanya ada satu angkatan).
    function tokenTerpilih() {
        const selectedTokenId = lastSelectedTokens[KELAS];
        if (!selectedTokenId || selectedTokenId === 'DEFAULT') return null;
        const [token, kelas] = selectedTokenId.split('_');
        return Array.from(consolidatedTokensMap.values()).find(t => t.token === token && t.kelas === kelas) || null;
    }

    window.confirmBulkAction = async () => {
        if (!pendingBulkActionType || pendingBulkActionStudents.length === 0) return;
        if (pendingBulkActionType === 'DELETE') {
            const password = document.getElementById('bulkActionPassword').value;
            const errorElement = document.getElementById('bulkActionPasswordError');
            errorElement.innerText = '';
            if (!password) { errorElement.innerText = 'Password diperlukan untuk menghapus data.'; return; }
            loadingOverlay.style.display = 'flex';
            try { const user = auth.currentUser; await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password)); }
            catch (error) { loadingOverlay.style.display = 'none'; errorElement.innerText = 'Password salah. Verifikasi gagal.'; return; }
        } else { loadingOverlay.style.display = 'flex'; }

        try {
            const updates = {};
            const consolidated = tokenTerpilih();
            const tokenKeys = consolidated ? Array.from(consolidated.firebaseKeys) : [];

            pendingBulkActionStudents.forEach(item => {
                const nis = padStudentId(item.student.id);
                tokenKeys.forEach(fbKey => {
                    if (pendingBulkActionType === 'RESET') pembaruanReset(updates, fbKey, nis);
                    else if (pendingBulkActionType === 'SUBMIT') pembaruanSubmit(updates, fbKey, nis);
                    else if (pendingBulkActionType === 'DELETE') pembaruanHapusJawaban(updates, fbKey, nis);
                });
            });

            if (Object.keys(updates).length > 0) await update(ref(db), updates);

            showNotification(`Aksi massal berhasil dilakukan pada ${pendingBulkActionStudents.length} siswa.`);
            selectedStatusKeys.clear();
            updateBulkControlVisibility();
            renderStudentStatusTable(currentPageStatus);
        } catch (error) { showNotification("Gagal melakukan aksi massal: " + error.message, true); } finally { loadingOverlay.style.display = 'none'; closeBulkActionModal(); }
    };

    window.saveSelectedExamTokens = () => {
        lastSelectedTokens = { [KELAS]: gradeTokenSelect.value };
        localStorage.setItem(NS + 'lastSelectedTokens', JSON.stringify(lastSelectedTokens));
        showNotification('Pilihan ujian disimpan.');
        manageTokenListeners();

        closeExamStatusModal();
        renderStudentStatusTable(1);
    };

    function populateExamSelectionDropdowns() {
        const nilaiSaatIni = gradeTokenSelect.value;
        gradeTokenSelect.innerHTML = '<option value="DEFAULT">[Kosong]</option>';
        Array.from(consolidatedTokensMap.values()).sort((a, b) => a.subject.localeCompare(b.subject)).forEach(t => {
            gradeTokenSelect.innerHTML += `<option value="${t.token}_${t.kelas}">${escapeHtml(t.subject)} (${escapeHtml(t.token)}) ${t.isActive || t.isForceActive ? '- Aktif' : ''}</option>`;
        });
        const tersimpan = lastSelectedTokens[KELAS];
        const adaOpsi = (v) => v && gradeTokenSelect.querySelector(`option[value="${v}"]`);
        if (adaOpsi(nilaiSaatIni)) gradeTokenSelect.value = nilaiSaatIni;
        else if (adaOpsi(tersimpan)) gradeTokenSelect.value = tersimpan;
        else gradeTokenSelect.value = 'DEFAULT';
    }
    window.populateExamSelectionDropdowns = populateExamSelectionDropdowns;

    async function jalankanAksiSiswa(tutupModal, buatPembaruan, pesanSukses) {
        const consolidatedToken = tokenTerpilih();
        if (!consolidatedToken) {
            showNotification("Silakan pilih ujian di menu 'Status Ujian' terlebih dahulu.", true);
            tutupModal();
            return false;
        }
        const updates = {};
        const nis = padStudentId(studentIdForAction);
        for (const fbKey of consolidatedToken.firebaseKeys) buatPembaruan(updates, fbKey, nis);
        await update(ref(db), updates);
        showNotification(pesanSukses);
        return true;
    }

    window.confirmResetStudent = async () => {
        if (!studentIdForAction) return;
        loadingOverlay.style.display = 'flex';
        try {
            await jalankanAksiSiswa(closeResetStudentModal, pembaruanReset, `Status login siswa ${studentIdForAction} berhasil direset untuk ujian yang dipilih.`);
        } catch (error) { showNotification("Gagal mereset: " + error.message, true); } finally { loadingOverlay.style.display = 'none'; closeResetStudentModal(); }
    };

    window.confirmSubmitAnswer = async () => {
        if (!studentIdForAction) return;
        loadingOverlay.style.display = 'flex';
        try {
            await jalankanAksiSiswa(closeSubmitAnswerModal, pembaruanSubmit, `Jawaban siswa ${studentIdForAction} untuk ujian yang dipilih berhasil disubmit.`);
        } catch (error) { showNotification("Gagal: " + error.message, true); } finally { loadingOverlay.style.display = 'none'; closeSubmitAnswerModal(); }
    };

    window.confirmDeleteAnswer = async () => {
        const password = document.getElementById('deleteAnswerPassword').value;
        await reauthenticateAndExecute(password, 'deleteAnswerPasswordError', async () => {
            if (!studentIdForAction) return;
            const berhasil = await jalankanAksiSiswa(closeDeleteAnswerModal, pembaruanHapusJawaban, `Semua jawaban siswa ${studentIdForAction} untuk ujian yang dipilih telah dihapus.`);
            if (berhasil) closeDeleteAnswerModal();
        });
    };

    // Auto-submit untuk siswa yang waktunya habis. Aman dijalankan dari beberapa tab: tidak menulis ulang bila sudah selesai.
    async function executeAutoSubmitSiswa(studentId, sClass, fbKeyToSubmit, trackingKey) {
        const nis = padStudentId(studentId);

        try {
            if (!tokenCache.some(t => t.key === fbKeyToSubmit)) return;
            const sudah = await get(ref(db, J.selesai(fbKeyToSubmit, nis)));
            if (!sudah.exists()) {
                const updates = {};
                pembaruanSubmit(updates, fbKeyToSubmit, nis);
                await update(ref(db), updates);
                showNotification(`Waktu habis! Jawaban siswa NIS ${studentId} otomatis dikirim.`, false);
            }
        } catch (error) {
            console.error(`Gagal auto-submit siswa ${studentId}:`, error);
        } finally {
            setTimeout(() => { autoSubmitInProgress.delete(trackingKey); }, 5000);
        }
    }

    function updateHighlightCards() {
        const now = Date.now();
        let aktifAtauAkan = 0;
        let kadaluarsa = 0;
        Array.from(consolidatedTokensMap.values()).forEach(t => {
            const isExpired = !t.isForceActive && (now >= new Date(t.endTime).getTime());
            if (isExpired) kadaluarsa++; else aktifAtauAkan++;
        });
        const jumlahSiswa = studentCache.length;

        const locStatus = isLocationEnabledAdmin ? 'ON' : 'OFF';
        const locColor = isLocationEnabledAdmin ? '#27ae60' : '#e74c3c';
        const soalStatus = shuffleSettingsCache.soal ? 'ON' : 'OFF';
        const soalColor = shuffleSettingsCache.soal ? '#27ae60' : '#e74c3c';
        const pilganStatus = shuffleSettingsCache.pilgan ? 'ON' : 'OFF';
        const pilganColor = shuffleSettingsCache.pilgan ? '#27ae60' : '#e74c3c';
        const durasiMenit = Math.floor(minSubmitDurationSecondsAdmin / 60);
        const durasiStatus = isMinDurationEnabledAdmin ? `${durasiMenit}m (ON)` : `${durasiMenit}m (OFF)`;
        const durasiColor = isMinDurationEnabledAdmin ? '#27ae60' : '#e74c3c';

        const kartuAngka = (warna, ikon, judul, angka, bagian, tooltip) => `
            <div class="highlight-card" style="align-items: stretch; cursor: pointer;" onclick="showSection('${bagian}')" title="${tooltip}">
                <span class="icon" style="background-color: ${warna};"><i class="fas ${ikon}"></i></span>
                <div class="info" style="width: 100%; display: flex; flex-direction: column; justify-content: center;">
                    <p style="font-weight:bold; margin: 0 0 8px 0; color:#2c3e50; font-size: 1.1em;">${judul}</p>
                    <div style="font-size: 0.9em; color:#34495e; text-align:center;">
                        <div style="background:#f8f9fa; padding:5px 2px; border-radius:4px;"><b style="font-size:1.5em; color:${warna};">${angka}</b></div>
                    </div>
                </div>
            </div>`;

        highlightCardsContainer.innerHTML = `
            ${kartuAngka('#27ae60', 'fa-play-circle', 'Jumlah Token', aktifAtauAkan, 'tokenSection', 'Buka Menu Token')}
            ${kartuAngka('#7f8c8d', 'fa-stop-circle', 'Token Kadaluarsa', kadaluarsa, 'tokenSection', 'Buka Menu Token')}
            ${kartuAngka('#3498db', 'fa-users', 'Total Peserta', jumlahSiswa, 'studentSection', 'Buka Menu Peserta')}

            <div class="highlight-card" style="align-items: stretch; cursor: pointer;" onclick="showSection('rulesSection')" title="Buka Menu Aturan Global">
                <span class="icon" style="background-color: #f39c12;"><i class="fas fa-cogs"></i></span>
                <div class="info" style="width: 100%; display: flex; flex-direction: column; justify-content: center;">
                    <p style="font-weight:bold; margin: 0 0 8px 0; color:#2c3e50; font-size: 1.1em;">Status Aturan</p>
                    <div style="font-size: 0.85em; color:#34495e; display:grid; grid-template-columns: 1fr 1fr; gap:5px; line-height: 1.2;">
                        <div style="background:#f8f9fa; padding:4px 6px; border-radius:4px; display:flex; justify-content:space-between; align-items:center;"><span>Lokasi:</span> <b style="color:${locColor}; font-size:1.1em;">${locStatus}</b></div>
                        <div style="background:#f8f9fa; padding:4px 6px; border-radius:4px; display:flex; justify-content:space-between; align-items:center;"><span>Durasi Kirim:</span> <b style="color:${durasiColor}; font-size:1.1em;">${durasiStatus}</b></div>
                        <div style="background:#f8f9fa; padding:4px 6px; border-radius:4px; display:flex; justify-content:space-between; align-items:center;"><span>Acak Soal:</span> <b style="color:${soalColor}; font-size:1.1em;">${soalStatus}</b></div>
                        <div style="background:#f8f9fa; padding:4px 6px; border-radius:4px; display:flex; justify-content:space-between; align-items:center;"><span>Acak Pilgan:</span> <b style="color:${pilganColor}; font-size:1.1em;">${pilganStatus}</b></div>
                    </div>
                </div>
            </div>
        `;
    }

    // Format backup (satu database): { backupInfo: {...}, data: { pengaturan, master, bank_soal, soal, kunci, token, rombel, siswa, status_akses, jawaban, selesai, nilai, rahasia } }
    const NODE_BACKUP = ['pengaturan', 'rahasia', 'master', 'bank_soal', 'soal', 'kunci', 'token', 'rombel', 'siswa', 'status_akses', 'jawaban', 'selesai', 'nilai'];

    window.performBackup = async () => {
        showNotification('Mempersiapkan data backup...');
        loadingOverlay.style.display = 'flex';
        try {
            const snapshot = await get(ref(db));
            const fullBackup = {
                backupInfo: { createdAt: new Date().toISOString(), version: '4.0', type: 'single-db', kelas: KELAS },
                data: snapshot.val() || {}
            };

            const blob = new Blob([JSON.stringify(fullBackup, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `backup-ujian-kelas${KELAS}-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showNotification('Unduhan backup telah dimulai.');
        } catch (error) { console.error("Backup failed:", error); showNotification('Gagal membuat backup: ' + error.message, true); } finally { loadingOverlay.style.display = 'none'; }
    };

    window.openRestorePasswordModal = () => document.getElementById('restorePasswordModal').style.display = 'flex';
    window.closeRestorePasswordModal = () => document.getElementById('restorePasswordModal').style.display = 'none';
    window.checkRestoreAdminPassword = async () => {
        const password = document.getElementById('restoreAdminPassword').value;
        await reauthenticateAndExecute(password, 'restoreAdminPasswordError', () => {
            closeRestorePasswordModal();
            document.getElementById('restoreModal').style.display = 'flex';
        });
    };
    window.closeRestoreModal = () => document.getElementById('restoreModal').style.display = 'none';

    // Memeriksa isi file backup sebelum dipakai. Mengembalikan objek data yang valid atau melempar error.
    function validasiBackup(teks) {
        let isi;
        try { isi = JSON.parse(teks); } catch (e) { throw new Error('File bukan JSON yang valid.'); }
        if (!isi || typeof isi !== 'object' || Array.isArray(isi)) throw new Error('Isi file tidak dikenali.');
        if (!isi.backupInfo || isi.backupInfo.type !== 'single-db') throw new Error('File bukan backup sistem ini (format satu database, versi 4.0).');
        if (isi.backupInfo.kelas !== undefined && String(isi.backupInfo.kelas) !== String(KELAS)) throw new Error(`Backup ini untuk kelas ${isi.backupInfo.kelas}, sedangkan panel ini kelas ${KELAS}.`);
        const data = isi.data;
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Bagian data pada backup tidak valid.');
        const kunciTakDikenal = Object.keys(data).filter(k => !NODE_BACKUP.includes(k));
        if (kunciTakDikenal.length > 0) throw new Error(`Backup berisi bagian yang tidak dikenal: ${kunciTakDikenal.join(', ')}`);
        for (const k of Object.keys(data)) {
            if (data[k] === null || typeof data[k] !== 'object') {
                if (k === 'pengaturan' || k === 'rahasia') throw new Error(`Bagian "${k}" tidak valid.`);
            }
        }
        if (data.pengaturan && typeof data.pengaturan !== 'object') throw new Error('Bagian pengaturan tidak valid.');
        if (data.siswa) {
            for (const nis of Object.keys(data.siswa)) {
                if (!POLA_NIS.test(nis) || !data.siswa[nis] || typeof data.siswa[nis] !== 'object') throw new Error(`Data siswa dengan NIS "${nis}" tidak valid.`);
            }
        }
        if (data.token) {
            for (const k of Object.keys(data.token)) {
                const t = data.token[k];
                if (!/^[A-Z0-9]{3,12}_.+$/.test(k) || !t || typeof t !== 'object' || !t.jalurSoal) throw new Error(`Data token "${k}" tidak valid.`);
            }
        }
        return data;
    }

    window.confirmRestoreInternal = () => {
        const file = document.getElementById('backupFileInput').files[0];
        document.getElementById('restoreFileError').innerText = '';
        if (!file) { document.getElementById('restoreFileError').innerText = "Silakan pilih file backup."; return; }

        const reader = new FileReader();
        reader.onload = (e) => {
            let data;
            try { data = validasiBackup(e.target.result); }
            catch (error) { document.getElementById('restoreFileError').innerText = error.message; return; }

            openGenericConfirmModal('Konfirmasi Pemulihan', 'File backup valid. Yakin ingin memulihkan data? Ini akan MENIMPA SEMUA DATA di database.', async () => {
                loadingOverlay.style.display = 'flex';
                try {
                    await set(ref(db), data);
                    showNotification('Data berhasil dipulihkan! Halaman akan dimuat ulang.');
                    setTimeout(() => location.reload(), 2000);
                } catch (error) { document.getElementById('restoreFileError').innerText = "Gagal memulihkan: " + error.message; } finally { loadingOverlay.style.display = 'none'; }
            });
        };
        reader.readAsText(file);
    };

    window.confirmLogout = () => {
        sidebar.style.display = 'none';
        signOut(auth);
        const kunci = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(NS)) kunci.push(k);
        }
        kunci.forEach(k => localStorage.removeItem(k));
        location.reload();
    };

    window.openGenericConfirmModal = (title, message, onConfirm) => { document.getElementById('genericConfirmTitle').innerText = title; document.getElementById('genericConfirmMessage').innerText = message; currentConfirmAction = onConfirm; document.getElementById('genericConfirmModal').style.display = 'flex'; };
    window.closeGenericConfirmModal = () => { document.getElementById('genericConfirmModal').style.display = 'none'; currentConfirmAction = null; };
    window.handleGenericConfirm = () => { if (currentConfirmAction) currentConfirmAction(); closeGenericConfirmModal(); };

    window.openAddStudentModal = () => { document.getElementById('addStudentForm').reset(); document.getElementById('addStudentModal').style.display = 'flex'; };
    window.closeAddStudentModal = () => document.getElementById('addStudentModal').style.display = 'none';
    window.closeDeleteModal = () => document.getElementById('deleteModal').style.display = 'none';
    window.closeForceActiveModal = () => document.getElementById('forceActiveModal').style.display = 'none';
    window.closeForceInactiveModal = () => document.getElementById('forceInactiveModal').style.display = 'none';
    window.closeAccessDetailModal = () => document.getElementById('accessDetailModal').style.display = 'none';
    window.closeEditStudentModal = () => { document.getElementById('editStudentModal').style.display = 'none'; currentStudentKey = null; };
    window.closeDeleteStudentConfirmModal = () => { document.getElementById('deleteStudentConfirmModal').style.display = 'none'; deleteStudentKey = null; };
    window.openImportStudentModal = () => { document.getElementById('importStudentModal').style.display = 'flex'; document.getElementById('csvFileInput').value = ''; document.getElementById('importFileError').innerText = 'Pilih file CSV.'; };
    window.closeImportStudentModal = () => document.getElementById('importStudentModal').style.display = 'none';
    window.closeImportResultModal = () => document.getElementById('importResultModal').style.display = 'none';
    window.promptLogout = () => document.getElementById('logoutConfirmModal').style.display = 'flex';
    window.closeLogoutModal = () => document.getElementById('logoutConfirmModal').style.display = 'none';

    window.closeResetStudentModal = () => { document.getElementById('resetStudentModal').style.display = 'none'; studentKeyForAction = null; };
    window.closeSubmitAnswerModal = () => { document.getElementById('submitAnswerModal').style.display = 'none'; studentKeyForAction = null; };
    window.closeDeleteAnswerModal = () => { document.getElementById('deleteAnswerModal').style.display = 'none'; studentKeyForAction = null; };
    window.closePrintCardModal = () => {
        document.getElementById('printCardModal').style.display = 'none';
        const frame = document.getElementById('printCardFrame');
        if (frame) frame.src = 'about:blank';
    };
    window.addEventListener('message', (e) => {
        if (e.origin === window.location.origin && e.data && e.data.type === 'kartu-close') window.closePrintCardModal();
    });
    window.openPrintCardModal = () => { loadAndSetPrintCardUrl(); document.getElementById('printCardModal').style.display = 'flex'; };

    window.openCopyPrintModal = (tableId, modalTitle) => {
        currentTableIdToCopy = tableId;
        document.getElementById('copyPrintModalTitle').innerText = modalTitle;
        const genericOptions = document.getElementById('genericExportOptions');
        const scoreOptions = document.getElementById('scoreExportOptions');
        const tokenOptions = document.getElementById('tokenExportOptions');
        genericOptions.style.display = 'none'; scoreOptions.style.display = 'none'; tokenOptions.style.display = 'none';
        if (tableId === 'scoreTable') { scoreOptions.style.display = 'flex'; } else if (tableId === 'tokenTable') { tokenOptions.style.display = 'flex'; } else { genericOptions.style.display = 'block'; }
        document.getElementById('copyPrintModal').style.display = 'flex';
    };
    window.closeCopyPrintModal = () => { document.getElementById('copyPrintModal').style.display = 'none'; };

    window.copyTableToClipboard = () => {
        let textToCopy = '';
        if (currentTableIdToCopy === 'tokenTable') {
            const header = `NO\tMAPEL\tKELAS\tUJIAN/T.A.\tTOKEN\tDIBUKA\tDITUTUP\tDURASI\n`;
            let body = '';
            let consolidatedTokens = Array.from(consolidatedTokensMap.values()).sort((a, b) => {
                const timeA = new Date(a.startTime).getTime();
                const timeB = new Date(b.startTime).getTime();
                if (timeA !== timeB) return timeA - timeB;
                const subjectDiff = a.subject.localeCompare(b.subject);
                if (subjectDiff !== 0) return subjectDiff;
                const classA = parseInt(String(a.kelas).match(/\d+/)?.[0] || '0', 10);
                const classB = parseInt(String(b.kelas).match(/\d+/)?.[0] || '0', 10);
                return classA - classB;
            });
            consolidatedTokens.forEach((data, index) => {
                const ujianTaText = `${data.ujianName || '-'} (${data.tahunAjaran || '-'})`;
                body += `${index + 1}\t${data.subject}\t${data.kelas}\t${ujianTaText}\t${data.token}\t${formatDisplayTime(data.startTime)}\t${formatDisplayTime(data.endTime)}\t${data.durationMinutes} menit\n`;
            });
            textToCopy = header + body;
        } else if (currentTableIdToCopy === 'scoreTable') {
            let studentsForCopy = filteredScores;
            let relevantTokens = tokenCache.filter(t => getNumericClass(t.kelas) === window.currentScoreGradeFilter);

            relevantTokens.sort((a, b) => {
                if (a.tahunAjaran !== b.tahunAjaran) return (b.tahunAjaran || '').localeCompare(a.tahunAjaran || '');
                if (a.ujianName !== b.ujianName) return (a.ujianName || '').localeCompare(b.ujianName || '');
                return (a.subject || '').localeCompare(b.subject || '');
            });

            const uniqueColsMap = new Map();
            relevantTokens.forEach(t => {
                const colId = `${t.tahunAjaran}_${t.ujianName}_${t.subject}`;
                if (!uniqueColsMap.has(colId)) {
                    uniqueColsMap.set(colId, { id: colId, ta: t.tahunAjaran, ujian: t.ujianName, mapel: t.subject });
                }
            });
            const examColumns = Array.from(uniqueColsMap.values());

            let header = `NO\tNAMA SISWA\tKELAS${examColumns.map(col => `\t${generateSmartAbbreviation(col.mapel)} (${col.ujian})`).join('')}\n`;
            let body = '';
            studentsForCopy.forEach((student, index) => {
                let rowData = `${index + 1}\t${student.name}\t${student.class}`;
                examColumns.forEach(col => {
                    let score = '-';
                    const tokenInfo = Array.from(consolidatedTokensMap.values()).find(t =>
                        t.tahunAjaran === col.ta &&
                        t.ujianName === col.ujian &&
                        t.subject === col.mapel &&
                        getNumericClass(t.kelas) === getNumericClass(student.class)
                    );
                    if(tokenInfo){
                        for(const fbKey of Array.from(tokenInfo.firebaseKeys)){
                             const studentIdPadded = padStudentId(student.id);
                             if(submittedExamsCache[fbKey]?.[studentIdPadded]?.isSubmitted) {
                                 const submitData = submittedExamsCache[fbKey][studentIdPadded];
                                 if (submitData.nilai !== undefined) {

                                     score = submitData.nilai;
                                 } else {

                                     const answerData = studentAnswersCache[fbKey]?.[studentIdPadded];
                                     let kunjab = kunciCache[tokenInfo.jalurSoal];

                                     if (answerData && kunjab) {
                                         score = calculateScore(answerData.answers, kunjab);
                                     } else {
                                         score = 'Tersimpan';
                                     }
                                 }
                                 break;
                             }
                        }
                    }
                    rowData += `\t${score}`;
                });
                body += rowData + '\n';
            });
            textToCopy = header + body;
        } else {
            const table = document.getElementById(currentTableIdToCopy);
            if (!table) return showNotification('Tabel tidak ditemukan.', true);
            textToCopy = Array.from(table.querySelectorAll('tr')).map(row =>
                Array.from(row.querySelectorAll('th, td')).map(cell => cell.innerText.trim()).join('\t')
            ).join('\n');
        }

        const textArea = document.createElement("textarea");
        textArea.value = textToCopy;
        textArea.style.position = "fixed";
        textArea.style.left = "-9999px";
        textArea.style.top = "0";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        try { const successful = document.execCommand('copy'); if(successful) { showNotification('Tabel berhasil disalin.'); } else { showNotification('Gagal menyalin tabel (Browser memblokir).', true); } } catch (err) { console.error('Copy gagal', err); showNotification('Gagal menyalin tabel.', true); }
        document.body.removeChild(textArea);
        closeCopyPrintModal();
    };

    function generateSmartAbbreviation(subjectName) {
        if (!subjectName) return '-';
        const words = subjectName.trim().split(/\s+/);
        if (words.length === 1) { return words[0]; }
        else if (words.length === 2) { return `${words[0][0]}. ${words[1]}`; }
        else {
            let result = "";
            for(let i = 0; i < words.length - 1; i++) { result += `${words[i][0]}. `; }
            result += words[words.length - 1];
            return result;
        }
    }

    function renderScoreTable(page = 1) {
        currentPageScore = page;
        localStorage.setItem(NS + 'currentPageScore', currentPageScore);

        if (window.currentScoreGradeFilter === 'ALL') return resetScoreTable();

        document.getElementById('scorePrintBtn').style.display = 'inline-block';
        scoreTableMessage.style.display = 'none';
        document.getElementById('scoreTable').style.display = 'table';

        let studentsForGrade = studentCache.filter(s => getNumericClass(s.class) === window.currentScoreGradeFilter);
        const searchName = document.getElementById('scoreSearchName').value.trim().toUpperCase();
        if (searchName) studentsForGrade = studentsForGrade.filter(s => s.name.toUpperCase().includes(searchName));
        const searchClass = document.getElementById('scoreSearchClass').value.trim().toUpperCase();
        if (searchClass) studentsForGrade = studentsForGrade.filter(s => s.class.toUpperCase().includes(searchClass));

        filteredScores = studentsForGrade.sort((a,b) => a.class.localeCompare(b.class) || a.name.localeCompare(b.name));
        let relevantTokens = tokenCache.filter(t => getNumericClass(t.kelas) === window.currentScoreGradeFilter);

        relevantTokens.sort((a, b) => {
            if (a.tahunAjaran !== b.tahunAjaran) return (b.tahunAjaran || '').localeCompare(a.tahunAjaran || '');
            if (a.ujianName !== b.ujianName) return (a.ujianName || '').localeCompare(b.ujianName || '');
            return (a.subject || '').localeCompare(b.subject || '');
        });

        const uniqueColsMap = new Map();
        relevantTokens.forEach(t => {
            const colId = `${t.tahunAjaran}_${t.ujianName}_${t.subject}`;
            if (!uniqueColsMap.has(colId)) {
                uniqueColsMap.set(colId, { id: colId, ta: t.tahunAjaran, ujian: t.ujianName, mapel: t.subject });
            }
        });
        const examColumns = Array.from(uniqueColsMap.values());

        scoreTableHeader.innerHTML = `<tr><th>NO</th><th>NAMA SISWA</th><th>KELAS</th>${examColumns.map(col => `<th class="vertical-header" title="${escapeHtml(col.mapel)} - ${escapeHtml(col.ujian)} (${escapeHtml(col.ta)})"><div class="v-text">${escapeHtml(generateSmartAbbreviation(col.mapel))} <span style="font-weight:normal; font-size:0.9em;">(${escapeHtml(col.ujian)})</span></div></th>`).join('')}</tr>`;

        const scoresForPage = filteredScores.slice((page - 1) * selectedItemsPerPage, page * selectedItemsPerPage);
        scoreTableBody.innerHTML = '';
        scoresForPage.forEach((student, index) => {
            const row = document.createElement('tr');
            let rowContent = `<td>${(page - 1) * selectedItemsPerPage + index + 1}</td><td>${escapeHtml(student.name)}</td><td>${escapeHtml(student.class)}</td>`;
            examColumns.forEach(col => {
                let score = '-';
                let isExpired = false;
                const tokenInfo = Array.from(consolidatedTokensMap.values()).find(t =>
                    t.tahunAjaran === col.ta &&
                    t.ujianName === col.ujian &&
                    t.subject === col.mapel &&
                    getNumericClass(t.kelas) === getNumericClass(student.class)
                );
                if (tokenInfo) {
                    if (new Date() > new Date(tokenInfo.endTime)) { isExpired = true; }
                    for(const fbKey of Array.from(tokenInfo.firebaseKeys)) {
                        const studentIdPadded = padStudentId(student.id);
                        if(submittedExamsCache[fbKey]?.[studentIdPadded]?.isSubmitted) {
                            const submitData = submittedExamsCache[fbKey][studentIdPadded];

                            if (submitData.nilai !== undefined) {

                                score = submitData.nilai;
                            } else {

                                const answerData = studentAnswersCache[fbKey]?.[studentIdPadded];
                                let kunjab = kunciCache[tokenInfo.jalurSoal];

                                if (answerData && kunjab) {
                                    score = calculateScore(answerData.answers, kunjab);
                                } else {
                                    score = 'Tersimpan';
                                }
                            }
                            break;
                        }
                    }
                }
                let cellStyle = '';
                if (score === '-' && isExpired) { cellStyle = 'style="background-color: #fadbd8; color: #c0392b; font-weight: bold;" title="Ujian telah berakhir namun nilai kosong"'; }
                rowContent += `<td ${cellStyle}>${score}</td>`;
            });
            row.innerHTML = rowContent;
            scoreTableBody.appendChild(row);
        });
        renderPaginationControls(scorePaginationDiv, page, Math.ceil(filteredScores.length / selectedItemsPerPage), 'renderScoreTable');
    }

    function calculateScore(studentAnswersInput, answerKeyString) {
        if (!answerKeyString || !studentAnswersInput) return 0;
        try {

            const matches = answerKeyString.match(/\[.*?\]|[^,]+/g) || [];
            const correctAnswers = matches.map(m => m.replace(/\[|\]/g, ''));

            let studentAnswers;
            if (typeof studentAnswersInput === 'string') {
                studentAnswers = JSON.parse(studentAnswersInput);
            } else {
                studentAnswers = studentAnswersInput;
            }

            if (!Array.isArray(studentAnswers)) return 0;

            let correctCount = 0;
            const loopLimit = Math.min(correctAnswers.length, studentAnswers.length);
            for (let i = 0; i < loopLimit; i++) {

                if (studentAnswers[i] && studentAnswers[i].trim().toUpperCase() === correctAnswers[i].trim().toUpperCase()) {
                    correctCount++;
                }
            }
            return parseFloat(((correctCount / correctAnswers.length) * 100).toFixed(2)) || 0;
        } catch (e) { return 0; }
    }

    function resetScoreTable() {
        scoreTableHeader.innerHTML = '';
        scoreTableBody.innerHTML = '';
        scorePaginationDiv.innerHTML = '';
        scoreTableMessage.style.display = 'block';
        document.getElementById('scoreTable').style.display = 'none';
        document.getElementById('scorePrintBtn').style.display = 'none';
    }

    function updateTime() {
      const display = new Date().toLocaleString('id-ID', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(/\./g, ':');
      document.getElementById("currentTime").innerText = display;
      const adminTimeEl = document.getElementById("adminDateTime");
      if(adminTimeEl) adminTimeEl.innerText = display;
    }
    setInterval(updateTime, 1000);
    updateTime();

    const autoSubmitInProgress = new Set();

    setInterval(updateStuckBadge, 5000);

    setInterval(() => {
        const timerElements = document.querySelectorAll('.live-student-timer');
        const now = Date.now();

        timerElements.forEach(el => {
            const endTime = parseInt(el.getAttribute('data-endtime'), 10);
            const studentId = el.getAttribute('data-student-id');
            const sClass = el.getAttribute('data-class');
            const tokenKey = el.getAttribute('data-token-key');

            const remainingMs = endTime - now;

            if (remainingMs <= 0) {
                el.innerText = '00:00:00';
                el.style.color = '#e74c3c';
                el.classList.remove('live-student-timer');

                const trackingKey = `${tokenKey}_${studentId}`;

                if (!autoSubmitInProgress.has(trackingKey)) {
                    autoSubmitInProgress.add(trackingKey);
                    executeAutoSubmitSiswa(studentId, sClass, tokenKey, trackingKey);
                }
            } else {

                el.innerText = formatSecondsToHMS(Math.floor(remainingMs / 1000));

                if (remainingMs <= 300000) {
                    el.style.color = '#e74c3c';
                }
            }
        });

        if (document.getElementById('studentStatusSection').style.display === 'block') {
            let shouldRefresh = false;
            if (window.filteredStudentsStatus) {
                for (let i = 0; i < window.filteredStudentsStatus.length; i++) {
                    let s = window.filteredStudentsStatus[i];
                    if (s._computedStatus === 'Sedang mengerjakan' && s._lastAccessTimestamp > 0) {
                        let currentPingGap = 0;
                        const trackingKey = `${s._activeFbKey}_${padStudentId(s.id)}`;
                        const localTracker = localHeartbeatTracker[trackingKey];

                        if (localTracker) {
                            currentPingGap = now - localTracker.localTimeReceived;
                        } else {
                            currentPingGap = now - s._lastAccessTimestamp;
                        }

                        if (currentPingGap > 60000) {
                            shouldRefresh = true;
                            break;
                        }

                        if (!s._isStuck && computeStuckThresholdMinutes(s._computedStatus, s._jumlahDijawab, s._totalSoal, s._examStartTime, s._lastAnswerSaveTimestamp)) {
                            shouldRefresh = true;
                            break;
                        }
                    }
                }
            }
            if (shouldRefresh) {
                renderStudentStatusTable(currentPageStatus);
            }
        }
    }, 1000);

    setInterval(() => {
        if (auth.currentUser && isLocationEnabledAdmin) loadSetlokasiSettings();
        periksaAndUpdateStatusToken();
    }, 10 * 1000);
