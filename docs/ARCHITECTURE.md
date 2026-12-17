# Arsitektur Asisten Pribadi Siswa

Dokumen ini menjelaskan keputusan arsitektur, strategi skema data, mekanisme plugin, lifecycle modul, routing, UI, PWA, serta batasan dan jalur evolusi aplikasi.

- **Versi aplikasi:** 1.5.0
- **Runtime:** browser modern, tanpa framework, ES modules
- **Penyimpanan:** IndexedDB lokal
- **Hosting:** HTML/CSS/JS statis + HTTPS
- **Web root:** `public/`
- **Modul bawaan:** `tugas`, `keuangan`, `latihan`

---

## 1. Tujuan dan batasan

Kebutuhan utama:

1. Aplikasi siswa yang **lokal-first**, privat, dan bisa dipakai offline.
2. Fitur baru dapat ditambahkan sebagai **modul** tanpa mengedit inti atau memigrasikan database.
3. Tidak memakai framework, `alert`, `confirm`, atau `prompt` bawaan browser.
4. UI mobile-first dengan tema terang/gelap, tetap nyaman di desktop.
5. Service worker tidak boleh membuat kode baru tertahan selamanya di cache lama.

Batasan yang diterima:

- Data hanya ada di satu browser/perangkat; tidak ada sinkronisasi.
- Modul adalah **kode tepercaya** yang berjalan di origin yang sama.
- Aplikasi membutuhkan secure context untuk PWA.
- Skala data adalah skala personal siswa, bukan multi-tenant atau analytics besar.

---

## 2. Keputusan arsitektur utama

| Keputusan | Alternatif | Alasan dipilih |
| --- | --- | --- |
| **Modular monolith** + plugin registry | Microfrontend/iframe per fitur | Satu shell, satu tema, satu database, tanpa build step. Isolasi modul cukup lewat kontrak dan namespace data. |
| **Dynamic import dari manifest** | Daftar impor statis di `main.js` | Menambah modul tidak menyentuh inti. Registry dapat memvalidasi, mengisolasi kegagalan, dan membersihkan lifecycle. |
| **Satu object store `records`** | Satu store per modul/koleksi | Tidak ada migrasi skema saat modul baru muncul. Backup dan import menjadi seragam. |
| **Repository scoped per modul** | Modul mengakses IndexedDB langsung | Mencegah tabrakan data dan menyembunyikan detail transaksi. Modul tidak dapat menyentuh namespace modul lain. |
| **Hash router** | History API + rewrite server | Aplikasi statis dapat dideploy tanpa konfigurasi server, tetap bekerja offline. |
| **Vanilla JS + ES modules** | React/Vue/Svelte | Sesuai kebutuhan, ukuran kecil, tanpa toolchain, mudah diaudit. |
| **Dialog kustom Promise-based** | `alert`/`confirm`/`prompt` | Kontrol tampilan, aksesibilitas, fokus, validasi, dan tema terang/gelap. |
| **Network-first untuk kode** | Cache-first / SWR untuk semua aset | Kode terbaru diambil saat online; cache hanya fallback offline. |
| **Toast + undo** | Dialog konfirmasi untuk setiap aksi | Aksi yang bisa dibatalkan tidak perlu memblokir alur. |

Prinsip pemisahan:

```text
core/       tidak boleh mengimpor modules/ atau views/
views/      boleh mengimpor core/, tidak boleh mengimpor modules/ secara statis
modules/    boleh mengimpor core/ dan utilitasnya, tidak boleh mengimpor views/
app/shell   composition root; satu-satunya tempat merakit semuanya
```

Modul tidak perlu tahu tentang shell, router, atau modul lain. Komunikasi lintas fitur dilakukan lewat event bus dengan awalan nama modul.

---

## 3. Gambaran sistem

```text
┌─────────────────────────────────────────────────────────────┐
│                         index.html                          │
│  shell statis · boot screen · nav container · modal root     │
└─────────────────────────────┬───────────────────────────────┘
                              │ js/main.js
┌─────────────────────────────▼───────────────────────────────┐
│                    App - app/shell.js                       │
│  composition root · boot orchestration · navigation guard   │
└───┬───────────┬──────────────┬──────────────┬───────────────┘
    │           │              │              │
    ▼           ▼              ▼              ▼
┌────────┐ ┌─────────┐ ┌──────────────┐ ┌──────────────┐
│ Router │ │   UI    │ │ LocalDatabase│ │ PwaController│
│ hash   │ │ dialog  │ │ IndexedDB    │ │ SW/install   │
└────────┘ │ toast   │ │ backup       │ └──────┬───────┘
           └─────────┘ └──────┬───────┘        │
                               │                │ sw.js
                     ┌─────────▼────────┐       ▼
                     │  ModuleRegistry  │  Cache API + Fetch
                     │ manifest/import  │
                     │ context/cleanup  │
                     └─────────┬────────┘
                               │ dynamic import
              ┌────────────────▼────────────────┐
              │ js/modules/modules.json          │
              │  ├─ tugas/index.js               │
              │  ├─ keuangan/index.js            │
              │  ├─ latihan/index.js             │
              │  └─ (modul berikutnya)           │
              └──────────────────────────────────┘
```

### Urutan boot

1. `main.js` membuat `App` dan memanggil `boot()`.
2. Shell mengambil referensi DOM dan mengecat ikon/versi statis.
3. Dibuat layanan: `UI`, `PwaController`, `Router`, `LocalDatabase`, `ModuleRegistry`.
4. Database dibuka; nama profil dibaca dari `settings`.
5. `registry.load()` membaca manifest, mengimpor modul secara paralel, memanggil `setup()`.
6. Navigasi dan rute didaftarkan; router mulai menangani hash.
7. Shell ditampilkan, boot screen dihapus, peringatan boot ditampilkan bila ada.
8. Service worker diregistrasi dan aset modul dikirim untuk di-precache.
9. Pengingat backup diperiksa; database kosong tidak memicu toast. Badge notifikasi dihitung dari kondisi data saat ini.
10. Jika database gagal dibuka, shell menampilkan layar error fatal, bukan halaman kosong.

### Urutan navigasi

```text
hashchange
  → router membaca path
  → App.#prepareNavigation()
      · naikkan navigationId
      · tunggu cleanup view sebelumnya
      · abaikan jika sudah ada navigasi lebih baru
      · tutup semua dialog
      · perbarui judul, aria-live, nav aktif, scroll
  → render view / mount modul
  → jika navigationId berubah selama await, hasil dibuang + cleanup
  → simpan cleanup sebagai activeCleanup
```

Mekanisme `navigationId` mencegah render usang ketika pengguna berpindah halaman cepat saat modul masih memuat data.

---

## 4. Registry dan lifecycle modul

### 4.1 Manifest

`js/modules/modules.json` adalah satu-satunya titik komposisi fitur:

```json
{
  "manifestVersion": 1,
  "modules": [
    {
      "id": "tugas",
      "entry": "./tugas/index.js",
      "enabled": true,
      "assets": []
    },
    {
      "id": "keuangan",
      "entry": "./keuangan/index.js",
      "enabled": true
    }
  ]
}
```

Validasi yang dilakukan registry:

- `modules` harus array.
- `enabled: false` dilewati.
- `id` harus cocok dengan pola huruf kecil/angka/tanda hubung dan unik.
- `entry` wajib, harus berada di origin yang sama.
- Modul harus mengekspor default object dengan `id` yang sama, `name`, dan `mount()`.
- Aset tambahan hanya diterima dari origin yang sama.

Kegagalan satu modul tidak menggagalkan modul lain. `Promise.allSettled` dipakai untuk import, `setup()` dibungkus try/catch, dan kesalahan dicatat ke `registry.errors` untuk ditampilkan sebagai peringatan boot.

### 4.2 Fase hidup

| Fase | Frekuensi | Fungsi |
| --- | --- | --- |
| Import | sekali saat boot | Memuat kode modul, menyuntikkan `styles`, membuat metadata. |
| `setup(ctx)` | sekali saat boot | Registrasi event jangka panjang, warm-up cache, atau pekerjaan non-DOM. |
| `mount(ctx, container)` | setiap rute modul dibuka | Merender UI dan mengikat listener. |
| Teardown | setiap rute ditinggalkan | Menjalankan teardown hasil `mount`, `unmount(ctx)`, cleanup, dan abort signal. |

Konteks `setup()` bersifat jangka panjang (`ctx.signal === null`). Konteks `mount()` baru dibuat setiap kali modul dibuka dan memiliki `AbortSignal` sendiri. Ini mencegah modul memegang DOM lama atau listener ganda setelah navigasi berulang.

### 4.3 Context API

Modul menerima:

```text
ctx.module     metadata aman (id, name, description, version)
ctx.db         scope database modul
ctx.data(name) repository koleksi
ctx.ui         dialog/form/prompt/confirm/toast
ctx.bus        event bus
ctx.utils      util tanggal, ID, format, debounce, unduh
ctx.navigate   navigasi internal
ctx.signal     AbortSignal per mount
ctx.onCleanup  registrasi cleanup
ctx.on         event bus + auto-cleanup
```

Modul hanya dapat mengakses `db.scope(id)` miliknya. Repository adalah closure yang sudah mengikat `moduleId`; tidak ada parameter modul lain pada API repository.

### 4.4 Cleanup

Urutan teardown:

1. Fungsi yang dikembalikan `mount()`.
2. `unmount(ctx)`.
3. Seluruh cleanup yang didaftarkan via `ctx.onCleanup()`, urutan terbalik.
4. `AbortSignal` di-abort.

Semua langkah dibungkus try/catch agar kegagalan cleanup satu modul tidak menghalangi navigasi. Modul tetap disarankan memeriksa `ctx.signal.aborted` setelah operasi async sebelum menyentuh DOM. Operasi IndexedDB tidak dapat dibatalkan, tetapi hasilnya tidak boleh dipakai setelah unmount.

### 4.5 Ringkasan beranda

Jika modul mengekspor `getHomeSummary(ctx)`, registry memanggilnya saat beranda dirender atau saat event data berubah:

```js
return [{
  label: 'Tugas aktif',
  value: 4,
  hint: 'Lihat tenggat di modul Tugas.',
  tone: 'default', // default | success | warning | danger
  primary: true,
}];
```

Registry menambahkan `id`, `moduleId`, `moduleName`, dan `moduleIcon`. Beranda hanya menampilkan satu sorotan per modul, lalu membatasinya ke modul inti (`tugas`, `keuangan`) maksimal dua kartu; modul lain tetap tersedia lewat Menu. Modul dapat menandai kartu pilihannya dengan `primary: true`; jika tidak, kartu valid pertama yang dipakai. Kegagalan satu ringkasan tidak menggagalkan modul lain.

### 4.6 Error boundary `mount()`

`registry.mount()` tidak membiarkan error modul menjadi layar putih. Alurnya:

1. `mount()` dijalankan di dalam `Promise.resolve()` agar error sinkron ikut tertangkap.
2. Balapan dengan timeout 12 detik mencegah modul yang menggantung memblokir area konten.
3. Saat gagal, DOM parsial dibersihkan, cleanup modul dijalankan, konteks di-abort, dan error dicatat.
4. Event `core:module-mount-error` dipancarkan.
5. Shell menerima `onError` dan merender kartu error dengan tombol coba lagi. Jika tidak ada callback, registry merender fallback mandiri.
6. Pemanggil tetap menerima fungsi teardown yang aman, bukan exception.

```js
const cleanup = await registry.mount(module.id, content, {
  onError: ({ error, timedOut }) => {
    renderModuleError(content, module, error, timedOut);
  },
});
```

Kegagalan setelah mount, misalnya error di event listener, tidak tertangkap boundary ini. Modul tetap bertanggung jawab membungkus operasi async-nya dan memeriksa `ctx.signal.aborted`.

### 4.7 Modul Keuangan

Modul Keuangan memakai dua koleksi di namespace `keuangan`:

| Koleksi | Isi |
| --- | --- |
| `accounts` | Dompet dengan `name`, `kind` (`cash`/`ewallet`/`bank`), dan `openingBalance`. |
| `transactions` | Pemasukan, pengeluaran, atau transfer dengan `accountId`, `toAccountId`, `amount`, `date`, `category`, dan `note`. |

Saldo dihitung dari saldo awal ditambah seluruh transaksi. Transfer mengurangi saldo asal dan menambah saldo tujuan, sehingga total kekayaan tidak berubah. Form transaksi mengutamakan jenis, nominal, dompet, lalu catatan; tanggal diletakkan paling bawah karena biasanya sudah sesuai hari ini. Nominal ditulis dalam ribuan (`1` = Rp1.000, `2,5` = Rp2.500) tetapi tetap disimpan sebagai rupiah penuh. Dompet tujuan hanya muncul untuk transfer. Kategori dihapus dan digabung ke catatan. Laporan menampilkan komposisi pengeluaran per dompet pada periode terpilih; grafik donut dan batang dirender oleh helper core `chart.js`.

### 4.8 Catat cepat

Modul dapat mengekspor `quickAdd(ctx)` untuk menyediakan formulir singkat yang bisa dibuka dari halaman mana pun. Registry menyediakan:

- `registry.quickActions` berisi daftar modul yang punya `quickAdd()`;
- `registry.runQuickAdd(moduleId)` memanggil method tersebut dengan konteks modul jangka panjang.

Shell menampilkan tombol **Catat** di topbar dan mendengarkan `Alt+N`. Jika hanya ada satu aksi, formulir langsung dibuka. Jika ada beberapa modul, shell menampilkan pilihan singkat lebih dulu. Modul bertanggung jawab penuh atas form dan penyimpanan, misalnya Tugas memakai `ctx.ui.form()` lalu `ctx.data('tasks').create()`.

Karena `quickAdd()` memakai konteks `setup()` yang tidak memiliki `AbortSignal` per-mount, method ini tidak boleh menyentuh DOM modul yang mungkin sudah dilepas. Setelah data berubah, event `core:data-changed` membuat Tugas yang sedang terbuka menyegarkan daftar. Shortcut PWA `./?quick=1` membuka formulir yang sama setelah boot, lalu query dibersihkan dari URL.

### 4.9 Helper core lintas modul

Tiga helper core dipakai modul dan views tanpa menambah dependensi:

| Helper | Tanggung jawab |
| --- | --- |
| `core/chart.js` | `donutChart()` dan `barChart()` berbasis SVG murni, `viewBox`, tooltip `<title>`, legenda, dan tabel tersembunyi untuk grafik batang. |
| `core/notifications.js` | Cek dukungan, izin, tampil via service worker atau `new Notification`, penjadwalan timer, dan pembatalan. |
| `core/persistence.js` | `navigator.storage.persist()`, estimasi pemakaian, metadata ekspor, dan pengingat backup 30/7 hari. |

```js
import { barChart } from '../../core/chart.js';

panel.replaceChildren(barChart(groups, {
  series: [
    { key: 'income', label: 'Masuk', color: '#34d399' },
    { key: 'expense', label: 'Keluar', color: '#fb7185' },
  ],
  formatValue: (value) => `Rp${value}`,
}));
```

`notifications.schedule()` hanya menerima jadwal dengan delay positif dan di bawah batas timer browser. Izin diminta dari gestur pengguna. Timer tidak hidup setelah PWA ditutup; push server atau background sync di luar cakupan.

`persistence.js` membutuhkan database penuh (`getMeta`, `setMeta`, `countRecords`), jadi helper ini dipakai shell dan views, bukan `ctx.db` yang scoped ke satu modul. Database kosong tidak memicu pengingat ekspor.

### 4.10 Notifikasi modul

Modul dapat mengekspor `getNotifications(ctx)` untuk menyumbang item ke pusat notifikasi. Kontraknya sengaja tidak menyimpan pesan: notifikasi adalah **turunan kondisi data saat ini**, sehingga tidak ada status "sudah dibaca", tabel notifikasi, atau sinkronisasi.

```js
async getNotifications(ctx) {
  const tasks = await ctx.data('tasks').list();
  const overdue = tasks.filter((task) => !task.done && isOverdue(task));

  if (overdue.length === 0) return [];
  return [{
    id: 'tugas-overdue',
    icon: 'alert',           // nama ikon core atau markup SVG
    title: `${overdue.length} tugas lewat tenggat`,
    text: 'Buka modul Tugas untuk menindaklanjuti.',
    tone: 'danger',          // default | warning | danger
    path: '/modul/tugas',
  }];
}
```

`registry.getNotifications()` memanggil semua modul yang menyediakan method tersebut secara paralel dengan `Promise.allSettled`, lalu menormalkan item:

| Field | Normalisasi |
| --- | --- |
| `id` | String tidak kosong, atau `<moduleId>-<index>` bila kosong. |
| `source` | Selalu nama modul. |
| `icon` | Ikon item (nama atau SVG), fallback ikon modul. |
| `title` | Wajib; item tanpa judul dilewati. |
| `text` | String opsional, fallback string kosong. |
| `tone` | `default`, `warning`, atau `danger`. |
| `path` | Rute internal yang diawali `/`, fallback `/modul/<moduleId>`. |

Kegagalan satu modul dicatat dan tidak menggagalkan hasil modul lain. Shell menambahkan pengingat backup bila `getBackupReminder()` menyatakan `due`, lalu menghitung badge dari total item. Karena badge memakai `due` (bukan `shouldRemind`), menunda toast tidak menyembunyikan item dari pusat notifikasi. Refresh badge dipicu saat boot, debounce 450 ms setelah `core:data-changed`, saat sheet dibuka, setelah ekspor backup, dan setelah pengingat boot ditunda.

### 4.11 Modul Latihan Soal

Modul Latihan Soal sengaja tidak menyediakan editor soal. Paket soal berasal dari file JSON yang divalidasi, lalu disimpan sebagai satu dokumen di koleksi `banks`; hasil pengerjaan masuk ke koleksi `attempts`.

| Koleksi | Isi |
| --- | --- |
| `banks` | `title`, `subject`, `description`, `questions[]`, `sourceName`, `importedAt`. Setiap item `questions` berisi `question`, `options[]`, `answer`, dan `explanation`. |
| `attempts` | `bankId`, `bankTitle`, `subject`, `correct`, `total`, `percent`, `durationMs`, dan `completedAt`. |
| `sessions` | Satu dokumen per paket yang sedang dikerjakan: `bankId`, `bankTitle`, snapshot `questions[]`, `answers[]`, `index`, `startedAt`, dan `savedAt`. |

Validasi impor menolak file di atas 2 MB, JSON rusak, paket tanpa soal, lebih dari 300 soal, soal tanpa pertanyaan, pilihan kurang dari 2 atau lebih dari 6, pilihan kosong, serta `answer` di luar jangkauan. `answer` menerima indeks berbasis nol, huruf pilihan (`"A"`–`"F"`), atau teks pilihan yang sama. `format` dan `formatVersion` opsional, tetapi bila diisi harus dikenali; versi format yang lebih baru ditolak. Judul kosong memakai nama file sebagai cadangan.

Alur UI berjalan di dalam satu mount modul:

```text
daftar paket + riwayat
  → impor JSON (file picker) atau unduh contoh
  → mulai latihan (sesi baru atau lanjutkan sesi tersimpan)
      → satu soal per layar
      → pilih jawaban → simpan sesi → umpan balik + penjelasan
      → soal berikutnya → simpan sesi
  → hasil: persentase, jumlah benar, tinjau jawaban
  → hapus sesi → simpan attempt → kembali ke daftar
```

Skor dihitung dari perbandingan indeks jawaban yang dipilih dengan `question.answer` pada snapshot sesi. Setiap percobaan disimpan sebagai dokumen baru; menekan **Ulangi latihan** mengacak ulang urutan soal dan pilihan, lalu memulai sesi baru dengan snapshot sendiri sehingga penilaian dan tinjauan tetap konsisten meski urutan berbeda.

Progres disimpan ke koleksi `sessions` pada setiap jawaban dan perpindahan soal. Saat modul dibuka lagi, snapshot divalidasi terhadap paket asli: teks soal harus cocok, pilihan harus permutasi yang sama, dan indeks jawaban harus menunjuk teks kunci yang benar. Snapshot yang tidak lagi cocok (misalnya karena data berubah) dibuang, lalu sesi baru dimulai. Satu paket hanya memiliki satu sesi aktif; menyelesaikan latihan atau memilih **Mulai ulang** menghapus sesi tersebut. Tombol **Ulangi** di layar soal memakai pola tahan ±1,2 detik agar tidak terpicu oleh sentuhan tidak sengaja. Menghapus paket hanya menghapus dokumen `banks`; riwayat tetap ada karena menyimpan `bankTitle` sendiri. Tombol **Hapus riwayat** memanggil `attempts.clear()` setelah konfirmasi. Riwayat diurutkan dari `completedAt` terbaru dan delapan item teratas ditampilkan.

Karena paket dapat berisi banyak soal dalam satu dokumen, modul ini tidak membutuhkan index database tambahan. Semua data tetap berada di namespace modul `latihan` dan ikut serta dalam ekspor/impor backup universal.

---

## 5. Strategi skema data universal

### 5.1 Tiga store inti

| Store | Key path | Isi |
| --- | --- | --- |
| `records` | `_key` | Dokumen generik semua modul. |
| `settings` | `key` | Pengaturan aplikasi. |
| `meta` | `key` | Metadata internal. |

Tidak ada object store per modul. Menambah modul tidak menambah store, tidak menaikkan versi database, dan tidak memerlukan upgrade callback baru.

### 5.2 Bentuk dokumen

```json
{
  "_key": "tugas::tasks::0f0f07c6-...",
  "_module": "tugas",
  "_collection": "tasks",
  "_id": "0f0f07c6-...",
  "_data": {
    "title": "Latihan aljabar",
    "done": false,
    "schemaVersion": 1
  },
  "_createdAt": "2026-10-26T12:00:00.000Z",
  "_updatedAt": "2026-10-26T12:00:00.000Z"
}
```

Kepada modul, repository mengembalikan bentuk publik:

```json
{
  "title": "Latihan aljabar",
  "done": false,
  "schemaVersion": 1,
  "id": "0f0f07c6-...",
  "createdAt": "2026-10-26T12:00:00.000Z",
  "updatedAt": "2026-10-26T12:00:00.000Z"
}
```

Metadata inti (`id`, `createdAt`, `updatedAt`) tidak dapat ditimpa oleh isi `_data`.

### 5.3 Index

| Index | Key path | Kegunaan |
| --- | --- | --- |
| `_scope` | `["_module", "_collection"]` | Query utama per koleksi modul. |
| `_module` | `_module` | Inspeksi/agregasi per modul. |
| `_updatedAt` | `_updatedAt` | Urutan/riwayat lintas modul bila diperlukan. |

`_key` adalah primary key dan otomatis unik. Isolasi modul ditegakkan di API dan index scope, bukan dengan memisahkan fisik data.

### 5.4 Mengapa tidak perlu migrasi saat menambah modul

- Bentuk dokumen selalu sama; yang berubah hanya isi `_data`.
- Nama koleksi adalah data, bukan skema database.
- Semua modul memakai kode repository yang sama.
- Versi database hanya berubah jika **inti** menambah store/index baru, bukan saat fitur baru memakai `records`.

Konsekuensi yang diterima:

- Query hanya berdasarkan scope, lalu difilter/diurutkan di memori. Untuk data personal (ratusan catatan) ini cepat dan sederhana.
- Tidak ada index khusus per modul. Jika suatu saat dibutuhkan, lihat jalur evolusi di bagian 12.
- Validasi bentuk isi `_data` adalah tanggung jawab modul. Backup hanya memvalidasi envelope dokumen.

### 5.5 Evolusi skema data modul

Setiap modul dapat menyimpan `schemaVersion` di `_data` dan melakukan migrasi lambat saat membaca:

```js
const tasks = await ctx.data('tasks').list();

for (const task of tasks) {
  if ((task.schemaVersion ?? 1) >= 2) continue;
  await ctx.data('tasks').update(task.id, {
    ...task,
    remind: task.remind !== false,
    schemaVersion: 2,
  });
}
```

Pola ini tidak mengubah skema IndexedDB. Modul bertanggung jawab menjaga idempotensi migrasi dan menangani data parsial.

### 5.6 Backup dan import

Format backup memakai envelope append-only:

```json
{
  "format": "asisten-pribadi-siswa-backup",
  "formatVersion": 1,
  "appVersion": "1.5.0",
  "databaseVersion": 1,
  "exportedAt": "...",
  "counts": { "records": 12, "settings": 2 },
  "records": [],
  "settings": []
}
```

Alur import:

1. File dibaca di UI; batas 25 MB.
2. JSON diparse.
3. `validateBackupPayload()` memeriksa format, versi, envelope record, `_key`, ID modul, dan nama koleksi.
4. Transaksi readwrite tunggal dijalankan.
5. Mode `merge` menimpa record dengan `_key` yang sama dan mempertahankan sisanya.
6. Mode `replace` mengosongkan `records` dan `settings` lebih dulu.
7. Jika penulisan gagal (termasuk data yang tidak bisa di-clone), transaksi abort dan perubahan dirollback.
8. Event `DATA_IMPORTED` dan `DATA_CHANGED` dipancarkan setelah commit.

Backup yang dibuat versi aplikasi lebih baru ditolak. Perubahan format di masa depan harus menaikkan `formatVersion` dan menyediakan konversi, bukan mengubah arti versi lama.

Metadata `backup.lastExportAt` diisi setelah unduhan JSON berhasil dibuat. `backup.lastReminderAt` dipakai untuk snooze 7 hari. `countRecords()` membaca jumlah seluruh dokumen modul; angka nol menonaktifkan pengingat agar instalasi baru tidak langsung diminta membuat backup.

---

## 6. Routing, shell, dan UI

### 6.1 Hash router

Rute:

```text
#/                  Beranda
#/menu              Menu (halaman penuh, berisi semua modul)
#/cari              Pencarian nama/deskripsi modul
#/modul/:id         Modul
#/pengaturan        Pengaturan
fallback            Halaman tidak ditemukan
```

Hash dipilih karena:

- tidak membutuhkan rewrite server;
- aman untuk hosting statis dan offline;
- bookmark/back/forward browser tetap bekerja;
- tidak ada konflik start URL PWA di subfolder.

Konsekuensi: anchor in-page seperti skip-link tidak boleh dibiarkan menjadi rute. Link “Lewati ke konten utama” menangani klik secara eksplisit untuk memfokuskan `<main>`, bukan mengubah hash.

### 6.2 Shell

Shell bertanggung jawab atas:

- boot dan layar fatal;
- header aplikasi ringkas: judul halaman di kiri, tombol kembali kondisional (hanya rute non-top-level), ikon Cari, lonceng notifikasi dengan badge, dan avatar profil;
- sidebar tetap pada layar 1024px ke atas: merek, navigasi ruang, daftar modul, pencarian, dan pengaturan;
- bottom nav native dengan 3 tab tetap: **Beranda**, **Menu**, dan **Pengaturan** (disembunyikan saat sidebar aktif);
- halaman Menu penuh berisi satu kartu untuk setiap modul aktif ditambah satu catatan "Ruang untuk modul berikutnya" tanpa kontrol (bukan dialog); tab Menu tetap aktif saat rute `/modul/*` dibuka;
- halaman pencarian `#/cari` yang hanya mencocokkan nama dan deskripsi modul, dengan query yang dipertahankan saat kembali dari modul;
- pusat notifikasi bottom sheet yang merangkum notifikasi modul dan pengingat backup secara live;
- tombol catat cepat mengambang (FAB), pintasan `Alt+N`, dan shortcut PWA;
- judul dokumen dan pengumuman `aria-live`;
- banner offline di bawah header;
- penyesuaian field fokus di atas keyboard layar melalui `visualViewport` dan `interactive-widget=resizes-content`;
- guard navigasi dan cleanup;
- toast pembaruan PWA;
- pengingat backup saat boot;
- ringkasan Tugas dan Keuangan pada Beranda.

### 6.2.1 Pencarian dan kartu modul

`views/search.js` merender input pencarian, ringkasan hasil `aria-live`, dan daftar hasil. Pencocokan memakai normalisasi huruf kecil + penghapusan diakritik, lalu `includes()` pada `module.name` dan `module.description`. Isi catatan pengguna tidak pernah dibaca atau diindeks. Enter membuka hasil pertama; Escape menghapus query atau melepas fokus; tombol hapus mengembalikan fokus ke input. Shell menyimpan query terakhir di memori (`#searchQuery`) agar pencarian tetap terisi saat pengguna membuka modul lalu menekan kembali.

Kartu modul diekstrak ke `views/module-list.js` dan dipakai bersama oleh Menu dan pencarian. Satu sumber komponen mencegah tampilan dan tautan antarhalaman menyimpang. Menu memakai varian `layout: 'grid'`: di mobile kartu tampil sebagai baris horizontal, di layar lebar menjadi tiga kolom. Sesudah kartu modul, Menu menampilkan satu catatan lembut "Ruang untuk modul berikutnya" tanpa tombol atau tautan. Pencarian tetap memakai kartu baris.

### 6.2.2 Pusat notifikasi

Lonceng di header membuka `UI.dialog({ layout: 'sheet' })`. Shell memanggil `registry.getNotifications()` dan `getBackupReminder()` setiap kali sheet dibuka, lalu merender daftar item. Item tanpa notifikasi menampilkan empty state "Semua beres". Setiap baris adalah tombol yang menutup sheet dan menavigasi ke `path` item. Badge dihitung dari jumlah item dan disembunyikan saat nol; angka di atas sembilan ditampilkan sebagai `9+`. Detail kontrak modul ada di bagian 4.10.

Badge diperbarui saat boot, setelah `core:data-changed` (debounce 450 ms agar perubahan beruntun tidak memicu banyak pembacaan IndexedDB), saat sheet dibuka, setelah ekspor backup dari Pengaturan, dan setelah snooze pengingat backup saat boot. Dengan begitu badge dan isi sheet selalu mencerminkan data saat ini tanpa tabel status baca.

Shell tidak mengetahui fitur Tugas. Ia hanya melihat metadata modul dan kontrak notifikasi dari registry.

### 6.2.3 Shell desktop dan Beranda

`index.html` berisi markup sidebar sekali; `shell.js` mengisi `#sidebar-nav` dari registry dengan kunci `home`, `menu`, `search`, `module:<id>`, dan `settings`. Kunci yang sama dipakai `#updateActiveNavigation` untuk status aktif dan `aria-current`. Sidebar memakai identitas hijau gelap di kedua tema, sehingga warnanya dipatok lewat variabel `--sidebar-*` dan bukan token teks tema. Header aplikasi disembunyikan hanya pada rute `/` di desktop (`body.is-home`); rute lain tetap memakai header dan tombol kembali.

`views/home.js` merender satu markup yang dipakai mobile dan desktop: blok sapaan hijau tua, dua kartu ringkasan, dan kalimat hari ini. Sapaan mengikuti jam perangkat dan nama profil. Ringkasan diambil dari `registry.getSummaries()` dan dibatasi ke modul `tugas` serta `keuangan`; kartu menampilkan jumlah tugas aktif dengan peringatan tenggat, dan total saldo dengan jumlah dompet. Tidak ada angka contoh atau dashboard terpisah. Kalimat hari ini adalah kutipan tokoh nyata dengan nama penulis, dipilih stabil berdasarkan tanggal perangkat. Pengingat "data tersimpan di perangkat" berada di Pengaturan, bukan di Beranda.

`views.css` mengatur permukaan kartu tanpa garis, sudut 18px, bayangan tipis, ikon dalam lingkaran, dan aksen hijau daun. Di mobile, `native.css` membuat header aplikasi dan blok sapaan menyatu sebagai satu bidang hijau tua dengan `body.is-home`. Di desktop, area Beranda dibatasi 680px dan dipusatkan agar isi tetap sama seperti mobile tanpa melebar berlebihan. Pada 1440x900 Beranda muat tanpa menggulir. Override shell desktop (lebar penuh, sidebar 276px, header tersembunyi di beranda) juga berada di `native.css` karena file itu dimuat setelah `views.css`.

### 6.3 UI service

Tidak ada dialog native. Semua lewat `UI`:

| Method | Hasil |
| --- | --- |
| `ui.dialog(options)` | Promise berisi nilai aksi atau `null`. |
| `ui.confirm(options)` | `true`/`false`. |
| `ui.form(options)` | Object nilai atau `null`. |
| `ui.prompt(options)` | String atau `null`. |
| `ui.toast(message, options)` | Handle dengan `dismiss()`. |

Fitur aksesibilitas:

- `role="dialog"`, `aria-modal`, `aria-labelledby`/`aria-describedby`.
- Fokus awal di field/aksi yang ditentukan.
- Focus trap saat Tab/Shift+Tab.
- Escape dan klik backdrop menutup jika `dismissible`.
- `#app-shell` diberi `inert` selama dialog terbuka.
- Fokus dikembalikan ke pemicu setelah dialog tertutup.
- Form memakai label eksplisit, `aria-invalid`, error per field, `aria-required`, dan fokus ke field tidak valid pertama.
- `ui.form()` mendukung `visibleWhen(values)` untuk field kondisional, label/helper/preview dinamis, serta tipe `choice` berupa tombol radio bergaya segmented dengan navigasi panah, Home, dan End.
- Field teks yang difokuskan digeser ke atas keyboard layar memakai `visualViewport`; meta viewport memakai `interactive-widget=resizes-content`.
- Tombol hapus data memakai pola tahan ±1,5 detik dan mendukung pointer serta Space/Enter.

Keamanan render:

- Input pengguna selalu masuk lewat `textContent`/atribut properti.
- `innerHTML` hanya untuk ikon internal dan markup modul tepercaya.
- CSS modul disuntikkan lewat `style.textContent`, bukan HTML.

### 6.4 Sistem visual native

- **Tailwind build-time** - utilitas Tailwind dipakai di markup baru. Preflight dimatikan agar reset lama dan gaya modul tetap kompatibel. Hasil build disimpan di `public/styles/tailwind.css`; runtime tidak memuat framework JavaScript.
- **Fixed viewport** - `html`, `body`, dan `.app-root` mengunci tinggi layar. Hanya `.app-main` yang menggulir, sehingga header dan bottom nav selalu terlihat.
- **Mobile shell** - di bawah 1024px, lebar maksimal `28rem`, di tengah, dengan bayangan dan sudut membulat. Safe area atas/bawah memakai `env(safe-area-inset-*)`.
- **Desktop shell** - mulai 1024px, `#app-shell` melebar penuh tanpa kartu, sidebar 276px tetap, bottom nav dan FAB disembunyikan, dan `.app-main` menggeser ke kanan sidebar. Beranda memakai blok sapaan hijau tua dan ringkasan data nyata yang sama seperti mobile; rute lain dibatasi 1000px agar baris teks tetap nyaman dibaca.
- **Header** - tinggi ringkas; judul di kiri, tombol kembali hanya pada rute dalam, ikon Cari, lonceng notifikasi dengan badge, dan avatar profil di kanan. Status koneksi dipindah ke banner offline tipis di bawah header.
- **Bottom navigation** - 3 tab tetap (Beranda, Menu, Pengaturan) dengan indikator aktif; tab Menu mencakup rute modul, sedangkan rute Cari tidak mengaktifkan tab mana pun.
- **Pencarian** - halaman `#/cari` dengan input besar, ringkasan hasil, empty state, dan kartu modul yang sama dengan Menu.
- **Notifikasi** - bottom sheet berisi baris bertone (`default`/`warning`/`danger`), sumber, dan panah navigasi; badge kecil di lonceng memakai kontras dua tema.
- **Bottom sheet** - `UI.dialog()` default memakai `layout: 'sheet'`. Panel muncul dari bawah, memiliki drag handle, sudut atas membulat, dan padding safe area. Dialog lama di tengah layar tidak dipakai lagi.
- **Feedback & loading** - tombol dan kartu memakai `active:scale-*`; skeleton shimmer dipakai untuk route, ringkasan beranda, dan daftar modul.
- **Tipografi** - tumpukan font sistem (`-apple-system`, Segoe UI, Roboto, Helvetica, Arial) dengan hierarki kontras, tracking negatif pada judul, dan angka tabular untuk nilai uang.
- **Tema** - `ThemeController` menyimpan mode `system`, `light`, atau `dark` di `localStorage` (`asisten.theme`). Skrip inline di `<head>` menerapkan tema sebelum CSS dimuat agar tidak ada kedipan. Token warna berbasis kanal RGB (`--canvas-rgb`, `--ink-rgb`, `--brand-rgb`, dst.) membuat utilitas Tailwind seperti `text-ink/60` dan `bg-brand/10` bekerja di kedua tema; `prefers-color-scheme` didengarkan saat mode `system` aktif.

---

## 7. PWA dan strategi cache

### 7.1 Lapisan

1. **Web app manifest** - nama, ikon, warna, mode standalone, dan shortcut **Catat cepat** (`./?quick=1`).
2. **Service worker** - precache, runtime cache, fallback offline.
3. **PwaController** - registrasi, deteksi update, prompt instalasi, pesan cache aset modul.

### 7.2 Strategi runtime

```text
Navigasi / HTML / JS / CSS / JSON / manifest
  online  → fetch no-cache (revalidasi) → simpan salinan → tampilkan
  offline → cache request → fallback index.html → halaman darurat 503

Gambar / font / ikon
  cache   → tampilkan segera
  network → perbarui cache di latar (stale-while-revalidate)
```

Klik notifikasi ditangani `notificationclick`. Service worker membuka URL dari payload, memfokuskan jendela yang sudah ada, lalu memakai `client.navigate()` bila tersedia. Fallback `postMessage` dipakai untuk browser yang tidak menyediakan navigasi dari `WindowClient`.

Halaman darurat 503 ditulis langsung di `sw.js` tanpa aset eksternal. Halaman itu membaca `localStorage` tema yang sama (`asisten.theme`) dan preferensi sistem sebelum merender, sehingga warna mengikuti tema pilihan pengguna meskipun aplikasi utama belum tersedia offline.

Alasan:

- **Bukan cache-first untuk kode:** perubahan JS/CSS harus terlihat saat online.
- **Bukan network-only:** aplikasi harus tetap berjalan offline.
- **Bukan SWR untuk kode:** SWR bisa menampilkan versi lama satu sesi lagi.
- **`cache: 'no-cache'`:** memaksa revalidasi HTTP agar `max-age` dari host tidak mengalahkan strategi service worker.
- **SWR untuk visual:** tampilan instan, pembaruan tidak mendesak.

### 7.3 Instalasi dan update

Saat install:

1. Buka cache versi saat ini.
2. `addAll()` seluruh `CORE_ASSETS`.
3. Baca `modules.json` dari jaringan.
4. Precache entry dan `assets` setiap modul.
5. Jika aset modul gagal, instalasi inti tetap berhasil; modul diambil saat online.

Saat activate:

1. Hapus cache dengan prefix aplikasi yang bukan versi aktif.
2. `clients.claim()` agar halaman terkontrol.

Saat ada versi baru:

1. `updatefound` → worker baru `installed`.
2. PwaController menampilkan toast “Versi baru tersedia”.
3. Pengguna memilih **Muat ulang**.
4. Halaman mengirim `SKIP_WAITING`; worker baru mengambil alih.
5. `controllerchange` memicu reload (dengan timeout pengaman).

Menaikkan `CACHE_NAME` disarankan pada rilis besar agar cache offline lama dibersihkan. Saat ini cache memakai `asisten-pribadi-siswa-static-v1.6.0`. Perubahan kode rutin tetap terdeteksi lewat network-first + revalidasi.

### 7.4 Precache modul tanpa mengedit SW

`sw.js` tidak mengetahui daftar modul. Ia membaca manifest yang sama dengan registry. Karena itu:

- menambah modul = tambah file + entri manifest;
- aset modul ikut di-precache;
- file inti baru tetap perlu ditambahkan ke `CORE_ASSETS`, tetapi itu perubahan inti, bukan perubahan modul.

---

## 8. Penanganan kesalahan dan ketahanan

| Skenario | Perilaku |
| --- | --- |
| IndexedDB gagal dibuka | Layar fatal dengan penjelasan dan tombol reload; boot screen disembunyikan. |
| Manifest modul gagal | Aplikasi tetap berjalan tanpa modul; toast peringatan. |
| Satu modul gagal import/setup | Modul itu dilewati; modul lain tetap aktif; error dicatat. |
| Modul gagal mount | Kartu error di area konten dengan tombol coba lagi; data tetap aman. |
| `mount()` melewati 12 detik | Timeout, cleanup, abort, lalu kartu error; shell tetap hidup. |
| Route handler error | Ditangkap router; toast error; shell tetap hidup. |
| Ringkasan beranda gagal | Hanya ringkasan modul itu yang hilang. |
| Data berubah di tab lain | `onversionchange` menutup koneksi dan menampilkan toast reload. |
| Service worker gagal registrasi | Aplikasi tetap berjalan; pengaturan menampilkan mode offline tidak aktif. |
| Impor rusak | Ditolak sebelum transaksi atau dirollback; data lama utuh. |
| Penyimpanan tidak mendukung estimasi/persist | UI menampilkan fallback, bukan error fatal. |

Pola umum: **kegagalan fitur tidak boleh menjatuhkan shell**, dan **kegagalan tulis tidak boleh merusak data lama**.

---

## 9. Privasi dan keamanan

- Tidak ada endpoint data, analytics, iklan, atau akun.
- Permintaan jaringan hanya untuk aset aplikasi sendiri dan modul same-origin.
- Registry menolak entry/asset lintas origin.
- Data tersimpan di IndexedDB dan dapat diekspor sebagai JSON.
- Backup divalidasi secara ketat sebelum ditulis.
- Semua teks pengguna dirender dengan `textContent`.
- Service worker hanya menangani GET same-origin.
- Notifikasi dibuat secara lokal; tidak ada push token atau server notifikasi.
- Modul adalah batas kepercayaan: modul dapat menjalankan kode arbitrer. Hanya gunakan modul yang dipercaya.
- Enkripsi at-rest tidak disediakan; keamanan bergantung pada proteksi profil browser/perangkat.
- CSP ketat belum dipasang karena modul menyuntikkan CSS inline; ini dapat ditambahkan sebagai hardening lanjutan dengan nonce/hash bila arsitektur modul diubah.

---

## 10. Performa

- Tidak ada framework atau bundler; muatan awal sekitar 320 KB kode/teks inti dan modul sebelum kompresi host.
- Modul diimpor hanya saat boot (bukan saat build), tetapi tetap di-precache agar offline.
- Data dibaca per koleksi; jumlah data personal kecil sehingga filter/urut di memori memadai.
- Aset visual memakai SWR agar navigasi terasa instan.
- Font memakai font sistem; tidak ada permintaan font eksternal.
- Animasi menghormati `prefers-reduced-motion`.

Jika jumlah data tumbuh besar, kandidat optimasi:

1. Pagination/limit pada repository.
2. Index tambahan per kebutuhan via versi database baru.
3. Cache ringkasan di memori dengan invalidasi event.
4. Pindah filter berat ke worker.

---

## 11. Jalur evolusi

### Menambah modul biasa

Tidak ada perubahan inti dan tidak ada migrasi. Cukup file modul + manifest.

### Modul membutuhkan index khusus

Jika pencarian per field sudah lambat:

1. Naikkan `APP_INFO.dbVersion`.
2. Di `#upgrade()`, tambahkan index baru dengan guard `if (!store.indexNames.contains(...))`.
3. Index tetap berada di store `records`; tidak perlu store baru.
4. Upgrade bersifat aditif dan tidak menghapus data.

### Sinkronisasi multi-perangkat

Belum ada. Jika ditambahkan, rekomendasi:

- jangan jadikan IndexedDB sumber kebenaran tunggal;
- tambahkan modul sinkronisasi terpisah dengan outbox/change log;
- gunakan `_updatedAt` dan ID stabil untuk resolusi konflik;
- enkripsi end-to-end sebelum data keluar perangkat.

### Enkripsi lokal

Dapat ditambahkan di lapisan repository (`_data` dienkripsi) atau seluruh record. Konsekuensinya index/filter di memori dan backup harus mendukung format terenkripsi. Belum diimplementasikan.

### Notifikasi/pengingat

Izin Notification diminta dari gestur pengguna. Helper `core/notifications.js` memakai service worker lebih dulu, lalu fallback `new Notification`. Pengingat tenggat dijadwalkan pukul 07.30 pada tanggal tenggat dan disimpan sekali lewat koleksi `reminder_log`. Pusat notifikasi di header bersifat live dan terpisah dari penjadwalan ini: isinya dihitung ulang dari kondisi data, bukan pesan yang disimpan.

Keterbatasan: timer hidup selama halaman terbuka. Saat PWA ditutup, browser tidak menjamin timer berjalan. Pengingat yang benar-benar terjadwal saat aplikasi mati memerlukan push server atau background sync yang didukung browser, di luar cakupan versi ini.

### Peningkatan UI form

`ui.form()` mendukung text, textarea, select, choice (tombol pilihan/radio), checkbox, date, number, tel, url, email, dan search. Field dapat memakai `visibleWhen(values)` untuk tampil kondisional, label/helper/preview berupa fungsi, serta validasi field yang otomatis dilewati saat tersembunyi. Radio, file, dan field majemuk lain dapat ditambahkan tanpa mengubah modul yang sudah ada.

---

## 12. Pengujian dan verifikasi

Yang sudah diverifikasi:

- **Sintaks:** seluruh modul JS, `sw.js`, JSON manifest.
- **Database (`fake-indexeddb`):** CRUD, isolasi modul/koleksi, pengurutan, hitung, clear, settings, meta, `countRecords()`, ekspor/impor merge/replace, validasi backup, rollback impor gagal, persistensi setelah reopen.
- **Integrasi DOM (jsdom):** boot aplikasi, ringkasan beranda, navigasi, catat cepat dari FAB dan `Alt+N`, mount modul, tambah/edit/centang/hapus/undo tugas, filter, form kustom, validasi, dialog, toast, prompt profil, skip-link, fokus/inert, pengingat tugas, dompet, transaksi, transfer, laporan, grafik, status backup, data tersimpan.
- **Fitur core:** donut/bar chart dan sanitasi label, error boundary `mount()` termasuk timeout/cleanup/onError, pemilihan satu ringkasan per modul, `quickActions`/`runQuickAdd`, pengingat backup 30/7 hari, serta penjadwalan notifikasi.
- **Navigasi dan shell:** 3 tab tetap, tab Menu aktif pada rute modul, tombol kembali kondisional, pencarian nama/deskripsi modul (empty state, Enter, query dipertahankan), pusat notifikasi live dengan badge yang mengikuti perubahan data, normalisasi kontrak `getNotifications`, dan banner offline.
- **Beranda dan Menu (Playwright/Chromium):** viewport 360x800, 390x844, 768x1024, dan 1440x900 pada tema terang/gelap tanpa overflow horizontal atau teks terpotong; header sapaan menyatu di mobile; 1440x900 muat satu layar; kontras teks minimal 4.5:1; cincin fokus 2px terlihat; kartu ringkasan dan kartu Menu membuka modul; catat cepat terbuka dari tombol sapaan maupun `Alt+N` dan Escape menutupnya.
- **Tema:** mode Sistem/Terang/Gelap tersimpan di `localStorage`, mengikuti perubahan media query pada mode Sistem, dan diterapkan sebelum CSS dimuat.
- **Latihan Soal:** impor JSON valid, penolakan JSON/format jawaban tidak valid, alur soal–umpan balik–hasil, perhitungan skor, penyimpanan riwayat setelah reload, ringkasan beranda, serta hapus paket tanpa menghapus riwayat.
- **Service worker (harness):** install precache, pembacaan manifest modul, activate cleanup, network-first online/offline, fallback index, halaman darurat, SWR gambar, cache via message, `notificationclick`, `SKIP_WAITING`.
- **Aset:** semua referensi HTML, manifest, dan `CORE_ASSETS` merespons 200 pada server HTTP lokal.
- **CSS:** parsing dengan PostCSS; tidak ada variabel CSS yang tidak terdefinisi.

Yang belum dicakup otomatis:

- Uji visual lintas ukuran layar dan browser nyata.
- Instalasi PWA di HTTPS nyata dan perilaku update lintas versi.
- Safari/iOS quirks (storage eviction, standalone mode, install prompt).
- Uji beban data besar.
- Audit aksesibilitas dengan screen reader.

Lakukan smoke test perangkat sebelum rilis produksi.

---

## 13. Utang teknis dan rekomendasi berikutnya

1. **CI test** - bawa harness DB/UI/SW ke repositori dengan `package.json` dev-only dan jalankan di CI.
2. **Content Security Policy** - perlu strategi nonce/hash untuk CSS modul.
3. **Uji browser E2E** - Playwright di Chromium/WebKit/Firefox.
4. **Mode replace di UI backup** - saat ini hanya tersedia via API.
5. **Versioning cache otomatis** - hubungkan `CACHE_NAME` dengan versi rilis.
6. **Validasi data per modul** - envelope aman, tetapi isi `_data` tetap tanggung jawab modul.
7. **Pagination repository** - penting jika data bertambah besar.
8. **Pembersihan gaya modul** - saat ini CSS modul tetap di `<head>` setelah unmount; tidak berbahaya, tetapi bisa dikelola untuk hot-reload modul di masa depan.
9. **Abort lebih awal** - signal saat ini di-abort setelah cleanup; modul tetap harus memeriksa `aborted` sebelum menyentuh DOM.
10. **Timer tenggat** - label “hari ini/terlambat” baru diperbarui saat render; timer tengah malam dapat ditambahkan.
11. **Uji notifikasi nyata** - izin, service worker `showNotification`, dan klik notifikasi perlu diuji di Chromium/WebKit perangkat nyata.
12. **Notifikasi multi-tab** - dua tab dapat menjadwalkan timer yang sama; perlu koordinasi leader tab atau BroadcastChannel jika menjadi masalah.

---

## 14. Peta file inti

Seluruh jalur runtime di tabel ini berada di dalam web root `public/`. Dokumentasi (`README.md`, `docs/`) berada di akar repositori dan tidak disajikan ke browser.

| File | Tanggung jawab |
| --- | --- |
| `js/main.js` | Titik masuk, membuat `App`. |
| `js/app/shell.js` | Composition root, boot, navigasi, header, pencarian, pusat notifikasi, halaman Menu, catat cepat, lifecycle, error state. |
| `js/core/config.js` | Identitas, nama DB, URL manifest. |
| `js/core/db.js` | Skema universal, transaksi, repository, settings, backup. |
| `js/core/registry.js` | Manifest, import modul, context, error boundary mount, cleanup, ringkasan, catat cepat, notifikasi. |
| `js/core/router.js` | Hash router dan parameter rute. |
| `js/core/theme.js` | Mode tema Sistem/Terang/Gelap dan sinkronisasi preferensi sistem. |
| `js/core/ui.js` | Dialog/form/toast Promise-based dan aksesibilitas. |
| `js/core/bus.js`, `events.js` | Event bus dan nama event resmi. |
| `js/core/chart.js` | Donut dan bar chart SVG tanpa dependensi. |
| `js/core/notifications.js` | Izin, penjadwalan, dan pembatalan notifikasi lokal. |
| `js/core/persistence.js` | Storage persist, status pemakaian, dan pengingat backup. |
| `js/core/pwa.js` | Registrasi SW, update, instalasi. |
| `js/core/utils.js` | Tanggal, format, ID, unduh JSON. |
| `js/core/dom.js`, `icons.js` | Helper DOM dan ikon SVG. |
| `js/views/home.js` | Beranda: sapaan per jam, ringkasan Tugas & Keuangan, dan kalimat hari ini. |
| `js/views/module-list.js` | Kartu modul bersama untuk Menu dan hasil pencarian. |
| `js/views/search.js` | Pencarian nama/deskripsi modul dan empty state. |
| `js/views/settings.js` | Profil, tema, backup, storage, install, hapus data. |
| `js/modules/modules.json` | Komposisi modul. |
| `js/modules/tugas/index.js` | Modul tugas dengan pengingat tenggat. |
| `js/modules/keuangan/index.js` | Modul dompet, transaksi, transfer, dan laporan. |
| `js/modules/latihan/index.js` | Impor paket soal JSON, latihan pilihan ganda, skor, dan riwayat. |
| `styles/charts.css` | Gaya grafik SVG core. |
| `sw.js` | Precache, strategi runtime, offline fallback, klik notifikasi. |
| `manifest.webmanifest` | Metadata PWA. |

---

## 15. Ringkasan

Arsitektur ini memilih **modular monolith tanpa build step** karena paling sesuai dengan aplikasi lokal-first berskala personal: sederhana, dapat diaudit, bekerja offline, dan tetap extensible. Kuncinya bukan memisahkan modul ke aplikasi terpisah, melainkan:

1. kontrak modul yang jelas;
2. registry yang memvalidasi dan mengisolasi kegagalan, termasuk timeout dan fallback mount;
3. namespace data yang aman melalui repository scoped;
4. satu skema dokumen universal yang tidak membutuhkan migrasi per fitur;
5. lifecycle cleanup yang disiplin;
6. strategi cache yang mengutamakan kode terbaru saat online dan ketahanan saat offline;
7. pengingat lokal, grafik SVG, dan perlindungan penyimpanan yang tetap menghormati privasi.

Batas kepercayaan tetap pada kode modul: siapa pun yang dapat menulis modul dapat menjalankan JavaScript di origin aplikasi. Untuk ekosistem modul pihak ketiga, diperlukan sandbox/iframe, CSP, dan proses review - di luar cakupan versi ini.
