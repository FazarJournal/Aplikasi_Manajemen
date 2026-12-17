# DESIGN.md

## Design Read

Reading this as: ruang kerja pribadi siswa untuk tugas dan uang, dengan bahasa
visual lembut premium, hijau tua sebagai identitas, dan permukaan terang yang
tenang. Dial: ENERGY 2 / RHYTHM 2 / MOTION 1.

Arah ini menggantikan dashboard editorial kontras tinggi yang sebelumnya
ditolak pemilik proyek. Fokus baru ada pada mobile lebih dulu, lalu desktop
dengan sidebar tetap. Isi Beranda memakai data nyata dari modul Tugas dan
Keuangan, bukan angka contoh.

## Prinsip

- Satu fokus per layar. Di Beranda, blok sapaan hijau tua adalah fokus pertama.
  Kartu ringkasan dan kutipan menjadi lapisan kedua dan ketiga.
- Permukaan terang, tanpa garis. Kartu dipisahkan oleh bayangan tipis dan
  jarak, bukan oleh border. Alasan: arah lembut premium, bukan tabel data.
- Satu aksen hijau daun. Aksen dipakai untuk tombol utama, nama pada sapaan,
  ikon dalam lingkaran, dan garis kecil pada kutipan. Teks biasa memakai warna
  teks tema, bukan aksen, agar kontras tetap aman.
- Identitas lewat dua hal yang berulang: blok hijau tua dan ikon di dalam
  lingkaran lembut. Keduanya muncul di Beranda dan Menu.
- Data nyata saja. Tidak ada stempel data contoh. Saat modul belum berisi
  catatan, kartu menampilkan nilai nol dan arahan yang nyata.

## Dial

- ENERGY 2: sambutan hangat tetapi tidak berteriak. Sapaan besar, satu tombol
  utama, tanpa animasi masuk tambahan.
- RHYTHM 2: pola dasar konsisten dengan satu jeda yang jelas. Beranda memakai
  blok sapaan penuh, lalu dua kartu ringkasan, lalu kutipan. Desktop
  mempertahankan urutan yang sama dalam satu kolom 680px, bukan komposisi dua
  kolom.
- MOTION 1: hanya hover, fokus, dan tekan. Tidak ada parallax, reveal, atau
  gerak dekoratif.

## Palet

- Hijau tua identitas: `#0b2a1c` untuk blok sapaan di mobile dan desktop.
- Hijau daun: `#34d399` untuk tombol utama, nama, titik tanggal, dan garis
  kutipan. Teks di atas tombol memakai `#052e16` agar kontras 7,75:1.
- Permukaan terang: token `--surface-2` untuk kartu. Tema terang memakai putih,
  tema gelap memakai hijau malam.
- Teks: token `--text`, `--text-secondary`, dan `--muted`. `--subtle` tidak
  dipakai untuk teks kecil karena kontrasnya di bawah AA pada permukaan putih.
- Sidebar desktop tetap hijau tua di kedua tema. Ia memakai teks terang tetap
  dan cincin fokus hijau muda.

## Tipografi

- Font sistem: `-apple-system`, `Segoe UI`, Roboto, Helvetica, Arial. Alasan:
  cepat, offline, dan terasa seperti aplikasi perangkat, bukan situs merek.
- Judul sapaan: 30px di mobile, 36px di atas 720px, 40px di atas 1180px,
  bobot 720, tracking negatif.
- Angka ringkasan: 32px, bobot 720, angka tabular agar nominal rupiah rata.
- Label kecil seperti "Ringkasan" dan "Kalimat hari ini" memakai huruf kapital
  dengan tracking 0.11em. Alasannya pemisah bagian, bukan paragraf.

## Bentuk dan Kedalaman

- Sudut kartu dan tombol 18px. Alasan: lembut tetapi masih rapi untuk layar
  kerja.
- Bayangan kartu tipis: `0 10px 28px rgba(18, 38, 28, 0.055)` pada tema
  terang. Tidak ada bayangan berlapis dan tidak ada glow pada kartu.
- Ikon modul berada di lingkaran 42px sampai 44px dengan latar hijau 14%.
  Alasan: satu bahasa bentuk yang mudah dikenali di Beranda dan Menu.
- Tombol utama berbentuk kotak bersudut 18px, bukan pil. Ini menjaga variasi
  radius dan menghindari tampilan semua elemen membulat.

## Layout

- Mobile: header aplikasi dan blok sapaan menyatu menjadi satu bidang hijau
  tua. Blok sapaan menyentuh tepi kiri dan kanan, lalu kartu ringkasan dan
  kutipan berada di atas latar terang.
- Mobile 390px: kartu ringkasan disusun satu kolom agar nominal rupiah dan
  hint tidak berdesakan. Susunan satu kolom ini dipertahankan di semua lebar.
- Desktop 1024px ke atas: sidebar tetap 276px. Area Beranda dibatasi 680px
  dan dipusatkan. Susunan kartu tetap satu kolom seperti mobile, dengan judul
  dan kutipan yang sedikit lebih besar agar tidak terasa kosong. Alasan:
  permintaan pemilik proyek adalah Beranda desktop yang sama seperti mobile.
- Menu: pengantar tanpa kartu, lalu tiga kartu modul. Di mobile kartu berbentuk
  baris horizontal. Di atas 640px kartu menjadi tiga kolom vertikal.
- Ruang untuk modul berikutnya adalah satu catatan lembut tanpa kontrol,
  ditempatkan setelah tiga kartu modul.

## Data dan Konten

- Ringkasan Tugas memakai jumlah tugas aktif dan peringatan tenggat dari modul
  Tugas.
- Ringkasan Keuangan memakai total saldo dan jumlah dompet dari modul Keuangan.
- Kalimat hari ini adalah kutipan tokoh nyata dengan nama penulis. Kutipan
  dipilih berdasarkan tanggal perangkat agar stabil dalam satu hari.
- Pengingat penyimpanan perangkat tidak lagi ditampilkan di Beranda. Informasi
  itu ada di Pengaturan bersama ekspor, impor, dan status penyimpanan.
- Tidak ada statistik rekaan, testimoni, atau tautan ke halaman yang belum ada.

## Gerak

Hanya transisi hover dan tekan selama 150 sampai 160ms. Skeleton ringkasan
memakai denyut pelan selama memuat. Semua gerak mengikuti
`prefers-reduced-motion` global.
