export const APP_RELEASE_VERSION = "2.0.154";

export const APP_RELEASE_NOTES_v2_0_154 = {
  version: "2.0.154",
  title: "Framing, posisi, zoom & rotasi foto menu 100% seragam di HQ dan POS",
  bullets: [
    "Helper bersama src/lib/menu-image-style.ts menjadi satu sumber kebenaran untuk preview 1:1 modal Edit Foto HQ, kartu/tabel HQ /menu, dan kartu/daftar/modal varian POS /pos (bingkai 1:1, object-fit contain, object-position & transform-origin center center, rumus translate/scale/rotate identik)",
    "Perbaikan akar masalah foto Blackpepper & menu lain tampil kecil/ter-zoom out di POS: loadSnapshot() di POS kini ikut mengambil seluruh kolom framing & updated_at dari tabel products dan menu_items (sebelumnya hilang sehingga POS jatuh ke fallback menu_customizations lama)",
    "Resolusi menu_customizations kini memilih entri terbaru berdasarkan updated_at (lookupFreshestCustomizationByAliases / pickFreshestMenuCustomization) agar kunci lama products.id tidak lagi menimpa data baru berkunci menu_items.id",
    "API POST /api/menu update-item kini menyinkronkan menu_customizations ke kunci menu_items.id dan products.id sekaligus, serta fallback getMenuItems di menu.service.ts ikut memuat kolom framing & cache-buster updated_at",
    "Pertahanan: layout/threshold/feed-tail/drain Bluetooth struk thermal v2.0.148 tidak diubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_153 = {
  version: "2.0.153",
  title: "Simpan menu HQ bebas error Session tidak valid (auto-refresh & retry 1x)",
  bullets: [
    "Simpan Menu Ini, Simpan ke Semua Menu, unggah foto menu, dan seluruh mutasi/fetch menu di HQ kini selalu memeriksa sesi Supabase terbaru; bila token hampir kedaluwarsa (<= 60 detik) atau kedaluwarsa, klien otomatis memanggil supabase.auth.refreshSession() sebelum mengirim request (di-dedupe untuk request paralel)",
    "Bila endpoint /api/menu atau /api/upload-logo mengembalikan HTTP 401, klien otomatis me-refresh sesi lalu mengulang request tepat 1 kali secara transparan dengan header Authorization: Bearer <token> terbaru",
    "Endpoint server /api/menu kini memakai helper autentikasi terpusat src/lib/server-auth.ts (memangkas spasi Bearer token, resolusi bisnis konsisten termasuk tautan outlet/staff, fallback SUPABASE_ANON_KEY/VITE_SUPABASE_ANON_KEY, serta fallback verifikasi JWT via admin hanya jika publishable/anon key kosong atau ditolak)",
    "Saat verifikasi sesi benar-benar gagal, server mengembalikan alasan yang jelas dan aman tanpa membocorkan token/secret (mis. token kedaluwarsa, sesi berakhir atau dicabut, token JWT tidak valid)",
    "Pertahanan: layout/threshold/feed-tail/drain Bluetooth struk thermal v2.0.148 tidak diubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_152 = {
  version: "2.0.152",
  title: "QRIS terpisah per cabang dengan pengaman anti salah rekening di POS",
  bullets: [
    "HQ /payment kini menyediakan pemilih cabang Forest Noir dengan status ringkas QRIS Terpasang / Nonaktif / Belum Diatur sehingga setiap cabang dapat mengatur payload QRIS, gambar, nama merchant, NMID, dan mode QRIS secara terpisah",
    "Konfigurasi disimpan aman di JSONB outlets.settings.qris milik cabang terpilih (plus sinkronisasi nmid & payment_settings cabang itu saja) tanpa menimpa outlet_login_account, receipt, atau key lain, serta tanpa migrasi SQL baru",
    "Prefill kompatibilitas mundur dari pengaturan global lama hanya berlaku untuk cabang utama lama (Pasar Jumat / PJ01) dan tidak pernah otomatis disalin ke cabang lain seperti Segog (SG01)",
    "POS memakai resolver ketat src/lib/outlet-qris.ts dan isolasi cache lokal per outlet_id (dibersihkan saat ganti cabang/logout); bila cabang aktif belum memiliki QRIS, POS menampilkan peringatan: QRIS untuk cabang [Nama Cabang] belum diatur. Atur dulu di HQ → Pembayaran.",
    "Pertahanan: layout/threshold/feed-tail/drain Bluetooth struk thermal v2.0.148 tidak diubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_151 = {
  version: "2.0.151",
  title: "Header struk cabang aktif, menu nonaktif persisten, tanpa modifier hantu",
  bullets: [
    "Header struk thermal, preview, reprint, dan WA memakai identitas outlet yang sedang login (mis. Segog), bukan cache receipt_settings cabang lain; cache receipt dibersihkan saat ganti outlet",
    "Status aktif/nonaktif menu sinkron ke products dan menu_items lewat API toggle-status; varian menu tidak lagi dihidupkan dari JSON legacy saat DB kosong",
    "POS tidak membuka modal varian hantu; struk hanya mencetak modifier yang benar-benar dipilih; HQ Edit Menu: Simpan Menu Ini dan Simpan ke Semua Menu dengan konfirmasi",
    "Pertahanan: layout/threshold/feed-tail/drain Bluetooth struk thermal v2.0.148 tidak diubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_150 = {
  version: "2.0.150",
  title: "Buat akun login perangkat outlet tidak macet di Menyimpan Akun",
  bullets: [
    "Tombol Simpan Akun Outlet memakai timeout 15 detik pada sesi, API /api/create-staff, dan penyimpanan pengaturan outlet; state loading selalu dilepas lewat blok finally",
    "Alur pembuatan akun lewat API server (bukan signUp di browser) sehingga sesi Owner tidak bentrok; notifikasi email formsubmit tidak lagi menggantung simpan akun",
    "Error validasi, server, atau koneksi ditampilkan di dalam modal (role=alert) dan toast bahasa Indonesia; kartu outlet langsung menampilkan status Aktif setelah sukses",
    "Pertahanan: layout/threshold/feed-tail/drain Bluetooth struk thermal v2.0.148 tidak diubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_149 = {
  version: "2.0.149",
  title: "Nomor pesanan harian anti-reset, nama pelanggan akurat, stok & antrean lebih cepat",
  bullets: [
    "Nomor pesanan harian (#PJ-001, #SG-001) kini disinkronkan dengan nomor urut tertinggi di Supabase per cabang dan tanggal WIB (Asia/Jakarta), lalu dialokasikan Math.max(local, server) + 1 sehingga tidak kembali ke #PJ-001 setelah logout, update APK, atau ganti perangkat",
    "Nama pelanggan kosong tidak lagi tertukar dengan transaksi tanggal lain: dedupe/laporan memakai id transaksi (UUID) dan kombinasi cabang + tanggal WIB + order_number, bukan order_number pendek sendirian",
    "Form Minta Tambah Stok di POS otomatis memilih Satuan Permintaan sesuai satuan kemasan gudang (Tortilla → pack, Daging Kebab → tiang) plus konversi real-time, dan persetujuan HQ mengonversi jumlah ke satuan stok dasar agar stok gudang & cabang akurat",
    "Tombol Siap Diambil di panel Pesanan WA langsung memperbarui status secara optimistis dan berpindah otomatis ke tab Siap Diambil; tombol Selesai/Sudah Diambil memakai pola optimistic UI yang sama dengan rollback aman saat gagal",
    "Pertahanan: layout/ukuran font/threshold/feed-tail/drain Bluetooth struk thermal v2.0.148 tidak diubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_148 = {
  version: "2.0.148",
  title: "Struk 58mm Mode Modern: ekor kertas di bawah Terima kasih tinggal 2x LF",
  bullets: [
    "Ekor Line Feed dikurangi menjadi 2x 0x0A (~6 mm) tanpa ESC d agar kertas kosong di bawah 'Terima kasih' minimal",
    "Raster tetap dipangkas 2 px setelah baris tinta terakhir dan drain Bluetooth tetap aman v2.0.144 (600 ms + proporsional)",
    "Poppins 500/700, threshold 195, dan satu garis di atas TOTAL tidak berubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_147 = {
  version: "2.0.147",
  title: "Struk 58mm Mode Modern: sisa kertas bawah Terima kasih dipendekkan (ekor 4x LF)",
  bullets: [
    "Ekor Line Feed dikurangi dari 6x menjadi 4x 0x0A — tetap tanpa ESC d, sisa kertas bawah ~1 cm",
    "Drain Bluetooth Android tetap aman v2.0.144 (600 ms + proporsional) agar footer tidak terpotong saat socket ditutup",
    "Poppins 500/700, threshold 195, dan satu garis di atas TOTAL tidak berubah",
  ],
};

export const APP_RELEASE_NOTES_v2_0_146 = {
  version: "2.0.146",
  title: "Struk 58mm Mode Modern: footer Terima kasih tidak terpotong lagi (drain BT aman & ekor 6x LF)",
  bullets: [
    "Ekor Line Feed 58mm dinaikkan dari 4x menjadi 6x 0x0A (tetap tanpa ESC d) agar baris terakhir 'Terima kasih' tidak terpotong",
    "Drain Bluetooth Android dikembalikan ke nilai aman v2.0.144: settle 600 ms + drain proporsional ukuran payload (maks 5 dtk)",
    "Poppins 500/700, threshold luminance 195, dan satu garis putus-putus di atas TOTAL tetap dipertahankan dari v2.0.145",
  ],
};

export const APP_RELEASE_NOTES_v2_0_145 = {
  version: "2.0.145",
  title: "Struk 58mm Mode Modern: sisa kertas lebih hemat, satu garis TOTAL, cetak lebih pekat & cepat",
  bullets: [
    "Feed bawah kini cukup 4x Line Feed (0x0A) tanpa ESC d dan ruang putih di bawah 'Terima kasih' dipangkas sehingga sisa kertas ~1 cm",
    "Garis putus-putus ganda di atas TOTAL dihapus — hanya satu separator antara item dan TOTAL",
    "Ambang luminance raster 58mm dinaikkan ke 195 dengan Poppins 500 untuk teks biasa dan Poppins 700 untuk item & TOTAL agar hasil cetak lebih pekat",
    "Drain Bluetooth Android dipercepat ke ~250 ms setelah flush terakhir dengan footer tetap tercetak utuh",
  ],
};

export const APP_RELEASE_NOTES_v2_0_144 = {
  version: "2.0.144",
  title: "Struk 58mm: meta lebih lega di bawah garis & footer Terima kasih kembali tercetak",
  bullets: [
    "Baris nomor pesanan, nama pelanggan, waktu beli, dan tipe pesanan (Take Away) diberi jarak 18px di bawah garis putus-putus pertama",
    "Kanvas cetak 58mm Mode Modern kini dikirim setinggi kanvas penuh (termasuk ruang bawah), bukan dipangkas setelah tinta terakhir",
    "Plugin Bluetooth Android menunggu drain sesuai ukuran payload sebelum menutup socket agar footer 'Terima kasih' dan feed kertas tidak terpotong",
  ],
};

export const APP_RELEASE_NOTES_v2_0_143 = {
  version: "2.0.143",
  title: "Struk 58mm Mode Modern: jarak vertikal 1:1 ke kertas (tanpa ESC J antar blok)",
  bullets: [
    "Cetak raster 58mm Mode Modern tidak lagi memotong celah putih dengan ESC J — printer BT murah sering feed kurang sehingga baris menumpuk",
    "Celah antar item, modifier, dan garis putus-putus dikirim sebagai baris putih GS v 0 persis seperti kanvas 384px",
    "Feed bawah tetap ESC d 6 + 7x Line Feed (0x0A) agar KEMBALI dan Terima kasih keluar penuh di atas sobekan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_142 = {
  version: "2.0.142",
  title: "Jarak vertikal struk 58mm lebih rapi, KEMBALI & Terima kasih keluar penuh",
  bullets: [
    "Baseline teks kanvas 384px konsisten top; pasangan rapat (nama cabang-Telp, meta, TUNAI-KEMBALI) 1.22x",
    "Item, modifier, divider, dan TOTAL diberi ruang lega (1.30x, divider 12px, gap antar item 12px)",
    "Akhir data raster 58mm kini mengirim 7x Line Feed (0x0A) setelah ESC d 6 agar teks bawah keluar utuh di atas sobekan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_141 = {
  version: "2.0.141",
  title: "Jarak vertikal struk 58mm lebih lega, feed bawah 6 baris",
  bullets: [
    "Line-height teks Poppins 1.4x dan garis pemisah diberi ruang 12px atas/bawah agar descender tidak menempel",
    "Gap 10px antar item menu, 10px logo ke nama cabang, dan 8px TOTAL ke TUNAI",
    "Encoder ESC J kini hanya memotong celah putih >= 16 baris; feed bawah modern 58mm menjadi 6 baris",
  ],
};

export const APP_RELEASE_NOTES_v2_0_140 = {
  version: "2.0.140",
  title: "Struk 58mm Poppins 2 ukuran, cetak Bluetooth lebih mulus",
  bullets: [
    "Font Poppins offline (400 & 700): teks biasa satu ukuran, item & TOTAL bold ukuran sama (Sedang/Besar)",
    "Pengaturan struk 58mm Presisi: hanya tombol Sedang & Besar; preview selaras cetak",
    "Raster struk memakai ESC J untuk celah putih; SPP Android kirim data tanpa jeda chunk JS",
  ],
};

export const APP_RELEASE_NOTES_v2_0_139 = {
  version: "2.0.139",
  title: "Struk thermal 58mm: hierarki font, Sedang/Besar, cetak mulus",
  bullets: [
    "Mode Modern: hanya baris item & TOTAL yang bold; meta, TUNAI/KEMBALI, footer normal",
    "Ukuran struk 58mm disederhanakan jadi Sedang (100) & Besar (120); preview selaras cetak",
    "Nominal Rp dengan spasi, tanpa baris TUNAI dobel, feed bawah lebih lega, chunk Bluetooth lebih besar",
  ],
};

export const APP_RELEASE_NOTES_v2_0_138 = {
  version: "2.0.138",
  title: "Modal data pesanan & pelanggan lebih rapi, placeholder selalu terlihat",
  bullets: [
    "Modal Data Pesanan & Pelanggan tersusun vertikal: switch Umum | Member, label & grid Tipe Pesanan simetris 4 kolom (3 kolom di HP sempit), input pelanggan 2 kolom sejajar, tombol Tahan + Lanjut ke Pembayaran lebar penuh",
    "Teks tombol channel tidak lagi terpotong (min-w-0, whitespace-nowrap) sehingga ShopeeFood & Take Away muat utuh",
    "Placeholder Nama Pelanggan dan No. WhatsApp (Opsional) selalu kontras di APK Android WebView: latar putih solid, border #D1D5DB, teks #111827",
  ],
};

export const APP_RELEASE_NOTES_v2_0_137 = {
  version: "2.0.137",
  title: "Kalibrasi font thermal 58mm @ 203 DPI (kanvas 384px)",
  bullets: [
    "Mode Modern / Presisi: kanvas 384px 1:1, font px besar per zona, garis putus 2px, sans-serif",
    "Skala font thermal 80%–140% dengan preset Kecil 85%, Sedang 100%, Besar 120%",
    "Preview struk selaras cetak fisik; threshold monochrome luminance < 170 tanpa dither",
  ],
};

export const APP_RELEASE_NOTES_v2_0_136 = {
  version: "2.0.136",
  title: "QA sisa v2.0.135, struk thermal modern 58mm, filter shift WIB",
  bullets: [
    "Lonceng Owner HQ: cache modul per bisnis, badge tidak flicker saat ganti rute",
    "Shift kas: filter 7 hari pakai start_time WIB, nama kasir dari staff/query",
    "Struk thermal: mode Modern (sans-serif kanvas) vs Cepat ESC/POS, berat & skala font di pengaturan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_135 = {
  version: "2.0.135",
  title: "QA Forest Noir: notifikasi, SOP WIB, inventori, shift & analitik",
  bullets: [
    "Lonceng Owner HQ putih solid, header gradient, badge tanpa flicker, ambang kas keluar format ribuan",
    "SOP HQ: slot belum lewat = Belum Waktunya, selaras jam WIB dengan lonceng",
    "Inventori: konversi yield dinamis (gr/tiang/pack), pratinjau HPP benar, sembunyikan 1 pcs = 1 pcs",
    "Shift & kas: riwayat tanpa flicker 0 shift, filter 7 hari WIB, ringkasan masuk/keluar per shift",
    "Analitik & polish: margin/rank/slow-moving saat 0 transaksi, label QRIS bersih, gaji Rp dengan spasi",
  ],
};
export const APP_RELEASE_NOTES_v2_0_134 = {
  version: "2.0.134",
  title: "Pusat notifikasi Owner HQ, push FCM, pengingat SOP lokal",
  bullets: [
    "Lonceng HQ dua tab: Perlu Tindakan dan Semua Aktivitas dengan preferensi kategori Forest Noir",
    "Push Android via API /api/push-send (FCM HTTP v1) dan tabel device_push_tokens",
    "Notifikasi lokal jadwal SOP di tablet POS offline",
    "Trigger push: anomali tutup shift, void pesanan, kas keluar besar",
  ],
};
export const APP_RELEASE_NOTES_v2_0_133 = {
  version: "2.0.133",
  title: "Channel POS per cabang, pengingat SOP harian, laporan tutup shift all-in-one",
  bullets: [
    "HQ bisa menyalakan/mematikan tipe pesanan aktif (channel POS) per cabang; tombol channel di kasir mengikuti pengaturan itu",
    "Pengingat SOP otomatis harian (09:00, 12:00, 14:00, 21:50 WIB) dengan aturan anti-ganggu saat transaksi + pengaturan & log kepatuhan di HQ",
    "Laporan Tutup Shift All-in-One (PNG Forest Noir + thermal 58mm): modal awal, selisih laci vs setoran tunai, rincian kas keluar, stok masuk, kerusakan, kepatuhan SOP, catatan shift",
    "Default filter Laporan/Riwayat Pesanan kini Hari Ini (WIB); pengguna tetap bisa ganti ke Semua/7 Hari/30 Hari/kustom",
    "Edit Permintaan Stok pending di POS & HQ + satuan & konversi kemasan (tiang/pack/kg/gr/pcs) dan perbaikan tampilan modal Edit /inventory",
  ],
};

export const APP_RELEASE_NOTES_v2_0_132 = {
  version: "2.0.132",
  title: "Alokasi Dana KPI tidak macet, cetak struk lebih cepat",
  bullets: [
    "Ringkasan omzet Alokasi Dana tidak lagi skeleton selamanya saat jaringan lambat (timeout + safety timer)",
    "Pengaturan struk cache-first saat cetak; refresh Supabase di background bila cache ada",
    "Logo thermal di-cache raster ESC/POS; pengiriman Bluetooth sedikit dipercepat",
  ],
};


export const APP_RELEASE_NOTES_v2_0_131 = {
  version: "2.0.131",
  title: "Struk ganda hilang, judul cabang & menu tebal, TOTAL proporsional",
  bullets: [
    "Laporan & Riwayat tidak lagi menampilkan dua struk untuk satu pesanan (dedupe per nomor pesanan)",
    "Konfirmasi QRIS/WA dilindungi in-flight guard agar satu pesanan tidak diproses dua kali",
    "Judul cabang 58mm selalu NORMAL + BOLD; nama menu selalu BOLD; TOTAL mengikuti ukuran menu",
  ],
};

export const APP_RELEASE_NOTES_v2_0_130 = {
  version: "2.0.130",
  title: "Nomor pesanan cabang, header struk ringkas, PNG Forest Noir",
  bullets: [
    "Nomor pesanan pendek per cabang (#PJ-001) dengan kode unik harian aman database & offline",
    "Header struk thermal 58mm dua baris tanpa label kaku — satu tipe pesanan saja",
    "Baris TOTAL menyesuaikan ukuran teks kecil (tanpa double-height) di cetak & pratinjau",
    "Gambar struk WhatsApp gaya Forest Noir: aksen hijau, strip total hijau muda, QRIS rapi",
  ],
};

export const APP_RELEASE_NOTES_v2_0_129 = {
  version: "2.0.129",
  title: "Reset Take Away, panel WA bersih, transisi instan",
  bullets: [
    "Setelah selesai transaksi / kirim pesanan WA, jenis pesanan otomatis kembali ke Take Away dan data pelanggan dibersihkan",
    "Kirim tagihan QRIS WhatsApp tidak otomatis membuka panel Pesanan WhatsApp — kasir langsung siap transaksi berikutnya",
    "Kontrol debug suara di panel Pesanan WhatsApp dihapus agar tampilan lebih ringkas",
    "Transisi status Pesanan WA (Konfirmasi Lunas, Siap Diambil, Selesai) memakai pessimistic-safe optimistic UI instan",
    "Gambar struk WhatsApp dirapikan: 3 skala tipografi, garis pemisah halus, blok QRIS dengan kotak lembut",
  ],
};

export const APP_RELEASE_NOTES_v2_0_128 = {
  version: "2.0.128",
  title: "Alur QRIS WhatsApp & struk tagihan putih",
  bullets: [
    "Checkout order WhatsApp + QRIS langsung ke antre Menunggu Bayar: tutup modal, kosongkan keranjang, buka panel Pesanan WA",
    "Tombol Kirim Tagihan QRIS ke WhatsApp dan Simpan Menunggu Bayar di modal pembayaran (tanpa Tahan/Lunas di modal QRIS)",
    "Gambar tagihan QRIS WA memakai layout struk putih (receipt-image) dengan logo lebih kecil dan QRIS di bawah total",
    "Kartu Menunggu Bayar: Kirim Ulang Tagihan QRIS, Konfirmasi Lunas, Batalkan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_127 = {
  version: "2.0.127",
  title: "POS aman, struk WA + QRIS, tertahan bersih",
  bullets: [
    "Profil & pengaturan POS tidak lagi menampilkan Ganti Password atau ubah PIN Supervisor — hanya dashboard HQ Owner",
    "Setelah kirim pesanan WhatsApp, panel Pesanan WA terbuka otomatis di tab status yang sesuai",
    "Gambar struk WhatsApp mengikuti layout struk cetak dengan QRIS pembayaran di bawah saat menunggu bayar",
    "Ukuran teks menu Normal/Besar jelas di Pengaturan Struk dan mempengaruhi cetak ESC/POS",
    "Pilihan jenis pesanan lebih padat (2 baris) di tablet",
    "Pesanan tertahan yang sudah dipulihkan/dihapus tidak muncul lagi setelah update APK",
  ],
};

export const APP_RELEASE_NOTES_v2_0_126 = {
  version: "2.0.126",
  title: "Kunci menu Keamanan & Ganti Password untuk kasir POS",
  bullets: [
    "Sidebar HQ, mobile dock, dan profil POS kasir tidak menampilkan Keamanan / Ganti Password kecuali Owner/Admin HQ",
    "Rute /security dan /change-password memakai checkHQRouteAccess; kasir & manager dialihkan ke /pos atau modul HQ yang diizinkan",
    "PIN Supervisor di kasir tetap hanya lewat modal verifikasi (void/refund), bukan halaman pengaturan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_125 = {
  version: "2.0.125",
  title: "QRIS WA, Tertahan, shift & struk 58mm",
  bullets: [
    "Order WhatsApp + QRIS memakai alur QRIS dinamis online/offline (setara Take Away) dengan antrean wa_pending_orders",
    "Nama pelanggan wajib tampil di struk; Tahan/Pulihkan membawa metadata & modal QRIS",
    "Tutup/Buka shift: pulihkan shift terbuka dari server; laporan tutup shift cetak 58mm",
    "Mode Cepat: ukuran teks menu Normal/Besar; pencarian Pesanan WA & Tertahan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_124 = {
  version: "2.0.124",
  title: "Tes fisik tablet: struk Laporan, keranjang, foto menu, sukses bayar & struk 58mm",
  bullets: [
    "Cetak ulang dari Laporan memuat seluruh baris menu (online, snapshot, antrean offline, cache recent orders)",
    "Menambah menu identik di keranjang menaikkan qty pada baris yang sama, bukan baris baru",
    "Foto menu di-cache saat online dengan placeholder terang offline; auto-sync saat online/kembali aktif",
    "Setelah bayar tunai/QRIS tampil modal Sukses Transaksi (Cetak, WhatsApp, Pesanan Baru)",
    "Struk thermal 58mm: logo rapat ke header, daftar item & total lebih besar/tebal di Mode Cepat dan Presisi",
  ],
};

export const APP_RELEASE_NOTES_v2_0_123 = {
  version: "2.0.123",
  title: "Tablet offline: tidak auto-logout & masuk kembali tanpa internet",
  bullets: [
    "Sesi kasir di /pos tetap bertahan saat Wi‑Fi tanpa internet (Failed to fetch): error jaringan auth tidak menghapus token lokal, poller refresh tidak melempar ke /login, dan verifikasi Supabase ke server hanya di background saat koneksi benar-benar sehat",
    "Halaman Login POS menampilkan pesan offline yang jelas dan tombol Masuk Kembali (Mode Offline) untuk memulihkan sesi kasir terverifikasi di perangkat tanpa koneksi internet",
    "Deteksi offline nyata memperhitungkan kegagalan transport (bukan hanya navigator.onLine) agar badge status dan sinkronisasi selaras dengan kondisi jaringan di lapangan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_122 = {
  version: "2.0.122",
  title: "Tablet offline: QRIS aman, batal pembayaran utuh, sesi kasir tidak auto-logout",
  bullets: [
    "Batal atau Ganti Metode Pembayaran dari layar QRIS mengembalikan kasir ke panel Tunai/QRIS/kartu tanpa mengosongkan keranjang, nama pelanggan, voucher, atau langkah checkout",
    "Bayar QRIS offline memakai snapshot merchant tersimpan (NMID + payload 010211), menghasilkan QR dinamis lokal (tag 54 + CRC16), konfirmasi lunas masuk antrean sync, dan pesan jelas jika belum pernah sync QRIS saat online",
    "Sesi kasir bertahan saat jaringan putus: error refresh/getSession tidak menghapus token lokal, refresh token ditunda offline, backup sesi dipulihkan, dan router tidak melempar ke login kecuali logout eksplisit atau server menolak token saat online",
  ],
};

export const APP_RELEASE_NOTES_v2_0_121 = {
  version: "2.0.121",
  title: "Header struk bebas kata Cabang & kontrol ukuran teks px hanya di Mode Presisi",
  bullets: [
    "Header struk (preview HQ, modal struk POS, PosReceiptPage, cetak thermal Mode Cepat & Mode Presisi, gambar struk PNG, dan teks struk WA) tidak lagi menampilkan kata \"Cabang\" / \"Cabang:\" atau pemisah \"-\": judul satu baris langsung nama brand + nama outlet, misalnya \"Kebab's Choice Pasar Jum'at\"; nama outlet lain yang masih berawalan \"Cabang \" atau \"Cabang: \" dinormalisasi otomatis",
    "Pengaturan Struk: saat Mode Cepat (fast_text) dipilih, keenam kontrol ukuran teks px (Nama Toko, Info Header, Metadata, Daftar Menu, Total, Footer) disembunyikan dengan keterangan satu baris bahwa ukuran teks otomatis mengikuti preset Mode Cepat dan dapat diatur per bagian lewat Mode Presisi; berpindah ke Mode Presisi menampilkan kembali kontrol dengan nilai tersimpan",
    "Nilai px yang sudah tersimpan tidak di-reset saat menyimpan atau mengklik Reset Ukuran Default dalam Mode Cepat sehingga tetap utuh ketika kembali ke Mode Presisi",
  ],
};

export const APP_RELEASE_NOTES_v2_0_120 = {
  version: "2.0.120",
  title: "POS offline-first: cetak struk, QRIS lokal, dan simpan pengaturan struk anti-macet",
  bullets: [
    "Cetak Struk POS: tidak pernah menunggu server — saat offline langsung memakai cache lokal (0 ms), saat online refresh receipt_settings dibatasi 1500 ms lalu fallback diam-diam ke cache; logo struk di-cache lokal (data URL) agar Mode Presisi tetap tampil, dan logo yang belum tersedia offline dilewati tanpa membatalkan cetak",
    "Bayar QRIS: payload merchant (NMID, nama merchant, QRIS statis 010211..., mode) disimpan ke snapshot lokal tiap sync online; saat offline atau /api/qris gagal/timeout (maks 2000 ms), string QRIS dinamis (010211 + tag 54 nominal + CRC16) dibuat 100% di perangkat dan QR dirender lokal tanpa layanan QR eksternal",
    "Simpan Pengaturan Struk (/receipt-settings): setiap langkah jaringan (API route, upsert receipt_settings, update outlets.settings.receipt) dibungkus timeout + try/catch/finally sehingga tombol tidak pernah macet di 'Menyimpan...' dan selalu menampilkan toast sukses hijau atau error spesifik",
  ],
};

export const APP_RELEASE_NOTES_v2_0_119 = {
  version: "2.0.119",
  title: "Header struk satu baris, simpan receipt_settings bersih & rumus Laba Bersih Owner",
  bullets: [
    "Header Struk: hilangkan baris label cabang terpisah/dobel di preview HQ, cetak thermal Mode Cepat & Mode Presisi, serta gambar struk PNG; tampilkan satu judul gabungan nama toko/cabang",
    "Pengaturan Struk: hapus kolom phone dan address dari payload write tabel receipt_settings (tidak ada di skema live 40 kolom) sambil tetap menyimpannya di outlets.settings.receipt, perkuat lookup duplikat & race 23505 agar simpan sukses bersih tanpa error palsu",
    "Alokasi Kas: rumus kartu 5. Laba Bersih Owner diselaraskan menjadi Laba Bersih Riil − Kas & Gaji Keluar (ikut memotong Celengan Operasional sesuai keterangan kartu)",
  ],
};

export const APP_RELEASE_NOTES_v2_0_118 = {
  version: "2.0.118",
  title: "Alokasi & celengan WIB, integritas data kas, stok, payroll & QRIS",
  bullets: [
    "Alokasi Kas: filter periode berbasis WIB (Hari Ini, Kemarin, 7 Hari, Bulan Ini, Semua Waktu, Rentang Kalender) dengan batas 00:00–23:59 WIB; tiga kartu celengan (Bahan Baku, Biaya Operasional, Gaji) dapat dibuka/tutup",
    "Refund/Void POS: kegagalan update kas shift, cash_movements, atau reversal stok kini dilaporkan sebagai peringatan jelas, bukan toast sukses polos",
    "Payroll: status gaji 'dibayar' hanya dianggap sukses setelah tersimpan di server; toko error spesifik bila gagal",
    "Staf: menghapus staf yang tidak lagi terikat bisnis mana pun mencabut akun Auth Supabase; akun yang masih terdaftar di bisnis lain tidak dicabut",
    "Reset password OTP: verifikasi OTP wajib berhasil sebelum password diubah; pengiriman OTP yang gagal tidak lagi diklaim terkirim",
    "Webhook QRIS: sales_orders wajib ikut lunas; webhook ulang merekonsiliasi order yang tertinggal",
    "Open bill meja: kegagalan simpan ke server ditandai pending-sync dan diberi peringatan, tidak lagi tampil seolah tersimpan",
    "Voucher: increment used_count atomik lewat RPC + migrasi, dibatasi usage_limit; Login Activity memakai zone Asia/Jakarta; zoom halaman tidak lagi dikunci",
  ],
};

export const APP_RELEASE_NOTES_v2_0_117 = {
  version: "2.0.117",
  title: "Struk, floating dock HP, dan layout mobile rapi",
  bullets: [
    "Pengaturan Struk: mode cetak cepat/presisi, bentuk logo, dan ukuran teks tersimpan ke DB, tercermin di preview HQ, serta dipakai konsisten saat cetak di /pos dan Test Print",
    "Navigasi HP: floating pill + panel grid 4 kolom berisi seluruh menu sidebar HQ/POS tanpa item yang hilang",
    "Layar <640px: padding, KPI, dan konten utama diskalakan proporsional dengan safe-area bawah pb-24 untuk dock",
  ],
};

export const APP_RELEASE_NOTES_v2_0_116 = {
  version: "2.0.116",
  title: "Perbaikan BOM POS dan kolom shift live",
  bullets: [
    "Checkout BOM membaca dan mengurangi seluruh bahan resep tanpa meminta kolom inventory_items.sku yang tidak ada di DB live",
    "Payload order, pergerakan stok, dan shift POS diselaraskan dengan kolom tabel live agar tidak gagal karena kolom yang tidak tersedia",
  ],
};

export const APP_RELEASE_NOTES_v2_0_115 = {
  version: "2.0.115",
  title: "Simpan menu tanpa menggantung, cabang tersimpan, omzet bersih non-PB1",
  bullets: [
    "Cabang: payload update hanya memakai kolom live (is_active) dengan konfigurasi operasional di outlets.settings; error Supabase ditampilkan spesifik",
    "Menu: semua langkah simpan (update menu, foto/framing, sinkron resep, refresh) dibatasi timeout + try/catch/finally sehingga spinner mustahil menggantung; modal langsung tertutup setelah update utama sukses",
    "Alokasi kas: PB1 dibaca dari selected_options.order_meta.tax_amount per item, sehingga omzet bersih Rp 58.000 + PB1 Rp 2.000 tampil benar tanpa backfill",
  ],
};

export const APP_RELEASE_NOTES_v2_0_114 = {
  version: "2.0.114",
  title: "Foto menu WYSIWYG di Editor, /menu, dan /pos",
  bullets: [
    "Satu komponen MenuPhotoFrame (bingkai 1:1 + object-contain + rumus transform yang sama persis) dipakai di Editor Foto, kartu /menu, dan kartu /pos",
    "Framing yang diatur di Editor (posisi X/Y, zoom, rotasi) kini 100% WYSIWYG di kartu /menu dan /pos",
    "Kartu /pos tidak lagi memotong bagian atas foto (dulu object-cover + h-28/aspect-[4/3]); sekarang 1:1 seperti Editor",
  ],
};

export const APP_RELEASE_NOTES_v2_0_113 = {
  version: "2.0.113",
  title: "Cabang, menu, alokasi kas — simpan & omzet/BOM benar",
  bullets: [
    "Cabang: simpan mode Cafe/Dine-In+KDS tidak hang; timeout, toast error, modal tutup setelah sukses",
    "Menu: crop foto dari DB; simpan menu dengan timeout dan tutup modal setelah sukses",
    "Alokasi kas: omzet bersih tanpa PB1, celengan BOM pakai yield & cost live, tanpa scaling Rp 29/24/9",
  ],
};



export const APP_RELEASE_NOTES_v2_0_112 = {
  version: "2.0.112",
  title: "Outlet, alokasi kas, menu, payroll & snapshot",
  bullets: [
    "Cabang: simpan mode operasional ke settings dulu; detail outlet menampilkan seluruh staf seperti kartu luar",
    "Alokasi kas: omzet bersih non-PB1, PB1 terpisah, BOM memakai cost_price, celengan operasional selaras harian/bulanan",
    "Menu: crop/zoom foto dari DB; simpan tidak menahan modal. Payroll: filter absensi per tanggal & timeout lebih panjang",
    "loadSnapshot: sales_order_items di-chunk; fixture regresi snapshot analytics fallback",
  ],
};

export const APP_RELEASE_NOTES_v2_0_111 = {
  version: "2.0.111",
  title: "Rincian menu & cabang lengkap saat fallback snapshot",
  bullets: [
    "Performance Menu: rincian per menu, HPP BOM aktual, grafik Menu Paling Populer, Menu Terlaris/Terendah, dan tabel Detail Performa per Menu terisi dari snapshot",
    "Performance Outlet: pendapatan per cabang, cabang unggulan, dan tabel ringkasan keuangan terisi dari snapshot orders & outlets",
    "Fallback snapshot melengkapi rincian menu/cabang yang kosong tanpa menimpa ringkasan omzet",
  ],
};

export const APP_RELEASE_NOTES_v2_0_110 = {
  version: "2.0.110",
  title: "Stabilitas struk & laporan performa",
  bullets: [
    "Pengaturan Struk tidak lagi menggantung loading: fetch dibatasi timeout dan fallback cache lokal",
    "Performance Outlet & Menu memakai timeout analytics, fallback snapshot, dan preferensi data lokal seperti Insight",
    "Label yield Tortilla (stok pcs, resep pack) ditulis natural: 1 pack = N pcs",
  ],
};

export const APP_RELEASE_NOTES_v2_0_109 = {
  version: "2.0.109",
  title: "Laporan performa & struk sinkron HQ",
  bullets: [
    "Performance Outlet & Menu memakai sumber transaksi dan filter business_id yang sama dengan Insight Analytics",
    "Performance Menu memakai merge resep BOM menu tertaut sehingga porsi, omzet, dan HPP aktual tampil",
    "Struk thermal & preview mengikuti receipt_settings HQ tanpa footer hardcode; label konversi Tortilla tampil di inventori",
  ],
};

export const APP_RELEASE_NOTES_v2_0_108 = {
  version: "2.0.108",
  title: "PJ01 live fix, yield inventori, HPP BOM & sinkron struk",
  bullets: [
    "Data live Pasar Jumat: harga tortilla, resep Black Signature/Original, alamat, shift & Gyyt",
    "Inventori HQ/POS: Setara stok memakai konversi yield (gr/tiang/dirigen), bukan stok × yield",
    "Performance Menu: HPP dari resep BOM; laporan tanpa asumsi 40%; email owner tanpa fallback dummy",
  ],
};

export const APP_RELEASE_NOTES_v2_0_107 = {
  version: "2.0.107",
  title: "Audit QA: laporan, printer, shift & HQ sync",
  bullets: [
    "Insight/Alokasi/Dashboard: order sales_orders lintas business_id aktif + filter WIB hari ini",
    "Printer thermal: RawBT hanya Android; label minuman nonaktif mengunci kontrol; fallback window.print",
    "Shift ganda diblokir; email staf outlet dari profiles; fetch order bersama multi-cabang",
  ],
};

export const APP_RELEASE_NOTES_v2_0_106 = {
  version: "2.0.106",
  title: "Foto menu, BOM, varian POS & polling HQ",
  bullets: [
    "Edit foto menu: transform tersimpan ke products/menu_items/outlets.settings tanpa reset default",
    "Tab VARIAN & RESEP: BOM menu_recipes digabung dengan lookup ID produk ↔ menu_items",
    "POS: badge Varian konsisten; polling HQ diredam; pos_shifts & receipt_settings diperbaiki",
  ],
};

export const APP_RELEASE_NOTES_v2_0_105 = {
  version: "2.0.105",
  title: "BOM menu & foto edit sinkron",
  bullets: [
    "Resep/BOM dari tabel menu_recipes digabung ke daftar menu HQ, inventori, dan snapshot POS",
    "Foto menu: cache-buster di POS + image_url products & menu_items saat simpan edit",
    "Navigasi tablet: touch-action manipulation, highlight tap dihapus, blur modal lebih ringan",
  ],
};

export const APP_RELEASE_NOTES_v2_0_104 = {
  version: "2.0.104",
  title: "Foto menu, QRIS & shell POS/HQ",
  bullets: [
    "Gambar menu POS kembali tampil (image_url dari products & menu_items)",
    "Pembayaran QRIS membaca payment_settings outlet dari DB",
    "Sidebar POS/HQ tetap; konten scroll; modal kasir Forest Noir",
  ],
};

export const APP_RELEASE_NOTES_v2_0_103 = {
  version: "2.0.103",
  title: "Menu POS PJ01 tidak kosong",
  bullets: [
    "Katalog kasir tidak lagi menyembunyikan menu hanya karena products.stock = 0",
    "Ketersediaan menu tetap mengikuti status aktif & penugasan outlet",
    "Varian/ukuran & foto menu PJ01 kembali tampil normal",
  ],
};

export const APP_RELEASE_NOTES_v2_0_102 = {
  version: "2.0.102",
  title: "Stabilitas HQ/POS pasca seed PJ01",
  bullets: [
    "Modal Masuk POS Kasir kembali menampilkan outlet aktif (query outlets selaras DB live)",
    "Tambah staf/POS cabang tanpa kolom business_members.outlet_id",
    "Foto menu HQ: cache-buster, invalidasi cache, sinkron products/menu_items",
  ],
};

export const APP_RELEASE_NOTES_v2_0_101 = {
  version: "2.0.101",
  title: "Migrasi Supabase Singapore",
  bullets: [
    "Project backend dipindah ke region ap-southeast-1 (Singapore)",
    "URL & anon key baru untuk web, APK, dan CI",
    "Skema, RLS, storage, dan seed bisnis Kebab's Choice bersih",
  ],
};

export const APP_RELEASE_NOTES_v2_0_100 = {
  version: "2.0.100",
  title: "Egress HQ & Realtime",
  bullets: [
    "Default filter tanggal hemat (Dashboard: hari ini, laporan: 30 hari)",
    "Realtime sales_orders ringan tanpa loadSnapshot penuh",
    "Guardrail query shift/kas & cap pesanan rentang panjang",
  ],
};

export const APP_CHANGELOG_BADGES = ["Fitur Baru", "Perbaikan", "Peningkatan"] as const;

export type AppChangelogBadge = (typeof APP_CHANGELOG_BADGES)[number];

export interface AppChangelogEntry {
  version: string;
  badge: AppChangelogBadge;
  title: string;
  summary: string;
  location: string;
  targetRoute?: string;
}

export const APP_CHANGELOG_ENTRIES: AppChangelogEntry[] = [
  {
    version: "2.0.154",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_154.title,
    summary:
      "Menyeragamkan framing foto menu (posisi X/Y, zoom, rotasi, rasio 1:1) antara modal Edit Foto HQ, kartu HQ /menu, dan kartu POS /pos lewat helper bersama src/lib/menu-image-style.ts, memuat penuh kolom framing & updated_at di loadSnapshot POS, memilih menu_customizations terbaru, dan menyinkronkan kedua kunci alias di /api/menu.",
    location: "HQ → Kelola Menu (/menu) & POS Kasir (/pos)",
    targetRoute: "/menu",
  },
  {
    version: "2.0.153",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_153.title,
    summary:
      "Perbaikan error Gagal menyimpan menu: Session tidak valid pada tombol Simpan Menu Ini dan Simpan ke Semua Menu di HQ /menu lewat auto-refresh token proaktif + retry 1x saat 401 di klien, serta penyatuan verifikasi sesi server /api/menu dengan src/lib/server-auth.ts yang melaporkan alasan kegagalan secara aman.",
    location: "HQ → Kelola Menu (/menu) & API /api/menu",
    targetRoute: "/menu",
  },
  {
    version: "2.0.152",
    badge: "Fitur Baru",
    title: APP_RELEASE_NOTES_v2_0_152.title,
    summary:
      "Multi-cabang QRIS: setiap cabang kini menyimpan QRIS sendiri di outlets.settings.qris lewat tab pemilih cabang Forest Noir di HQ → Pembayaran; POS menolak fallback lintas cabang, mengisolasi cache lokal per outlet_id, dan menampilkan nama merchant/NMID cabang aktif atau peringatan jelas bila belum diatur.",
    location: "HQ → Pembayaran & POS Checkout QRIS",
    targetRoute: "/payment",
  },
  {
    version: "2.0.151",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_151.title,
    summary:
      "Pra-operasional cabang: header struk selalu identitas outlet aktif; menu nonaktif tetap nonaktif setelah refresh; POS dan struk bebas modifier/add-on hantu dari cache legacy; HQ bisa menyalin varian/resep ke semua menu.",
    location: "POS Kasir, Struk, HQ Menu",
    targetRoute: "/menu",
  },
  {
    version: "2.0.150",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_150.title,
    summary:
      "Tombol Simpan Akun Outlet di modal Buat/Simpan Akun Login Perangkat tidak lagi macet di Menyimpan Akun: setiap langkah jaringan (sesi Bearer, API /api/create-staff, update outlets.settings) dibatasi 15 detik dan loading selalu dilepas lewat finally; pembuatan akun lewat server tanpa signUp/signInWithOtp di browser; notifikasi formsubmit tidak menghentikan simpan; error Indonesia di modal dan toast.",
    location: "HQ → Cabang & Tim → Kelola Cabang",
    targetRoute: "/outlets",
  },
  {
    version: "2.0.149",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_149.title,
    summary:
      "Nomor pesanan harian per cabang kini sinkron dengan Supabase (tanggal WIB Asia/Jakarta) sehingga tidak pernah kembali ke #PJ-001; dedupe laporan memakai id + cabang + tanggal WIB sehingga nama pelanggan tidak tercampur lintas tanggal; Minta Tambah Stok otomatis memilih satuan gudang dan mengonversi jumlah untuk HQ; panel Pesanan WA memakai optimistic UI dan langsung pindah ke tab Siap Diambil.",
    location: "POS Kasir, Laporan, Persediaan & Pesanan WA",
    targetRoute: "/pos",
  },
  {
    version: "2.0.148",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_148.title,
    summary:
      "Ekor Line Feed struk 58mm Mode Modern dikurangi menjadi 2x 0x0A (~6 mm) tanpa ESC d dan raster tetap dipangkas tepat setelah baris tinta terakhir, sehingga ruang kosong di bawah Terima kasih hampir hilang; drain Bluetooth tetap aman v2.0.144.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.147",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_147.title,
    summary:
      "Ekor Line Feed struk 58mm Mode Modern dikurangi dari 6x ke 4x 0x0A agar sisa kertas di bawah Terima kasih lebih pendek (~1 cm), sementara drain Bluetooth tetap aman v2.0.144 (600 ms + proporsional) sehingga footer tetap tercetak utuh.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.146",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_146.title,
    summary:
      "Tampilan struk 58mm Mode Modern v2.0.145 dipertahankan, dengan drain Bluetooth kembali ke nilai aman v2.0.144 (600 ms + proporsional) dan ekor Line Feed 6x 0x0A agar footer Terima kasih kembali tercetak utuh tanpa boros kertas.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.145",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_145.title,
    summary:
      "Struk 58mm Mode Modern kini memangkas ruang putih bawah dan hanya mengirim 4x Line Feed, menghapus garis putus ganda di atas TOTAL, mencetak lebih pekat dengan threshold 195 + Poppins 500/700, dan drain Bluetooth dipercepat ke ~250 ms.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.144",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_144.title,
    summary:
      "Baris meta struk 58mm Mode Modern diberi ruang lebih lega di bawah garis putus-putus pertama, dan raster cetak dikirim setinggi kanvas penuh dengan drain Bluetooth proporsional agar footer Terima kasih tidak terpotong.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.143",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_143.title,
    summary:
      "Encoder raster struk 58mm Mode Modern mengirim seluruh tinggi kanvas termasuk celah putih (tanpa ESC J) supaya jarak item/modifier/divider di kertas sama dengan preview.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.142",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_142.title,
    summary:
      "Jarak vertikal struk thermal 58mm diseimbangkan (baseline top, pasangan rapat 1.22x, blok item lega 1.30x) dan feed bawah 7x 0x0A membuat KEMBALI serta Terima kasih keluar penuh.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.141",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_141.title,
    summary:
      "Jarak vertikal struk thermal 58mm dilonggarkan (line-height 1.4x, padding divider 12px, gap item & logo) dan feed bawah 6 baris agar hasil cetak tidak berdempetan.",
    location: "Pengaturan Struk & cetak thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.140",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_140.title,
    summary:
      "Struk thermal 58mm Mode Presisi memakai Poppins offline dengan dua ukuran tetap; encoder ESC J memangkas celah putih; cetak Bluetooth SPP lebih mulus.",
    location: "Pengaturan Struk & cetak thermal Bluetooth",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.139",
    badge: "Peningkatan",
    title: APP_RELEASE_NOTES_v2_0_139.title,
    summary:
      "Hierarki font struk thermal 58mm lebih jelas, kontrol ukuran Sedang/Besar, perbaikan TUNAI/Rp/feed, dan pengiriman raster Bluetooth lebih mulus.",
    location: "Pengaturan Struk — Mode Cetak Thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.138",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_138.title,
    summary:
      "Modal Data Pesanan & Pelanggan disusun vertikal dengan label Tipe Pesanan dan grid responsif, tombol channel tidak terpotong, placeholder input kontras di APK WebView.",
    location: "POS Kasir — Modal Data Pesanan & Pelanggan",
    targetRoute: "/pos",
  },
  {
    version: "2.0.137",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_137.title,
    summary:
      "Huruf struk thermal 58mm Mode Modern lebih besar di kertas: kalibrasi 203 DPI, kanvas 384px tanpa downscale, skala 80–140%.",
    location: "Pengaturan Struk & Cetak Thermal 58mm",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.136",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_136.title,
    summary:
      "Badge lonceng HQ cache modul, filter riwayat shift 7 hari by start_time WIB, struk thermal modern sans-serif dengan kontrol berat & skala font.",
    location: "HQ Notifikasi, Shift Kas, Pengaturan Struk & Cetak Thermal",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.135",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_135.title,
    summary:
      "Perbaikan QA Forest Noir: lonceng HQ tanpa flicker, SOP WIB akurat, konversi inventori, riwayat shift, guard analitik, dan polish payment/staff.",
    location: "HQ Notifikasi, SOP, Inventori, Shift, Laporan & Staf",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.134",
    badge: "Fitur Baru",
    title: APP_RELEASE_NOTES_v2_0_134.title,
    summary:
      "Pusat notifikasi Owner HQ (2 tab + preferensi), push FCM lewat Vercel, notifikasi lokal SOP di APK POS.",
    location: "Header HQ & POS Android",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.133",
    badge: "Fitur Baru",
    title: APP_RELEASE_NOTES_v2_0_133.title,
    summary:
      "Channel POS per cabang dari HQ, pengingat SOP harian anti-ganggu, laporan tutup shift all-in-one (PNG + thermal 58mm), default filter Hari Ini, dan edit permintaan stok pending.",
    location: "POS, Laporan Shift & Pengaturan HQ",
    targetRoute: "/pos",
  },
  {
    version: "2.0.132",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_132.title,
    summary:
      "KPI Alokasi Dana tidak macet skeleton saat jaringan lambat; cache-first receipt settings dan raster logo untuk cetak lebih cepat.",
    location: "Alokasi Dana & Cetak Struk",
    targetRoute: "/money-allocation",
  },
  {
    version: "2.0.131",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_131.title,
    summary:
      "Satu pesanan tidak lagi tampil dua struk di Laporan/Riwayat; judul cabang NORMAL+BOLD; nama menu selalu BOLD; TOTAL mengikuti ukuran menu.",
    location: "POS Laporan, Riwayat & Cetak Struk",
    targetRoute: "/pos",
  },
  {
    version: "2.0.130",
    badge: "Perbaikan",
    title: APP_RELEASE_NOTES_v2_0_130.title,
    summary:
      "Nomor pesanan pendek per cabang (#PJ-001); header struk thermal dua baris; TOTAL proporsional saat teks kecil; struk WhatsApp Forest Noir.",
    location: "POS Smart Cart, Cetak Struk & WhatsApp",
    targetRoute: "/pos",
  },
  {
    version: "2.0.129",
    badge: "Perbaikan",
    title: "Reset Take Away, panel WA bersih, transisi instan",
    summary:
      "Jenis pesanan kembali ke Take Away setelah transaksi; panel Pesanan WA tanpa tombol debug; transisi status optimistis dan tagihan PNG lebih rapi.",
    location: "POS Smart Cart & Pesanan WhatsApp",
    targetRoute: "/pos",
  },
  {
    version: "2.0.128",
    badge: "Perbaikan",
    title: "Alur QRIS WhatsApp & struk tagihan putih",
    summary:
      "Checkout WhatsApp+QRIS parkir ke Menunggu Bayar tanpa modal Lunas/Tahan; tagihan PNG struk putih dengan QRIS di bawah; logo diperkecil.",
    location: "POS Smart Cart & Pesanan WhatsApp",
    targetRoute: "/pos",
  },
  {
    version: "2.0.127",
    badge: "Perbaikan",
    title: "POS keamanan, struk WA+QRIS, hold orders",
    summary:
      "Sembunyikan ubah password/PIN di konteks POS; auto-buka panel Pesanan WA; struk PNG + QRIS; menu teks Normal/Besar di cetak; layout tipe pesanan ringkas; migrasi held orders anti-zombie.",
    location: "POS, Profil Kasir, Pengaturan Struk",
    targetRoute: "/pos",
  },
  {
    version: "2.0.126",
    badge: "Perbaikan",
    title: "Kunci menu Keamanan & Ganti Password kasir POS",
    summary:
      "Menu Keamanan dan Ganti Password disembunyikan untuk kasir/staff/POS serta manager; hanya Owner/Admin HQ. Akses langsung ke /security atau /change-password diarahkan ke /pos. Profil kasir tidak lagi menampilkan form ubah password/PIN supervisor.",
    location: "Navigasi HQ/POS & Rute Akun",
    targetRoute: "/pos",
  },
  {
    version: "2.0.125",
    badge: "Perbaikan",
    title: "QRIS WA, Tertahan, shift & struk 58mm",
    summary:
      "Perbaikan delapan area: QRIS untuk order WhatsApp (checkout & antrean) online/offline sampai lunas; nama pelanggan konsisten di struk; metadata Tahan/Pulihkan termasuk QRIS; layout tombol modal struk; shift buka/tutup anti-nyangkut dengan laporan 58mm; ukuran teks menu Normal/Besar di Mode Cepat; pencarian Pesanan WA/Tertahan.",
    location: "POS Smart Cart, Shift Kasir, Pengaturan Struk",
    targetRoute: "/pos",
  },
  {
    version: "2.0.124",
    badge: "Perbaikan",
    title: "Tes fisik tablet POS (struk, keranjang, foto, sukses bayar)",
    summary:
      "Perbaikan lima temuan uji tablet: cetak dari Laporan menampilkan item menu lengkap; item identik digabung qty di keranjang; foto menu tidak hitam offline dengan prefetch & sinkron otomatis saat online; modal Sukses Transaksi setelah checkout; layout struk 58mm dengan logo rapat dan teks item/total menonjol.",
    location: "POS & Laporan Transaksi (tablet)",
    targetRoute: "/pos",
  },
  {
    version: "2.0.123",
    badge: "Perbaikan",
    title: "Tablet offline: sesi kasir & masuk kembali tanpa internet",
    summary:
      "Perbaikan lanjutan dari uji tablet: kasir tidak lagi terlempar ke login saat Wi‑Fi aktif tetapi internet atau auth Supabase gagal (Failed to fetch). Poller refresh di POS mempertahankan sesi lokal dan snapshot kerja; route /pos hanya memverifikasi lewat resolveEffectiveSession tanpa pemanggilan getUser berulang. Di /login/pos tersedia tombol Masuk Kembali (Mode Offline) untuk memulihkan sesi kasir terverifikasi tanpa koneksi.",
    location: "Login POS & Halaman POS (tablet Android)",
    targetRoute: "/login/pos",
  },
  {
    version: "2.0.122",
    badge: "Perbaikan",
    title: "Tablet offline: QRIS, batal bayar & sesi kasir stabil",
    summary:
      "Di tablet Android, membatalkan atau mengganti metode dari layar QRIS kini kembali ke panel pembayaran dengan keranjang dan data pelanggan tetap utuh. Alur QRIS offline memakai snapshot merchant yang disimpan saat online, menampilkan QR nominal otomatis 100% lokal, dan menyelesaikan transaksi lewat antrean sync. Sesi kasir tidak lagi ter-logout otomatis saat offline: token dan snapshot profil/outlet dipertahankan, refresh auth ditunda, dan error jaringan tidak memicu redirect ke login.",
    location: "POS → Bayar QRIS & Login POS",
    targetRoute: "/pos",
  },
  {
    version: "2.0.121",
    badge: "Perbaikan",
    title: "Header struk bebas kata Cabang & kontrol ukuran teks px hanya di Mode Presisi",
    summary:
      "Struk di semua output (preview HQ, modal struk POS, PosReceiptPage, cetak thermal Mode Cepat dan Mode Presisi, gambar PNG, serta teks WhatsApp) kini tampil satu baris sebagai nama brand + nama outlet tanpa kata \"Cabang\" / \"Cabang:\" dan tanpa pemisah \"-\", misalnya \"Kebab's Choice Pasar Jum'at\". Nama outlet yang di database masih berawalan \"Cabang \" atau \"Cabang: \" dibersihkan otomatis untuk semua outlet. Di Pengaturan Struk, saat Mode Cepat dipilih keenam kontrol ukuran teks px (Nama Toko, Info Header, Metadata, Daftar Menu, Total, Footer) disembunyikan dengan keterangan bahwa ukuran teks mengikuti preset Mode Cepat dan dapat diatur lewat Mode Presisi; berpindah ke Mode Presisi menampilkan kembali kontrol tersebut dengan nilai tersimpan, dan nilai px tidak terhapus saat menyimpan maupun Reset di Mode Cepat.",
    location: "HQ → Pengaturan Struk; POS → Cetak Struk & Modal Struk",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.120",
    badge: "Perbaikan",
    title: "POS offline-first: cetak struk, QRIS lokal & simpan pengaturan struk anti-macet",
    summary:
      "Cetak struk di POS kini 100% tahan offline dan sinyal lambat: saat offline langsung memakai cache receipt_settings seketika, saat online refresh dibatasi 1500 ms lalu fallback diam-diam ke cache dan tetap mencetak. Logo struk di-cache lokal agar Mode Presisi tetap tampil offline, dan logo yang belum tersedia dilewati rapi. Bayar QRIS menyimpan snapshot merchant (NMID, nama merchant, QRIS statis 010211..., mode) tiap sync online sehingga saat offline atau /api/qris gagal/timeout (maks 2000 ms) string QRIS dinamis (010211 + tag 54 nominal + CRC16) dibuat 100% lokal dan QR dirender di perangkat. Tombol Simpan Pengaturan di /receipt-settings tidak pernah tertahan di 'Menyimpan...' karena setiap langkah jaringan dibungkus timeout + finally dengan toast sukses/error spesifik.",
    location: "POS → Cetak Struk & Bayar QRIS; HQ → Pengaturan Struk",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.119",
    badge: "Perbaikan",
    title: "Header struk satu baris, simpan receipt_settings & rumus Laba Bersih Owner",
    summary:
      "Header struk (preview HQ, cetak thermal Mode Cepat & Mode Presisi, serta gambar PNG) menampilkan satu baris judul nama toko/cabang tanpa baris cabang terpisah atau dobel. Simpan Pengaturan Struk hanya menulis kolom live tabel receipt_settings (tanpa phone/address yang tidak ada di skema 40 kolom) sambil tetap menyimpannya di outlets.settings.receipt sehingga tidak lagi melempar error palsu. Kartu 5. Laba Bersih Owner di Alokasi Kas kini menghitung Laba Bersih Riil − Kas & Gaji Keluar agar konsisten memotong Celengan Operasional.",
    location: "HQ → Pengaturan Struk & Alokasi Kas; POS → Cetak Struk",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.118",
    badge: "Perbaikan",
    title: "Alokasi & celengan WIB, integritas kas, stok, payroll & QRIS",
    summary:
      "Alokasi Kas memakai filter periode WIB (Hari Ini, Kemarin, 7 Hari Terakhir, Bulan Ini, Semua Waktu, Rentang Kalender) dengan batas hari 00:00–23:59 WIB, dan tiga kartu celengan dapat dibuka/tutup. Refund/Void POS menampilkan peringatan bila update kas shift, cash_movements, atau reversal stok gagal. Payroll hanya sukses setelah status tersimpan server; hapus staf mencabut akun Auth yang tidak lagi terikat bisnis; OTP reset password wajib terverifikasi; webhook QRIS merekonsiliasi sales_orders; open bill yang gagal simpan ditandai pending-sync; increment voucher atomik dibatasi usage_limit; Login Activity memakai Asia/Jakarta; zoom halaman tidak lagi dikunci.",
    location: "HQ → Alokasi Kas, Staf, Pengaturan Akun & Aktivitas Login; POS → Pesanan, Meja & QRIS",
    targetRoute: "/money-allocation",
  },
  {
    version: "2.0.117",
    badge: "Perbaikan",
    title: "Struk, floating dock HP, dan layout mobile rapi",
    summary:
      "Mode cetak struk dari Pengaturan Struk dipakai konsisten di preview HQ, Test Print, dan /pos; navigasi bawah HP menjadi floating dock dengan grid lengkap; layout utama HQ/POS di layar kecil lebih rapat dan tidak tertutup dock.",
    location: "HQ → Pengaturan Struk, Mobile HQ/POS",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.116",
    badge: "Perbaikan",
    title: "Perbaikan BOM POS dan kolom shift live",
    summary:
      "Checkout BOM menggunakan semua item resep tanpa kolom inventory_items.sku; payload order, pergerakan stok, dan shift diselaraskan dengan schema DB live.",
    location: "POS → Checkout & Shift Kasir",
    targetRoute: "/pos",
  },
  {
    version: "2.0.115",
    badge: "Perbaikan",
    title: "Simpan menu tanpa menggantung, cabang tersimpan, omzet bersih non-PB1",
    summary:
      "Edit Menu tidak lagi menggantung: seluruh langkah simpan (update menu, foto/framing, sinkron resep & bahan, refresh daftar) dibungkus timeout + try/catch/finally, modal langsung tertutup setelah update utama sukses, dan API update-item berjalan paralel dengan FK varian/resep yang benar. Simpan Cabang hanya mengirim kolom live (is_active) dan menyimpan mode operasional ke outlets.settings dengan pesan error Supabase spesifik. Alokasi Kas membaca PB1 per item dari selected_options.order_meta.tax_amount sehingga omzet bersih non-PB1 Rp 58.000 dan PB1 Rp 2.000 tampil benar.",
    location: "HQ → Menu, Cabang, Alokasi Kas",
    targetRoute: "/menu",
  },
  {
    version: "2.0.114",
    badge: "Perbaikan",
    title: "Foto menu WYSIWYG di Editor, /menu, dan /pos",
    summary:
      "Editor Foto Menu & Framing POS, kartu daftar HQ /menu, dan kartu produk kasir /pos kini memakai satu komponen gambar bersama (MenuPhotoFrame) dengan bingkai 1:1, object-fit contain, serta rumus translate/scale/rotate yang identik. Framing di Editor (posisi X/Y, zoom, rotasi) jadi 100% WYSIWYG di /menu dan /pos; kartu /pos tidak lagi memotong bagian atas foto.",
    location: "HQ → Menu, POS → Kasir",
    targetRoute: "/menu",
  },
  {
    version: "2.0.113",
    badge: "Perbaikan",
    title: "Cabang, menu, alokasi kas — simpan & omzet/BOM benar",
    summary:
      "Simpan mode operasional cabang (Cafe / Dine-In + KDS) tidak lagi menggantung: timeout, toast error, dan modal tertutup setelah sukses. Edit menu memuat crop/zoom dari DB dan simpan dengan timeout. Alokasi kas: omzet kotor/bersih dari order (PB1 terpisah), celengan BOM memakai yield & cost inventori live tanpa scaling salah (mis. Rp 29/24/9).",
    location: "HQ → Cabang, Menu, Alokasi Kas",
    targetRoute: "/money-allocation",
  },
  {
    version: "2.0.112",
    badge: "Perbaikan",
    title: "Outlet, alokasi kas, menu, payroll & snapshot",
    summary:
      "Edit cabang menyimpan konfigurasi operasional (Cafe/Dine-In, KDS) lewat outlets.settings sehingga tidak gagal saat kolom wave-2 belum ada di DB live; modal detail cabang memakai daftar staf sama dengan kartu luar. Alokasi kas menampilkan omzet bersih setelah PB1, HPP celengan BOM dari cost_price inventori, dan target celengan operasional harian/bulanan konsisten. Edit foto menu memuat image_position dari API; payroll memfilter absensi per tanggal kerja. loadSnapshot memuat item order per-chunk dengan peringatan log bila gagal.",
    location: "HQ → Cabang, Alokasi Kas, Menu, Staf, POS",
    targetRoute: "/outlets",
  },
  {
    version: "2.0.111",
    badge: "Perbaikan",
    title: "Rincian menu & cabang lengkap saat fallback snapshot",
    summary:
      "Saat fallback snapshot aktif, Performance Menu kini membangun rincian per menu dari snapshot: qty terjual, omzet per menu, HPP BOM aktual dari menu_recipes/snapshot (mis. Rp 3.220), margin, dan total porsi terjual, sehingga grafik Menu Paling Populer, kartu Menu Terlaris/Menu Terendah, dan tabel Detail Performa per Menu terisi untuk seluruh menu aktif. Performance Outlet membangun pendapatan per cabang dari snapshot orders & outlets sehingga grafik Pendapatan per Cabang dan kartu Cabang Unggulan menampilkan cabang beromzet tertinggi (mis. Kebab's Choice - Pasar Jumat Rp 60.000) alih-alih Outlet Utama Rp 0. preferSnapshotWhenAnalyticsEmpty juga melengkapi rincian menu/cabang yang kosong atau bernilai nol tanpa menimpa ringkasan omzet.",
    location: "HQ → Laporan Performa → Performa Menu & Performa Outlet",
    targetRoute: "/performance-menu",
  },
  {
    version: "2.0.110",
    badge: "Perbaikan",
    title: "Struk tidak hang & laporan performa selaras Insight",
    summary:
      "Halaman Pengaturan Struk memakai settleWithTimeout pada fetch receipt_settings dan daftar outlet, dengan fallback getActiveReceiptSettings dari cache lokal agar form tidak stuck loading. Performance Outlet dan Performance Menu berbagi modul snapshot-analytics-fallback: Promise.race timeout 4,5 detik, preferSnapshotWhenAnalyticsEmpty saat API kosong, dan buildSnapshotAnalyticsFallback saat timeout atau error. Label konversi yield untuk bahan stok pcs dan resep pack (mis. Tortilla) ditampilkan sebagai 1 pack = N pcs.",
    location: "HQ → Pengaturan Struk; Laporan Performa; Inventori",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.109",
    badge: "Perbaikan",
    title: "Performance Outlet/Menu & struk sinkron HQ",
    summary:
      "Performance Outlet dan Performance Menu memakai resolver business_id serta sumber fetch yang sama dengan Insight Analytics, sehingga Total Omzet, Jumlah Order, Produk Terjual, metode pembayaran, dan grafik tidak lagi Rp 0. Performance Menu menggabungkan resep BOM dari menu_recipes (menu-recipe-merge) agar porsi, omzet, dan HPP aktual tampil. Struk thermal dan preview mengikuti receipt_settings HQ (header, footer, nama toko, alamat, telepon) termasuk field yang sengaja dikosongkan, tanpa footer hardcode; label konversi Tortilla ikut tampil di inventori.",
    location: "HQ → Laporan Performa; POS → Struk & Printer; HQ/POS → Inventori",
    targetRoute: "/performance-outlet",
  },
  {
    version: "2.0.108",
    badge: "Perbaikan",
    title: "PJ01, yield inventori, HPP BOM & data live",
    summary:
      "Perbaikan data production Pasar Jumat (harga bahan, resep menu, alamat, shift ganda). Tampilan Setara inventori memakai pembagian yield; HPP Performance Menu dari BOM resep, bukan 40% harga jual; keamanan outlet tanpa email uji hardcoded.",
    location: "HQ → Inventori, Menu, Laporan; Live Supabase PJ01",
    targetRoute: "/inventory",
  },
  {
    version: "2.0.107",
    badge: "Perbaikan",
    title: "Audit QA: laporan, printer, shift & sinkron HQ",
    summary:
      "Laporan dan alokasi dana memuat order lintas business yang dapat diakses; kartu Omzet Hari Ini memakai rentang WIB; RawBT dibatasi Android dengan fallback cetak browser; printer label minuman nonaktif mengunci UI; pembukaan shift ganda dicegah; email staf outlet diambil dari profiles.",
    location: "HQ → Laporan, POS → Profil & Shift",
    targetRoute: "/insight-analytics",
  },
  {
    version: "2.0.106",
    badge: "Perbaikan",
    title: "Foto menu, BOM, varian POS & polling HQ",
    summary:
      "Transform foto menu tersimpan ke products/menu_items/outlets.settings; BOM menu_recipes terbaca di tab Varian & Resep; POS menampilkan badge Varian; polling HQ dan query pos_shifts/receipt_settings dirapikan.",
    location: "HQ → Menu, POS",
    targetRoute: "/menu",
  },
  {
    version: "2.0.105",
    badge: "Perbaikan",
    title: "BOM menu & foto edit menu",
    summary:
      "API menu dan POS menggabungkan resep relasional (menu_recipes) ke kunci product_id dan varian ukuran. Foto menu memakai cache-buster; update-item menulis image_url ke products dan menu_items.",
    location: "HQ → Menu & Inventori, POS",
    targetRoute: "/menu",
  },
  {
    version: "2.0.104",
    badge: "Perbaikan",
    title: "Foto menu, QRIS & layout kasir/HQ",
    summary:
      "loadSnapshot mengambil image_url dan menggabungkan settings outlet untuk QRIS. Shell desktop mengunci sidebar; modal varian/pembayaran/QRIS memakai panel putih + header Forest Noir.",
    location: "POS & HQ",
    targetRoute: "/pos",
  },
  {
    version: "2.0.103",
    badge: "Perbaikan",
    title: "Daftar menu POS cabang tidak kosong",
    summary:
      "Katalog kasir tidak lagi memfilter menu dengan products.stock = 0; menu F&B mengandalkan status aktif, penugasan outlet, dan BOM bahan. Memperbaiki tampilan kosong di PJ01 saat semua produk ber-stok nol di tabel products.",
    location: "POS → Kasir",
    targetRoute: "/pos",
  },
  {
    version: "2.0.102",
    badge: "Perbaikan",
    title: "Outlet PJ01, staf cabang & foto menu",
    summary:
      "Query cabang memakai kolom is_active yang ada di DB live sehingga Masuk POS Kasir tidak kosong; create-staff menulis outlet lewat staff_profiles/settings; foto menu mendapat cache-buster dan invalidasi cache setelah simpan.",
    location: "HQ → Dashboard & Menu",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.101",
    badge: "Peningkatan",
    title: "Backend Supabase region Singapore",
    summary:
      "Infrastruktur database dan auth dialihkan ke project Supabase baru di Singapore dengan skema produksi, isolasi tenant, dan akun HQ/POS siap pakai.",
    location: "Sistem → Infrastruktur",
    targetRoute: "/auth",
  },
  {
    version: "2.0.100",
    badge: "Perbaikan",
    title: "Egress HQ hemat & Realtime ringan",
    summary:
      "Filter tanggal default Dashboard hari ini dan laporan 30 hari terakhir, Realtime sales_orders menyegarkan pesanan tanpa loadSnapshot penuh, serta query shift/kas dan cap rentang panjang mencegah unduhan tak terbatas.",
    location: "HQ → Dashboard & laporan",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.99",
    badge: "Perbaikan",
    title: "Hemat egress Supabase & inventori instan",
    summary:
      "Query daftar inventori/waste/mutasi memakai kolom eksplisit, cache SWR 3 menit, polling dijeda saat tab tersembunyi, dan refresh snapshot didebounce agar kuota egress tidak terkuras oleh poller dan Realtime.",
    location: "POS → Inventori & sinkron data",
    targetRoute: "/pos/inventory",
  },
  {
    version: "2.0.98",
    badge: "Peningkatan",
    title: "Pembuka Forest Noir Luxury",
    summary:
      "Animasi pembuka tablet diperbarui menjadi Forest Noir Luxury Opening (~3,3 detik) dengan logo asli, partikel ringan, dan transisi native Android tanpa kedip putih. Splash tetap sekali per sesi cold-launch.",
    location: "POS → Pembuka aplikasi",
    targetRoute: "/pos",
  },
  {
    version: "2.0.97",
    badge: "Peningkatan",
    title: "Pembaruan aplikasi tablet",
    summary:
      "Versi APK dinaikkan ke 2.0.97 agar tablet yang memakai versi 2.0.96 dapat mendeteksi pembaruan terbaru. Metadata versi web, changelog, dan Android diselaraskan.",
    location: "POS → Pembaruan Aplikasi",
    targetRoute: "/settings",
  },
  {
    version: "2.0.96",
    badge: "Peningkatan",
    title: "Checkout instan dan sidebar lebih ringan",
    summary:
      "Transaksi dicatat durable ke antrean lokal sebelum layar kasir dibuka kembali; sinkronisasi, stok, shift, KDS, dan integrasi berjalan di latar belakang. Sidebar terbuka dirampingkan ke 172px dengan animasi GPU-friendly.",
    location: "POS → Kasir dan Sidebar",
    targetRoute: "/pos",
  },
  {
    version: "2.0.95",
    badge: "Perbaikan",
    title: "Notifikasi Perbaikan lebih jelas dan konsisten",
    summary:
      "Rail POS tertutup menjadi kapsul 52px dengan logo PNG transparan dan titik merah yang tidak menutupi ikon. Tab Kerusakan dan Pengajuan Barang kini menyimpan status dibaca per outlet/pengguna; tema Forest Noir menjadi hijau default.",
    location: "POS → Sidebar, Perbaikan, dan Tema",
    targetRoute: "/pos/maintenance",
  },
  {
    version: "2.0.94",
    badge: "Perbaikan",
    title: "Luxury Sidebar presisi: zero seam & rail kompak",
    summary:
      "Tab aktif sidebar terbuka menyatu 100% ke konten putih dengan lengkungan concave 18px, padding menu/utilitas dirapikan agar semua ikon utuh di layar 720–768px, dan token Luxury Emerald diselaraskan.",
    location: "POS → Sidebar dan area konten",
    targetRoute: "/settings",
  },
  {
    version: "2.0.93",
    badge: "Perbaikan",
    title: "Sambungan tab Luxury Sidebar tanpa celah",
    summary:
      "Area konten POS kini putih penuh setinggi layar; tab aktif memakai fillet concave yang lebih halus dan ikon menu sejajar rapi tanpa clipping.",
    location: "POS → Sidebar dan area konten",
    targetRoute: "/settings",
  },
  {
    version: "2.0.92",
    badge: "Perbaikan",
    title: "Luxury Gradient Sidebar lebih hidup dan presisi",
    summary:
      "Gradasi sidebar menampilkan glow sesuai tema, rail POS tertutup menjadi kapsul ringkas, dan tab aktif sidebar terbuka menyatu mulus dengan area konten.",
    location: "POS & HQ → Tema dan navigasi",
    targetRoute: "/settings",
  },
  {
    version: "2.0.91",
    badge: "Peningkatan",
    title: "Tema Luxury Gradient & sidebar POS lebih lega",
    summary:
      "Warna aksen mengikuti tema aktif dengan gradasi elegan, sidebar kasir dimulai dalam rail ikon dan dapat dibuka dari logo, serta pilihan modifier tampil lebih ringkas tanpa mengurangi validasi wajib.",
    location: "POS & HQ → Tema, navigasi, dan keranjang",
    targetRoute: "/settings",
  },
  {
    version: "2.0.90",
    badge: "Perbaikan",
    title: "Kasir POS penuh, navigasi ringan, dan Perbaikan seragam",
    summary:
      "Tampilan Kasir kembali mengisi tinggi viewport, daftar transaksi POS dimuat bertahap, perpindahan halaman memakai micro-fade ringan, dan halaman Perbaikan kini selaras dengan Inventaris.",
    location: "POS → Kasir, Pesanan, dan Perbaikan",
    targetRoute: "/pos",
  },
  {
    version: "2.0.89",
    badge: "Peningkatan",
    title: "Perpindahan halaman POS & HQ lebih halus",
    summary:
      "Konten halaman kini masuk dengan transisi ringan tanpa menggerakkan navigasi, tab dan kategori berganti lebih lembut, data tampil bertahap, serta interaksi keranjang dan scroll lebih responsif.",
    location: "POS & HQ → Navigasi, tab, dan katalog",
  },
  {
    version: "2.0.88",
    badge: "Peningkatan",
    title: "Notifikasi HQ lebih bersih dengan animasi iOS",
    summary:
      "Popover Update Penting kini khusus untuk daftar pemberitahuan; kontrol suara tersedia di Pengaturan HQ. Klik di luar, Escape, tombol lonceng, dan item notifikasi menutup popover dengan animasi keluar halus.",
    location: "HQ → Pengaturan → Notifikasi & Suara",
    targetRoute: "/settings",
  },
  {
    version: "2.0.87",
    badge: "Fitur Baru",
    title: "Laporan waste outlet dengan persetujuan HQ",
    summary:
      "POS dapat melaporkan waste per menu/BOM atau bahan baku, menambahkan foto bukti, dan melihat status persetujuan. HQ menyetujui atau menolak dengan alasan; stok hanya berkurang sekali setelah persetujuan.",
    location: "POS → Inventaris → Laporan Waste dan HQ → Barang Terbuang",
    targetRoute: "/waste",
  },
  {
    version: "2.0.86",
    badge: "Perbaikan",
    title: "Transfer Gudang Pusat dan alokasi biaya otomatis",
    summary:
      "Transfer stok kini dapat dikirim dari Gudang Pusat/shared dengan validasi stok dan penerimaan idempoten. Celengan operasional terhitung otomatis per hari penjualan WIB, saldo tiap pos terpisah, dan pembayaran memerlukan konfirmasi.",
    location: "HQ -> Transfer Stok dan Alokasi & Celengan",
    targetRoute: "/stock-transfer",
  },
  {
    version: "2.0.85",
    badge: "Peningkatan",
    title: "Splash screen cold-launch dengan animasi logo baru",
    summary:
      "Saat aplikasi tablet dibuka, logo dan wordmark Kebab's Choice tampil dengan animasi spring dan kilau di atas latar hijau brand; splash hanya muncul sekali per sesi dan menghormati pengaturan reduced motion.",
    location: "Aplikasi Tablet POS -> Layar Pembuka",
  },
  {
    version: "2.0.60",
    badge: "Perbaikan",
    title: "Notifikasi terpusat dan titik merah mengalir ke menu induk",
    summary:
      "Bel HQ langsung menghapus notifikasi saat dibuka dan menyediakan Tandai Semua Dibaca; titik merah grup Produk & Stok serta Cabang & Tim mewarisi unread sub-menu, termasuk navigasi mobile. Status dibaca tetap memakai timestamp server/client tertinggi agar item lama tidak muncul kembali setelah refresh atau polling.",
    location: "POS & HQ -> Notifikasi dan Navigasi",
    targetRoute: "/outlet-maintenance",
  },
  {
    version: "2.0.59",
    badge: "Perbaikan",
    title: "Siklus tugas rutin Owner akurat menurut WIB",
    summary:
      "Tugas rutin yang selesai kini tidak muncul kembali atau menambah badge sebelum siklus harian, mingguan, atau bulanan berikutnya; tab Selesai menampilkan tanggal kemunculan berikutnya dan jadwal akhir bulan tidak melompat bulan.",
    location: "HQ -> Tugas Owner",
    targetRoute: "/owner-tasks",
  },
  {
    version: "2.0.58",
    badge: "Peningkatan",
    title: "Notifikasi lebih jelas, chat lebih nyaman, QRIS lebih meyakinkan",
    summary:
      "Titik merah POS/HQ kini mengikuti tab, tiket, pesanan, dan chat yang belum dibaca secara terpisah serta padam saat item dibuka. Chat memakai ruang dan warna slate/emerald yang lebih lega tanpa aksen krem; gambar pembayaran QRIS menampilkan rincian add-on, identitas outlet, dan nama merchant QRIS dari payload.",
    location: "POS & HQ -> Notifikasi, Chat, Pembayaran QRIS",
    targetRoute: "/outlet-maintenance",
  },
  {
    version: "2.0.57",
    badge: "Peningkatan",
    title: "Pindah fitur lebih sigap, laporan pesanan lebih fleksibel",
    summary:
      "Menu HQ memakai akses role cache-first dengan validasi latar belakang; halaman fitur utama dimuat dalam chunk terpisah dengan fallback ringan dan prefetch modul saat idle. Laporan pesanan kini menyediakan filter Kemarin, 7/30 hari terakhir, serta tanggal atau rentang custom berdasarkan WIB.",
    location: "POS & HQ -> Navigasi dan Laporan Pesanan",
    targetRoute: "/orders",
  },
  {
    version: "2.0.56",
    badge: "Perbaikan",
    title: "Notifikasi berbunyi hanya saat ada kabar nyata",
    summary:
      "Bunyi hantu saat buka halaman, login, ganti cabang, atau setelah aplikasi bangun dari background dihapus; setiap nada kini selalu disertai toast berlabel seperti Pesanan WA Baru, Permintaan Stok Baru, dan Tiket Perbaikan Baru yang bisa diketuk untuk membuka halamannya. Nada beep lama diganti bel lembut offline, dan halaman Perbaikan di POS kembali memakai satu sidebar dengan menu POS lain.",
    location: "POS & HQ -> Notifikasi, Lonceng Update Penting, Perbaikan",
    targetRoute: "/pos/maintenance",
  },
  {
    version: "2.0.55",
    badge: "Perbaikan",
    title: "Harga opsi dinamis tampil di semua struk",
    summary:
      "Pilihan berbayar dari grup apa pun seperti saus dan packaging kini tersimpan konsisten dan ditampilkan sebagai baris terpisah di struk thermal, preview, dan gambar WhatsApp/QRIS; varian ukuran tetap masuk ke harga dasar.",
    location: "POS -> Struk Thermal, Preview, dan WhatsApp/QRIS",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.54",
    badge: "Perbaikan",
    title: "Nomor order rapi dan preview menampilkan add-on",
    summary:
      "Awalan pagar nomor order dinormalisasi menjadi satu; preview struk menampilkan varian, modifier gratis, dan harga add-on dengan total yang sesuai.",
    location: "Pengaturan Struk -> Preview Thermal",
    targetRoute: "/receipt-settings",
  },
  {
    version: "2.0.53",
    badge: "Peningkatan",
    title: "Harga add-on terpisah dan nama menu ditebalkan",
    summary:
      "Struk thermal, preview, dan PNG WhatsApp menampilkan harga dasar serta add-on berbayar per baris; nama menu dicetak tebal tanpa mengubah total transaksi.",
    location: "Pengaturan Printer & POS -> Struk Thermal",
    targetRoute: "/printer-settings",
  },
  {
    version: "2.0.52",
    badge: "Perbaikan",
    title: "Struk thermal 58mm kembali lurus satu baris",
    summary:
      "Lebar cetak dikunci 32 kolom untuk 58mm dan 48 kolom untuk 80mm; font standar, tanggal ringkas, harga rata kanan, dan garis pemisah mencegah baris struk terpotong.",
    location: "Pengaturan Printer & POS -> Struk Thermal",
    targetRoute: "/printer-settings",
  },
  {
    version: "2.0.51",
    badge: "Perbaikan",
    title: "Font thermal sesuai pilihan dan cetak lebih cepat",
    summary:
      "Ukuran teks kecil, normal, dan besar kini diterapkan ke struk thermal serta preview; pencetakan langsung memakai cache lokal tanpa menunggu Supabase.",
    location: "Pengaturan Printer & POS -> Struk Thermal",
    targetRoute: "/printer-settings",
  },
  {
    version: "2.0.50",
    badge: "Perbaikan",
    title: "Struk thermal mengikuti pengaturan printer",
    summary:
      "Kapitalisasi toko dipertahankan, karakter ESC/POS disanitasi, item dan modifier dirapikan per baris, serta metadata dan pembayaran dibuat lebih ringkas.",
    location: "Pengaturan Printer & POS -> Struk Thermal",
    targetRoute: "/printer-settings",
  },
  {
    version: "2.0.49",
    badge: "Peningkatan",
    title: "Data langsung diperbarui saat notifikasi push masuk",
    summary:
      "Push FCM langsung menyegarkan notifikasi, tiket dan chat perbaikan, permintaan stok, serta pesanan WA tanpa mempercepat polling 60 detik.",
    location: "POS & HQ -> Notifikasi perangkat",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.48",
    badge: "Peningkatan",
    title: "Kuota Supabase kembali aman",
    summary:
      "Poller notifikasi POS & HQ kini berjalan tiap 60 detik dan berhenti saat layar mati, sehingga pemakaian data turun drastis tanpa mengurangi notifikasi real-time.",
    location: "POS & HQ -> Semua halaman",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.48",
    badge: "Peningkatan",
    title: "Daftar lebih ringan, foto dimuat saat dibuka",
    summary:
      "Daftar tiket perbaikan, absensi, dan riwayat tidak lagi mengunduh foto base64. Foto bukti dan selfie dimuat hanya ketika detailnya dibuka.",
    location: "Perbaikan & Pengajuan, Absensi, Pesanan",
    targetRoute: "/outlet-maintenance",
  },
  {
    version: "2.0.48",
    badge: "Perbaikan",
    title: "Pindah tab tidak memicu unduhan berulang",
    summary:
      "Pembaruan saat aplikasi kembali aktif dibatasi maksimal satu kali per 15 detik dan memakai cache lima menit untuk data cabang serta pengaturan struk.",
    location: "POS & HQ -> Sinkronisasi latar belakang",
    targetRoute: "/pos/profile",
  },
  {
    version: "2.0.47",
    badge: "Fitur Baru",
    title: "Notifikasi push native di tablet",
    summary:
      "Permintaan stok, laporan kerusakan, pengajuan barang, dan pesanan WA kini muncul di status bar Android dengan bunyi nada sistem serta getar walau aplikasi ditutup atau layar terkunci.",
    location: "POS & HQ -> Notifikasi perangkat",
    targetRoute: "/pos/profile",
  },
  {
    version: "2.0.47",
    badge: "Fitur Baru",
    title: "Ketuk notifikasi langsung ke halaman terkait",
    summary:
      "Ketukan pada notifikasi membuka halaman permintaan stok, tiket perbaikan, atau daftar pesanan sesuai jenis kejadiannya tanpa perlu mencari menu.",
    location: "POS & HQ -> Status bar Android",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.47",
    badge: "Peningkatan",
    title: "Token perangkat terkelola otomatis",
    summary:
      "Token push tiap perangkat disimpan per bisnis dan portal, dibersihkan saat keluar akun atau perangkat dicabut, dan token usang dihapus otomatis oleh server.",
    location: "POS & HQ -> Akun perangkat",
    targetRoute: "/pos/profile",
  },
  {
    version: "2.0.46",
    badge: "Perbaikan",
    title: "Kerusakan dan pengajuan barang terpisah",
    summary:
      "POS dan HQ memisahkan tiket berdasarkan request_type, menyimpan jumlah serta estimasi harga pembelian, dan menampilkan status sesuai jenis permintaan.",
    location: "POS & HQ -> Perbaikan / Pengajuan Barang",
    targetRoute: "/outlet-maintenance",
  },
  {
    version: "2.0.46",
    badge: "Perbaikan",
    title: "Status selesai dan tracker lebih jelas",
    summary:
      "Status resolved menuntaskan ketiga langkah tracker; tombol pengajuan barang memakai label ringkas dan perubahan langsung terlihat setelah tersimpan.",
    location: "HQ -> Perbaikan & Pengajuan",
    targetRoute: "/outlet-maintenance",
  },
  {
    version: "2.0.46",
    badge: "Perbaikan",
    title: "Titik merah padam saat notifikasi dibuka",
    summary:
      "Status dibaca POS dan HQ memakai satu penyimpanan last_seen_at berbasis timestamp server serta diperbarui langsung saat halaman atau tab dilihat.",
    location: "POS & HQ -> Notifikasi operasional",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.46",
    badge: "Peningkatan",
    title: "Suara notifikasi lebih andal di tablet",
    summary:
      "Chime WAV dua nada tersedia tanpa file eksternal, dibuka kuncinya pada interaksi pertama, dan poller hanya membunyikan perubahan baru setelah baseline.",
    location: "POS & HQ -> Pengaturan Suara / Notifikasi",
    targetRoute: "/pos/profile",
  },
  {
    version: "2.0.45",
    badge: "Fitur Baru",
    title: "Pengajuan pembelian barang cabang",
    summary:
      "Outlet dapat mengajukan barang atau alat dengan jumlah, estimasi harga, alasan, dan foto; HQ dapat menyetujui, menandai sudah dibeli, menolak dengan alasan, atau chat cabang.",
    location: "POS -> Perbaikan -> Pengajuan Barang / HQ -> Perbaikan & Pengajuan",
    targetRoute: "/pos/maintenance",
  },
  {
    version: "2.0.45",
    badge: "Peningkatan",
    title: "Perbaikan pindah ke sidebar POS",
    summary:
      "Laporan kerusakan kini berada di halaman khusus dengan tab kerusakan dan pengajuan barang, titik merah untuk update, dan ruang chat penuh.",
    location: "POS -> Sidebar -> Perbaikan",
    targetRoute: "/pos/maintenance",
  },
  {
    version: "2.0.44",
    badge: "Fitur Baru",
    title: "Pesanan WA punya 4 tahap yang jelas",
    summary:
      "Setelah pembayaran lunas, pesanan pindah ke tahap Diproses, lalu Siap Diambil dengan tombol Kabari WA, dan baru Selesai setelah pelanggan mengambil pesanannya.",
    location: "POS -> Smart Cart -> Pesanan WA",
    targetRoute: "/pos",
  },
  {
    version: "2.0.44",
    badge: "Perbaikan",
    title: "Titik merah dan suara notifikasi kembali berbunyi",
    summary:
      "Notifikasi dipindai setiap 18 detik, saat aplikasi kembali aktif, dan saat koneksi pulih, serta hanya ditandai terbaca ketika daftarnya benar-benar dibuka.",
    location: "POS & HQ -> Sidebar dan Lonceng Update",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.44",
    badge: "Peningkatan",
    title: "Detail tiket perbaikan lebih rapi",
    summary:
      "Detail tiket hanya menampilkan info, tracker tiga tahap, foto, dan tindak lanjut HQ. Ruang chat penuh dengan balas cepat dibuka lewat tombol Chat HQ atau Chat Cabang.",
    location: "POS -> Lapor Kerusakan & HQ -> Perbaikan Outlet",
    targetRoute: "/outlet-maintenance",
  },
  {
    version: "2.0.44",
    badge: "Perbaikan",
    title: "Header kasir lega di tablet landscape",
    summary:
      "Tombol Lapor Kerusakan tidak lagi terpotong: Sync Sekarang hanya muncul saat offline atau ada antrean, dan kolom cari menu menyesuaikan lebar layar.",
    location: "POS -> Kasir Utama",
    targetRoute: "/pos",
  },
  {
    version: "2.0.44",
    badge: "Peningkatan",
    title: "Gambar QRIS WhatsApp lebih simpel",
    summary:
      "Poster pembayaran kini berjudul PEMBAYARAN QRIS dengan nama outlet, nomor order, rincian, TOTAL, dan QRIS yang jelas tanpa istilah teknis.",
    location: "POS -> Pesanan WA",
    targetRoute: "/pos",
  },
  {
    version: "2.0.43",
    badge: "Peningkatan",
    title: "Permintaan stok dan bahan kritis lebih mudah dipantau",
    summary:
      "Riwayat permintaan memiliki tab khusus, update status menyalakan titik merah, dan strip bahan kritis dapat langsung membuka formulir permintaan restock.",
    location: "POS -> Persediaan Stok",
    targetRoute: "/pos/inventory",
  },
  {
    version: "2.0.43",
    badge: "Peningkatan",
    title: "Notifikasi operasional dan status cepat HQ",
    summary:
      "Lonceng Update Penting, badge tiket/transfer/tugas, serta empat kartu dashboard memberi tautan langsung ke pekerjaan yang perlu ditindaklanjuti.",
    location: "HQ -> Dashboard & Sidebar",
    targetRoute: "/dashboard",
  },
  {
    version: "2.0.43",
    badge: "Peningkatan",
    title: "Laporan shift PNG dan pengingat tutup shift",
    summary:
      "Riwayat shift dapat difilter, laporan tutup shift dibagikan sebagai PNG ke WhatsApp, dan banner mengingatkan shift lintas hari atau ganda.",
    location: "POS -> Shift & Kas",
    targetRoute: "/pos/shift-cash",
  },
  {
    version: "2.0.43",
    badge: "Perbaikan",
    title: "Suara notifikasi dan alasan transaksi lebih konsisten",
    summary:
      "AudioContext membuka suara setelah interaksi pertama, notifikasi WA/HQ memiliki preset, dan kas keluar maupun pembatalan Open Bill menyimpan alasan.",
    location: "POS & HQ -> Profil / Shift & Kas",
    targetRoute: "/pos/profile",
  },
  {
    version: "2.0.42",
    badge: "Peningkatan",
    title: "Shift & kas offline otomatis sync ke HQ",
    summary:
      "Buka/tutup shift shift-<ts>, mutasi kas, dan permintaan stok antre saat offline lalu backfill idempoten beserta remap shift_id untuk transaksi tertunda. Status Menunggu Sync tampil di riwayat kas.",
    location: "POS -> Shift & Kas / Inventori Cabang",
    targetRoute: "/pos/shift-cash",
  },
  {
    version: "2.0.42",
    badge: "Peningkatan",
    title: "Bill tertahan, kategori inventori, dan login activity terpusat",
    summary:
      "Hold order selaras open_bills di Supabase, kategori custom inventori lintas perangkat via pengaturan bisnis, ganti kasir mid-shift ke pos_shifts, serta riwayat login POS/HQ di pos_login_activity (localStorage hanya buffer).",
    location: "POS & HQ",
    targetRoute: "/login-activity",
  },
  {
    version: "2.0.41",
    badge: "Perbaikan",
    title: "Cabang Pasar Jumat kini tampil di Perbaikan Outlet",
    summary:
      "Nama cabang pelapor tiket kerusakan kembali muncul di kartu, detail, dan filter cabang HQ — termasuk tiket lama tanpa cabang.",
    location: "HQ -> Cabang & Tim -> Perbaikan Outlet",
    targetRoute: "/outlet-maintenance",
  },
  {
    version: "2.0.41",
    badge: "Fitur Baru",
    title: "Minta Stok ke HQ tersambung langsung",
    summary:
      "Permintaan stok dari POS kini masuk ke HQ. Setujui & Kirim atau Tolak dengan alasan langsung dari menu Transfer, dan status di POS ikut berubah.",
    location: "POS -> Inventory & HQ -> Produk & Stok -> Transfer",
    targetRoute: "/stock-transfer",
  },
  {
    version: "2.0.41",
    badge: "Fitur Baru",
    title: "Belanja PO memotong saldo celengan",
    summary:
      "Saat PO diterima, saldo Celengan Bahan Baku terpotong otomatis. Sisa belanja ditutup dari kas/modal dan tercatat di riwayat lengkap dengan nomor PO.",
    location: "HQ -> Produk & Stok -> Purchase Order",
    targetRoute: "/purchase-orders",
  },
  {
    version: "2.0.41",
    badge: "Fitur Baru",
    title: "Hapus tugas rutin di Tugas Owner",
    summary:
      "Setiap kartu tugas kini punya tombol hapus. Menghapus tugas rutin menghentikan jadwalnya sepenuhnya, termasuk yang sedang terkunci.",
    location: "HQ -> Utama -> Tugas Owner",
    targetRoute: "/owner-tasks",
  },
  {
    version: "2.0.40",
    badge: "Peningkatan",
    title: "Animasi pembuka baru, tampil satu kali",
    summary:
      "Layar pembuka kini tampil mulus sekali saat aplikasi dibuka, dengan logo, nama brand, dan garis loading yang halus.",
    location: "Saat membuka aplikasi",
  },
  {
    version: "2.0.40",
    badge: "Perbaikan",
    title: "Tugas rutin tidak lagi dobel",
    summary:
      "Menekan Selesai pada tugas rutin kini membuat tepat satu jadwal berikutnya dengan tanggal dan jam yang selalu maju.",
    location: "HQ -> Utama -> Tugas Owner",
    targetRoute: "/owner-tasks",
  },
  {
    version: "2.0.40",
    badge: "Peningkatan",
    title: "Klik Selesai terasa instan",
    summary:
      "Centang hijau, teks tercoret, dan perpindahan ke kelompok Selesai muncul seketika tanpa menunggu jaringan.",
    location: "HQ -> Utama -> Tugas Owner",
    targetRoute: "/owner-tasks",
  },
  {
    version: "2.0.40",
    badge: "Fitur Baru",
    title: "Tugas Owner pindah ke menu Utama",
    summary:
      "Menu Tugas Owner kini ada di grup Utama tepat di bawah Alokasi & Celengan agar lebih cepat dijangkau.",
    location: "HQ -> Sidebar -> Utama",
    targetRoute: "/owner-tasks",
  },
  {
    version: "2.0.39",
    badge: "Fitur Baru",
    title: "Efek suara custom dan micro-animation",
    summary: "Atur suara khusus dan animasi halus agar pengalaman kasir terasa lebih nyaman.",
    location: "Profil POS -> Tampilan & Perangkat Kasir -> Efek Suara & Animasi",
    targetRoute: "/pos/profile",
  },
  {
    version: "2.0.39",
    badge: "Peningkatan",
    title: "Ringkasan penjualan lebih akurat",
    summary:
      "Ringkasan 7 dan 30 hari kini lebih akurat, tetap utuh saat melewati 1.000 baris, dan mengikuti waktu Indonesia Barat.",
    location: "HQ -> Analitik -> Ringkasan Penjualan",
    targetRoute: "/analytics",
  },
  {
    version: "2.0.39",
    badge: "Perbaikan",
    title: "Pajak dan Split Bill lebih aman",
    summary:
      "PB1 nonaktif benar-benar menjadi 0% dan pembagian pembayaran tidak menggandakan pengurangan stok bahan.",
    location: "POS -> Pembayaran dan Split Bill",
    targetRoute: "/pos",
  },
  {
    version: "2.0.38",
    badge: "Fitur Baru",
    title: "Pilih mode Quick Service atau Cafe",
    summary:
      "Sesuaikan alur kerja cabang untuk layanan cepat atau layanan meja tanpa menu yang tidak diperlukan.",
    location: "HQ -> Cabang / Outlet -> Mode Operasional & Fitur Cabang",
    targetRoute: "/outlets",
  },
  {
    version: "2.0.38",
    badge: "Peningkatan",
    title: "Kontrol tutup kas dan tiket dapur",
    summary:
      "Blind Close, tiket dapur, serta harga dan komisi pesanan ojol kini tersedia untuk mendukung operasional outlet.",
    location: "HQ -> Cabang / Outlet -> Mode Operasional & Fitur Cabang",
    targetRoute: "/outlets",
  },
  {
    version: "2.0.38",
    badge: "Fitur Baru",
    title: "Meja, Open Bill, dan Split Bill",
    summary:
      "Kelola meja cafe, simpan Open Bill di cloud, dan pisahkan pembayaran dengan alur yang lebih praktis.",
    location: "POS -> Meja dan Open Bill",
    targetRoute: "/pos",
  },
  {
    version: "2.0.38",
    badge: "Fitur Baru",
    title: "Layar pesanan dapur",
    summary: "Pantau dan proses tiket pesanan dapur secara langsung dari layar KDS.",
    location: "HQ -> KDS (/kds)",
    targetRoute: "/kds",
  },
  {
    version: "2.0.38",
    badge: "Fitur Baru",
    title: "Tukar poin dan voucher promo",
    summary: "Atur hadiah loyalitas dan voucher promosi cabang dari pengelolaan HQ.",
    location: "HQ -> Cabang / Outlet dan Voucher",
    targetRoute: "/vouchers",
  },
  {
    version: "2.0.37",
    badge: "Fitur Baru",
    title: "Buka Shopee Partner sekali sentuh",
    summary:
      "Akses Shopee Partner langsung dari POS atau modal QRIS untuk mempercepat layanan pesanan online.",
    location: "Sidebar Kiri POS dan Modal QRIS",
    targetRoute: "/pos",
  },
  {
    version: "2.0.37",
    badge: "Peningkatan",
    title: "Absensi wajah lebih siap digunakan",
    summary:
      "Kalibrasi verifikasi wajah berurutan dan kecerahan otomatis membantu proses absensi lebih stabil.",
    location: "POS -> Absensi -> Verifikasi Wajah",
    targetRoute: "/pos/attendance",
  },
];

const LAST_SEEN_VERSION_KEY = "kebabschoicepos_whats_new_last_seen_version";

function readLastSeenVersion(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(LAST_SEEN_VERSION_KEY);
  } catch {
    return null;
  }
}

function compareVersions(left: string, right: string): number | null {
  const leftParts = left.match(/\d+/g)?.map(Number);
  const rightParts = right.match(/\d+/g)?.map(Number);
  if (!leftParts?.length || !rightParts?.length) return null;

  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function getUnseenChangelog(
  lastSeenVersion: string | null = readLastSeenVersion(),
): AppChangelogEntry[] {
  const seenVersion = String(lastSeenVersion || "").trim();
  if (!seenVersion) return [...APP_CHANGELOG_ENTRIES];

  return APP_CHANGELOG_ENTRIES.filter((entry) => {
    const comparison = compareVersions(entry.version, seenVersion);
    return comparison === null || comparison > 0;
  });
}

export function markChangelogSeen(version: string = APP_RELEASE_VERSION): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, String(version));
  } catch {
    // Changelog tetap dapat dibuka meski penyimpanan browser tidak tersedia.
  }
}

export function getChangelogSummary(version?: string): string {
  const normalizedVersion = String(version || "").match(/\d+(?:\.\d+)*/)?.[0];
  const matchingEntries = normalizedVersion
    ? APP_CHANGELOG_ENTRIES.filter((entry) => entry.version === normalizedVersion)
    : [];
  const entries = matchingEntries.length
    ? matchingEntries
    : APP_CHANGELOG_ENTRIES.filter((entry) => entry.version === APP_RELEASE_VERSION);

  return entries.map((entry) => entry.summary).join(" ");
}
