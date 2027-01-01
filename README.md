# DRACK Pay — PT Drack Things Indonesia

## Model bisnis dan pencairan KAS di Cloudflare

DRACK Pay menyediakan verifikasi pembayaran langsung serta opsi penitipan dan pencairan manual KAS. USDT tetap masuk langsung ke merchant. Penitipan KAS nonaktif secara bawaan. Penerimaan dana untuk pihak lain mengubah kewajiban operasional dan hukum. Tinjau perizinan, wilayah layanan, persetujuan merchant, perlindungan aset, verifikasi usaha, pemantauan transaksi, rekonsiliasi dan penanganan sengketa sebelum mengaktifkan. Larangan pembayaran kripto domestik Indonesia dalam ketentuan tetap berlaku.

1. Pemilik membuka Admin → Pengaturan → Settlement KAS. Isi alamat publik mainnet milik perusahaan yang terpisah dari alamat toko, verifikasi kepemilikannya di luar aplikasi, lalu periksa tarif (awal 2 KAS). Jangan masukkan kunci privat ke server. Perubahan berlaku untuk semua tagihan KAS baru. Pertahankan akses ke alamat lama selama ada tagihan yang bisa dibayar atau kewajiban tersisa.
2. Saat aktif, alamat penerima checkout adalah DRACK Pay. Alamat tujuan pencairan tetap alamat toko saat penerbitan. Harga harus melebihi tarif. Nominal pembayaran mencakup angka unik di bawah 0,01 KAS. Gunakan nominal aktual untuk rekonsiliasi. Tagihan 100,003 KAS dengan biaya 2 KAS menghasilkan kewajiban 98,003 KAS. Hanya biaya yang merupakan pendapatan bruto. Biaya jaringan pencairan merupakan beban perusahaan.
3. Setelah verifikasi 1.200 konfirmasi, buka Admin → Settlement KAS. Cocokkan TX masuk, nama toko dan referensi. Tinjau pembayaran terlambat, salah nominal atau ganda secara terpisah. Untuk tagihan yang dicabut, penerimaan harus disetujui sebelum masuk antrean. Pembekuan memblokir proses pencairan di sistem.
4. Pilih Mulai pencairan. Periksa riwayat wallet sebelum mengirim. Kirim tepat nilai bersih dalam satu transaksi dari alamat yang ditampilkan, dengan semua input dan kembalian dari dan ke alamat tersebut. Pastikan biaya jaringan terpisah. Sistem tidak menandatangani transaksi. Masukkan TX ID. Jika belum cukup konfirmasi, periksa lagi TX ID yang sama setelah 1.200 konfirmasi. Jangan mengirim ulang saat status masih diproses. Jika terjadi reorganisasi jaringan atau ketidaksesuaian, hentikan proses dan rekonsiliasi manual.
5. Merchant melihat rincian di Pengaturan → Pencairan KAS. Cocokkan kewajiban tertunda dengan saldo wallet, transfer keluar yang menunggu konfirmasi, pembayaran tak teridentifikasi dan biaya jaringan. Total dasbor menunjukkan transaksi tercatat, bukan bukti cadangan. Menonaktifkan penampungan hanya mengubah tagihan baru.

## Pengembangan lokal

Gateway Ethereum testnet, dasbor simulasi, dan landing page bilingual. Lihat bagian **Gateway USDT dan USDC untuk pengembangan** untuk menjalankan backend.

## Dasbor simulasi

Gunakan server Node di bawah untuk membuka /dashboard dan /demo. Keduanya memerlukan login. Jangan sajikan seluruh repositori melalui server statis. Hanya direktori `landing/` yang boleh disajikan sebagai situs publik. Untuk memperbarui demo.html setelah mengedit source.html, app.js, style.css atau assets, jalankan `npm run build`.

### Login merchant testnet

Login di /login dengan merchant key. Sesi acak berada di memori server, berlaku 12 jam dan dicabut saat logout atau server dimulai ulang. Cookie HttpOnly dan SameSite=Strict memakai Secure pada TLS. Lingkungan pengembangan HTTP hanya untuk loopback. Server membatasi login menjadi lima percobaan per menit per alamat. Permintaan perubahan dengan cookie memerlukan Origin yang sama. Integrasi mesin tetap menggunakan bearer key. Data simulasi /demo disimpan per browser, hindari perangkat bersama. Kode demo dan data contoh di repo publik dapat disalin dan dijalankan sendiri. Login melindungi rute server serta API merchant.

Desain Netral, Onest, logo dan ikon aset berasal dari kelvinc997z-tech/Drack-Wallet-Manager pada eed7eff595378c0869d0c39c8d26ebc16a4dc099. Lihat DESIGN.md dan assets/LICENSE untuk syarat izin PT. Drack Things Indonesia. Ikon kontrol Phosphor mengikuti assets/Phosphor-LICENSE.

Semua transaksi dan kurs adalah contoh buatan. Jangan masukkan data pelanggan asli. Data disimpan di localStorage per mata uang. Setiap pasar memiliki kumpulan contoh sendiri. Mengubah mata uang tidak mengonversi tagihan. Waktu mengikuti perangkat. Simulasi IDR hanya menyediakan QRIS. Tidak ada penerimaan dana, koneksi jaringan pembayaran atau sinkronisasi lintas perangkat. Pilihan global belum mengecek yurisdiksi merchant atau pembayar.

Sebelum produksi, tetapkan negara yang dilayani, validasi aturan dan izin setempat, pilih mitra pembayaran berizin, dan bangun backend dengan autentikasi, verifikasi merchant, pencatatan transaksi, verifikasi webhook, rekonsiliasi serta kontrol risiko. Status lunas dalam demo diubah manual dan tidak dapat digunakan sebagai bukti pembayaran.

## Dasbor merchant

/dashboard menampilkan data gateway yang sebenarnya, berbeda dari /demo yang memakai data contoh. Halamannya ada di dashboard.html, dashboard.css dan dashboard.js. Angkanya dihitung di report.js.
Pilih **Terima pembayaran**, isi kode pesanan opsional, aset dan nominal, lalu buat tautan pembayaran. Kode pesanan muncul di checkout, pencarian, dan CSV. Jangan gunakan data pribadi. Untuk KAS dengan checkout publik, tombol Bagikan tautan tersedia di browser yang mendukung berbagi. Konfirmasi penerimaan di tab Pembayaran sebelum memenuhi pesanan.

- **Ringkasan:** posisi per aset, penerimaan per hari (7, 30 atau 90 hari menurut zona waktu browser), pembayaran KAS yang kurang atau lebih, dan tagihan terbaru.
- **Tagihan:** saring menurut waktu, status atau aset, cari ID, transaksi atau alamat, lalu ekspor CSV.
- **Pembayaran** menampilkan setiap transfer terkonfirmasi per tagihan. Cari ID transaksi, ID tagihan atau alamat penerima, saring per aset dan periode, lalu unduh CSV. Satu transaksi KAS yang membayar dua tagihan muncul dalam dua baris sesuai nominal masing-masing.
- **Detail:** pembayaran yang masuk, jumlah konfirmasi, tautan checkout, dan pemeriksaan transaksi. Pembayaran uji hanya ada di Anvil, pendaftaran tagihan hanya di Sepolia.

Diterima berarti pembayaran yang sudah terkonfirmasi, termasuk pembayaran sebagian dan kelebihan. KAS asli dan token uji tidak pernah dijumlahkan, dan tidak ada konversi ke rupiah. Tagihan KAS pada alamat yang sudah dihapus dari KASPA_ADDRESSES tidak dihitung, tetapi jumlahnya ditampilkan. Halaman memuat ulang datanya tiap 30 detik. Ini tidak memperpanjang sesi login.

Semua rute laporan merchant hanya menerima permintaan baca dengan autentikasi.

| Rute | Isi |
|---|---|
| GET /api/report?days=30&zone=Asia/Jakarta | Posisi per aset, penerimaan per hari, daftar yang perlu ditinjau. days: 7, 30 atau 90 |
| GET /api/report/invoices?token=&status=&q=&days=&zone=&limit=&before= | Daftar tagihan. status: pending, underpaid, confirming, paid, overpaid atau revoked. before: nilai next dari halaman sebelumnya |
| GET /api/report/payments?token=&q=&days=&zone=&limit=&before= | Pembayaran terkonfirmasi berdasarkan waktu penerimaan. Gunakan nilai next sebagai before untuk halaman selanjutnya. |

## Gateway USDT dan USDC untuk pengembangan

Node.js 24 di Linux x64 atau Windows x64. Jalankan dari direktori drack-pay.

```sh
npm ci
npm test
npm run dev
```

Buka http://127.0.0.1:3000/ dan gunakan kunci merchant sementara yang dicetak terminal. Buat tagihan 25 USDC uji dan pilih Bayar via Anvil. Anvil berjalan di loopback port 18545. Saldo dan SQLite lokal hanya bertahan selama sesi. Jangan memakai akun bawaan Anvil di jaringan publik. Rute /demo memuat prototipe simulasi lama secara terpisah.

### Ethereum Sepolia

Belum ada deployment Sepolia. Untuk menguji sendiri, gunakan dua token ERC-20 uji berbeda dengan enam desimal dan dompet khusus testnet. Verifikasi asal kontrak token secara independen. Nama USDT dan USDC adalah label konfigurasi, bukan bukti penerbit. Deploy kontrak Stable dalam Stable.sol dengan parameter alamat merchant, token USDT uji, token USDC uji. MockStable bawaan hanya bisa dibuat di Anvil.

Set MERCHANT_KEY (acak minimal 32 karakter), RPC_URL (HTTPS Sepolia yang mendukung finalized), RECEIVER (alamat merchant), TEST_CONTRACT (alamat Stable), TEST_USDT dan TEST_USDC lalu jalankan npm start. Jangan masukkan kunci privat ke server. Registrasikan tagihan lewat dompet merchant sebelum membagikan checkout. Pembayar menyetujui jumlah persis lalu memanggil pay. ETH uji untuk gas diperlukan oleh kedua pihak. Jika pembayaran gagal setelah persetujuan, cek dan cabut sisa izin di dompet. Server hanya mendengarkan loopback. Tautan checkout hanya bisa dipakai di perangkat yang sama, kecuali checkout publik dinyalakan (lihat **Checkout publik**). SQLite menyimpan tagihan stablecoin secara terpisah dari data ETH versi sebelumnya.

### API
POST /api/invoices juga menerima `orderRef` opsional sepanjang 1–48 karakter. Mulai dengan huruf atau angka, lalu gunakan huruf ASCII, angka, titik, garis bawah atau tanda hubung. Kode ini dapat dilihat pelanggan. Idempotency-Key tetap diperlukan untuk mencegah duplikasi saat permintaan diulang.

- POST /api/invoices memakai Authorization Bearer, Idempotency-Key unik 8–80 karakter, Content-Type application/json dan body `{"token":"USDC","units":"25000000"}`. Token USDT atau USDC, nilai dalam unit terkecil berupa string 1–12 digit positif. Contoh setara 25 USDC. Satu merchant per proses.
- GET /api/invoices memakai Authorization Bearer untuk 100 tagihan terbaru.
- GET /api/invoices/{id} dan /checkout#{id} dapat diakses oleh pemilik tautan. Referensi terlihat di blockchain. Jangan sertakan data pribadi.
- POST /api/invoices/{id}/verify menerima `{"hash":"0x..."}`. Hash harus diajukan oleh checkout atau pemanggil API. Jika transaksi belum ditemukan RPC, ajukan ulang setelah terlihat. Server mengecek kembali kandidat yang cocok setiap 20 detik. Status confirming bersifat sementara. Baca kembali invoice sampai paid. Tidak ada pemindaian otomatis semua blok.
- POST /api/invoices/{id}/local-pay hanya untuk merchant pada Anvil lokal.
- POST /api/invoices/{id}/revoke (hanya di Cloudflare) mencabut tautan yang masih `pending` dan mengubah statusnya menjadi `revoked`. Host checkout lalu tidak lagi memberikan alamat, nominal, atau penanda. Tidak bisa dibatalkan. Transfer yang tetap masuk dicatat lewat verify pada tagihan itu, dan merchant memutuskan di dasbor: terima sebagai lunas atau ajukan pengembalian. Lihat revoke.js. Tagihan KAS dari sebelum dompet bersama (tabel `kas_invoices`) juga bisa dicabut, termasuk yang baru dibayar sebagian. Riwayat alamatnya dibaca lebih dulu; jika ternyata sudah lunas atau masih menunggu konfirmasi, pencabutan ditolak. Setelah dicabut tagihan itu pindah ke `kas_orders`, sehingga tidak lagi mengambil setiap transfer ke alamatnya dan alamat itu bisa dipakai tautan baru.

Kontrak meneruskan token dari pembayar ke merchant tanpa menahan dana. Server memeriksa calldata, event Paid dan Transfer, serta finalitas blok. Belum ada pemrosesan IDR, settlement, webhook, otorisasi multi-merchant, pembatasan wilayah atau proteksi beban produksi. Jangan mengekspos port dasbor ke internet. Hanya port checkout yang dirancang untuk diteruskan lewat proxy. Pengujian memakai Anvil dan respons tiruan Sepolia. Uji ulang dengan RPC dan dompet Sepolia sebelum integrasi lanjutan.

Rujukan agency-agents revisi 589a1bb mencakup Backend Architect untuk skema dan validasi, Solidity Smart Contract Engineer untuk batas kepercayaan EVM, dan API Tester untuk kasus negatif serta pengulangan transaksi. Landing page terpisah di `landing/` hanya menjalankan simulasi browser.

Lihat [rencana pilot testnet tanpa cadangan likuiditas](TESTNET.md).

## Kaspa mainnet · dana nyata

KAS native memakai 8 desimal. Jalankan Node 24.5+ dengan `npm run kaspa` untuk mode KAS lokal. File lokal `.env.kaspa` memuat MERCHANT_KEY acak minimal 32 karakter dan KASPA_ADDRESSES berupa daftar alamat publik kaspa: milik merchant, dipisahkan koma. Jangan menyimpan seed atau kunci privat. Jangan memakai ulang alamat antartagihan, aplikasi atau database. Cadangkan gateway.sqlite dan pertahankan alamat terdahulu di konfigurasi agar tagihan bisa dibuka. Alamat tidak terikat ke identitas pembayar. Gunakan alamat baru yang tidak menerima transfer lain untuk menghindari kecocokan yang salah.

Gunakan POST /api/invoices dengan `{"token":"KAS","units":"100000000"}` untuk 1 KAS. Pelanggan mengirim sendiri melalui dompet. Backend membaca riwayat alamat tagihan di api.kaspa.org dan mencatat setiap transfer native yang diterima setelah tagihan dibuat, berapa pun nominalnya. Pemeriksaan berjalan di server, jadi halaman boleh ditutup. Tagihan yang sedang dibuka atau menunggu konfirmasi dibaca sekitar tiap 20 detik. Tagihan lama dibaca makin jarang, paling lambat sekali sehari. POST /api/invoices/{id}/verify dengan ID transaksi 64 digit heksadesimal tanpa 0x meminta pemeriksaan saat itu juga dan menjelaskan alasan jika transaksi tidak dihitung.

| Status | Arti |
|---|---|
| `pending` | Belum ada dana masuk |
| `underpaid` | Dana masuk kurang dari tagihan. `missing` berisi kekurangannya. Sisanya bisa dikirim ke alamat yang sama |
| `confirming` | Dana cukup, menunggu konfirmasi |
| `paid` | Pembayaran terkonfirmasi menutup tagihan |

`received` menjumlahkan semua pembayaran, `payments` merinci tiap transaksi, dan `excess` berisi kelebihannya. Kelebihan atau pembayaran kedua bisa muncul setelah status `paid`. DRACK Pay tidak memegang dana, jadi pengembalian diselesaikan merchant langsung dengan pembayar. Kembalian yang masuk lagi ke alamat tagihan saat merchant memindahkan dananya tidak dihitung sebagai pembayaran.

Status lunas menunggu 1.200 blue score, sekitar dua menit pada 10 blok per detik. Waktu itu setara dengan yang dicantumkan [Kraken](https://support.kraken.com/articles/203325283-cryptocurrency-deposit-processing-times) untuk deposit KAS (dua menit), dan angkanya sama dengan [panduan integrasi bursa KasPXA](https://kaffinpx.gitbook.io/kaspxa/integrating/add-kaspa-to-your-exchange). Ini ambang risiko, bukan jaminan finalitas. Transaksi yang dibatalkan reorganisasi sebelum ambang itu tidak lagi dihitung. Reorganisasi setelah status paid belum terdeteksi.

api.kaspa.org membatasi pemakaian per alamat IP. Satu pemeriksaan biasa memakai sekitar 21 dari 1.500 unit per jendela waktu, dan server berhenti sementara saat diminta. Server memeriksa paling banyak lima alamat tiap 20 detik, jadi pada puluhan tagihan aktif sekaligus pembayaran muncul lebih lambat. Untuk volume lebih besar gunakan node atau pengindeks sendiri. Implementasi bergantung pada satu pengindeks eksternal. Verifikasi independen diperlukan sebelum menyerahkan barang bernilai tinggi. Kode ini belum diaudit. Landing page hanya simulasi. USDT dan USDC tetap di jaringan uji EVM.

## Registrasi merchant KAS lokal

Jalankan satu proses Node 24 dengan volume persisten untuk gateway.sqlite. Buat MERCHANT_KEY acak berentropi tinggi khusus operator. Merchant baru memperoleh kunci masing-masing. KASPA_ADDRESSES hanya untuk operator dan boleh kosong saat registrasi aktif.

Contoh pengaturan untuk dua host HTTPS terpisah di belakang proxy TLS yang mempertahankan Host dan Origin. Nama host ini contoh konfigurasi.

```dotenv
MERCHANT_REGISTRATION=1
MERCHANT_URL=https://merchant.drackpay.online
PUBLIC_URL=https://pay.drackpay.online
```

Muat variabel dan MERCHANT_KEY dari penyimpanan rahasia, lalu jalankan `npm start`. Tanpa MERCHANT_URL, login dan registrasi hanya tersedia secara lokal. Nonaktifkan pendaftaran baru dengan MERCHANT_REGISTRATION=0. Biarkan MERCHANT_URL dan PUBLIC_URL terpasang untuk akun yang sudah ada.

1. Di /login pilih Daftar sebagai merchant. Isi nama toko dan alamat Kaspa Mainnet baru. Nama toko diisi sendiri dan belum diverifikasi sebagai identitas bisnis.
2. Salin pesan persis seperti ditampilkan. Tanda tangani di wallet yang mendukung Kaspa signMessage. Pesan berlaku 10 menit atau sampai server dimulai ulang. Masukkan public key hex 64 atau 66 karakter dan tanda tangan Schnorr hex 128 karakter. Jangan kirim seed atau private key.
3. Simpan merchant key sekali tampil di pengelola kata sandi. Server menyimpan hash kunci. Belum ada pemulihan mandiri. Login, cek alamat tujuan di Ringkasan, lalu pilih Terima pembayaran.
4. Bagikan tautan checkout kepada pelanggan. Setiap alamat dipakai satu kali. Tambahkan alamat baru dengan bukti kepemilikan lewat Ringkasan. KAS dikirim langsung ke alamat tersebut. USDT dan USDC uji tetap khusus konfigurasi lama.

Proxy merchant meneruskan hanya host MERCHANT_URL ke 127.0.0.1:3000. Proxy checkout memakai port 3001. Jangan buka port Node langsung atau cache respons API. Terapkan pembatasan permintaan per klien di proxy karena batas login server dibagi oleh klien di balik proxy yang sama.

## Checkout publik

Mati secara bawaan. Tanpa PUBLIC_URL, semua rute hanya terbuka di komputer yang menjalankan server.

Set `PUBLIC_URL=https://pay.contoh.com` di file env untuk menyalakan server kedua di 127.0.0.1:3001 (ganti dengan CHECKOUT_PORT). Server kedua hanya melayani /checkout, asetnya, GET /api/invoices/{id}, dan /verify, hanya untuk nama host di PUBLIC_URL. Login, dasbor, dan API merchant tidak ada di sana, juga dengan merchant key. Tombol salin tautan di dasbor otomatis memakai PUBLIC_URL. Verifikasi dibatasi enam kali per menit per tagihan dan 30 kali per menit secara keseluruhan.

Kedua port tetap di loopback. Proxy TLS di mesin yang sama meneruskan PUBLIC_URL ke port checkout. Contoh Caddyfile, dengan sertifikat yang diurus Caddy:

```
pay.contoh.com {
  reverse_proxy 127.0.0.1:3001
}
```

Tanpa MERCHANT_URL jangan meneruskan port 3000 ke internet. Buka port 80, 443, dan SSH saja di firewall. Akses dasbor dari komputer lain lewat `ssh -L 3000:127.0.0.1:3000 user@server`, lalu buka http://127.0.0.1:3000. Cadangkan gateway.sqlite secara berkala.

Sebelum menerima pembayaran pelanggan sungguhan, selesaikan tinjauan regulasi di [TESTNET.md](TESTNET.md). Untuk pembayaran domestik Indonesia, dokumen itu mempertahankan jalur rupiah dengan mitra berizin.

## Cloudflare Workers

Worker `drackpay` memisahkan landing page di domain utama, portal di `merchant.drackpay.online` dan checkout di `pay.drackpay.online`. Akun email menerima KAS di Kaspa Mainnet dan USDT (Binance-Peg BSC-USD) di BNB Smart Chain. Data disimpan dalam SQLite Durable Object GATEWAY. Database ini terpisah dari gateway.sqlite lokal. Tidak ada kunci operator bawaan. Merchant baru memverifikasi email lewat OTP, lalu mengisi nama bisnis dan alamat dompet toko. Alamat diperiksa formatnya, kepemilikan dinyatakan oleh merchant. Akun lama tetap memakai kunci merchant. Alarm mencari pembayaran KAS dan USDT, lalu melanjutkan pemeriksaan sampai lunas dengan semua halaman tertutup (lihat **Deteksi otomatis**). Jangan menghapus binding atau namespace saat memperbarui Worker.

Di Workers & Pages, buka Worker `drackpay`, lalu Settings > Build. Hubungkan GitHub `kelvinc997z-tech/DPG` dan batasi izinnya ke repo ini. Isi pengaturannya:

- Production branch: `main`
- Build command: kosong
- Deploy command: `npx wrangler deploy`
- Root directory: root repo
- Build variable `SKIP_DEPENDENCY_INSTALL`: `1`, opsional karena edge/build.js menjalankan npm ci bila dependensi belum terpasang

Setiap perubahan di `main` lalu terbit otomatis. Setelah deployment pertama berhasil, periksa alamat workers.dev yang diberikan Cloudflare. Bandingkan konten dengan landing/index.html dan uji kedua bahasa. Domain drackpay.online dipasang lewat `routes` di `wrangler.jsonc`. Zona domainnya harus aktif di akun Cloudflare yang sama, tanpa record CNAME lain di nama itu. Subdomain www belum dipasang.

### OTP merchant di Cloudflare

Verifikasi domain drackpay.online di Resend dan simpan RESEND_API_KEY sebagai secret runtime Worker drackpay dengan akses kirim email. Pengirim memakai noreply@drackpay.online. Jangan menyimpan kunci di repo atau build log. Periksa GET /api/registration untuk melihat apakah binding tersedia. Status enabled tidak menjamin pengiriman ke kotak masuk.

Kode berlaku lima menit untuk maksimal lima percobaan. Pendaftaran harus selesai dalam sepuluh menit setelah email diverifikasi. Untuk masuk lagi gunakan email yang sama. Penambahan alamat memerlukan OTP terpisah yang terikat ke alamat tujuan. Data merchant lama tidak ditautkan otomatis melalui alamat dompet. Server Node lokal tetap memakai formulir tanda tangan untuk pengembangan.


### Tagihan merchant email

Sesi berlaku 12 jam sejak login. Gunakan nomor pesanan unik per merchant. Setiap metode memakai alamat toko yang terakhir didaftarkan untuk jaringan tersebut. Alamat sebelumnya tetap berlaku pada tautan yang sudah dibuat. Tagihan lama yang masih terbuka pada alamat Kaspa harus diselesaikan sebelum alamat dipakai ulang.

Kirim satu transfer langsung dengan nominal persis di checkout. Pembayaran tercatat otomatis. TX ID hanya cadangan melalui tautan tagihan. Nomor pesanan berasal dari aplikasi dan tidak tersimpan dalam transfer biasa di blockchain. Verifikasi memerlukan kecocokan nomor pesanan dengan tagihan, jaringan, penerima, aset, nominal, waktu, dan TX ID yang belum digunakan. Tagihan dengan harga yang sama boleh terbuka bersamaan, karena setiap tagihan punya nominal sendiri. Ambang KAS adalah 1.200 blue score. USDT menggunakan 18 desimal dan kontrak 0x55d398326f99059fF775485246999027B3197955 pada chain ID 56. Biaya jaringan dibayar dalam BNB.

SQLite menyimpan tagihan KAS lama dalam kas_invoices, pesanan KAS baru dalam kas_orders, pembayaran KAS dalam kas_payments, serta tagihan dan pembayaran USDT dalam bsc_invoices. Riwayat ini hanya mencakup pembayaran yang dikaitkan ke tagihan. Transfer lain di dompet tidak diimpor.

### Tombol Bayar di DRACK Wallet

Di Android, checkout KAS dan USDT yang belum dibayar menampilkan **Bayar di DRACK Wallet**. Tautannya `drackwallet://pay/<ID tagihan>` dengan nama paket APK unduhan, tanpa nominal atau alamat. Aplikasi membaca ulang tagihan dari `GET /api/invoices/{id}` sebelum menandatangani. Bila aplikasi tidak ada atau versinya belum mengenal tautan ini, browser kembali ke checkout dan menampilkan arahan unduh. Ubah `walletPackage` di gateway.js bila ID aplikasi berganti.

### Nominal unik

`match.js` memberi setiap tagihan akun email nominal sendiri: harga ditambah 0,0001 sampai 0,0099 (digitnya bertambah jika habis), dan nominal itu tidak dipakai ulang di alamat yang sama. `price` adalah harga dari merchant, `units` nominal yang harus dibayar. Karena itu satu alamat bisa melayani banyak tagihan berharga sama tanpa TX ID dan tanpa penanda di dompet.

Transfer yang selisihnya kurang dari 0,01 dari tagihan terbuka tidak pernah dikreditkan otomatis. Transfer itu masuk ke **Transfer yang perlu dicocokkan** di Ringkasan. Hanya sesi dasbor toko, bukan kunci API atau pelanggan, yang bisa mencatatnya sebagai pembayaran sebuah pesanan. Pemeriksaan jaringannya sama: dua node dan 15 konfirmasi untuk USDT, 1.200 untuk KAS. Setelah dicocokkan, `units` tagihan menjadi nominal yang benar-benar diterima.

Tagihan dari sebelum fitur ini tetap memakai nominal dan penanda lamanya. Jika ada tagihan baru berharga sama di alamatnya, tagihan lama tanpa penanda hanya lunas lewat TX ID, supaya pembayaran yang dibulatkan tidak masuk ke pesanan yang salah.

### Deteksi otomatis

`edge/monitor.js` memantau setiap tagihan akun email: payment link, produk, tagihan berulang, dan API. Tagihan lama ikut dipantau begitu dibuka. Jeda pemeriksaan mulai dari 20 detik dan melebar sampai satu jam untuk KAS atau 30 menit untuk USDT. Pemantauan berhenti tiga hari setelah checkout terakhir dibuka dan mulai lagi saat dibuka.

- **KAS:** satu pembacaan riwayat api.kaspa.org per alamat toko, paling banyak dua alamat per putaran. Transfer dengan nominal persis, sesudah tagihan dibuat, yang diklaim. Jika pelanggan membayar dua kali, transfer pertama yang dipakai.
- **USDT:** satu `eth_getLogs` di PublicNode untuk semua tagihan yang jatuh tempo. Hasilnya hanya petunjuk. Status lunas tetap memerlukan bukti yang sama dari dua node dan 15 konfirmasi. PublicNode hanya melayani sekitar 75 menit terakhir (menurut pengukuran pihak ketiga, Oktober 2026), jadi transfer yang masuk saat pemantauan berhenti lebih lama dari itu perlu TX ID.
- PublicNode kadang menolak dengan 429 karena alamat IP Worker dipakai bersama. Permintaan dicoba sekali lagi, lalu jaringan itu dijeda satu sampai lima menit tanpa melewati tagihan. Untuk volume lebih besar gunakan node dengan kunci sendiri.
- Kurang atau lebih bayar 0,01 atau lebih tidak dikreditkan ke pesanan dan tidak muncul di dasbor.

### Tindak lanjut merchant

Di Ringkasan, **Perlu ditindaklanjuti** menghitung pesanan lunas yang menunggu kode, tagihan manual yang sudah jatuh tempo, tagihan otomatis tertunda, pengembalian dana yang masih terbuka, transfer jatuh tempo atau belum diverifikasi, serta pengajuan yang perlu diperbaiki. Angka ini berlaku untuk seluruh toko yang sedang dibuka, terlepas dari periode grafik. Pilih kartu untuk melihat daftar tersaring. **Tampilkan semua** kembali ke menu lengkap.

Hanya sesi merchant email aktif yang dapat membuka `GET /api/business/attention`. Respons berisi jumlah per kategori tanpa informasi pelanggan atau isi produk. Membuka ringkasan tidak mengirim pembayaran, menandai tagihan lunas, atau mengirim email.

Di Langganan, **Riwayat** menampilkan tagihan otomatis per jadwal, 20 periode per halaman, termasuk status pembayaran dan waktu pengiriman email terakhir. Pilih **Buka tagihan** untuk melihat rincian. Riwayat tetap tersedia saat jadwal diubah ke manual. Menghapus jadwal menghapus riwayat periode terkait.

### Tagihan berulang otomatis

Di menu Langganan, jadwal dengan pengiriman otomatis menerbitkan tagihannya sendiri tiap periode (7, 30, 90, atau 365 hari) lalu mengirim tautan checkout ke email pelanggan. Pelanggan tetap menyetujui setiap transfer dari dompetnya. Jadwal lama tetap manual sampai merchant menekan **Jadikan otomatis**. Kodenya ada di edge/recurring.js.

- Periode dimulai pukul 00.00 UTC (07.00 WIB). Alarm Durable Object hanya berbunyi saat ada jadwal yang jatuh tempo.
- Satu tagihan terbuka per jadwal. Periode berikutnya menunggu tagihan sebelumnya lunas, dan dicek sekali sehari. Setelah tunggakan dibayar, hanya periode yang sedang berjalan yang ditagih.
- Email tagihan paling banyak 30 per hari UTC untuk semua toko, 10 per toko, supaya kuota Resend tetap cukup untuk kode masuk. Sisanya dikirim hari berikutnya. Setelah paket Resend dinaikkan, atur variabel `BILL_MAILS_PER_DAY` di Worker.
- Pelanggan bisa menghentikan tagihan otomatis lewat tautan di email (`https://pay.drackpay.online/langganan#<id>.<tanda tangan>`). Merchant tidak bisa menyalakannya lagi untuk pelanggan itu, hanya pelanggannya sendiri.
- Isi email tetap. Dari merchant hanya nama toko yang ikut terkirim.

### Produk digital

Di menu Produk, merchant memilih apa yang diterima pembeli: kode sekali pakai dari daftar, atau tautan/teks yang sama untuk semua pembeli. Kodenya ada di edge/goods.js dan goods-ui.js.

- Isi muncul di halaman checkout hanya setelah status tagihan `paid`. Setiap kode dikirim ke satu tagihan.
- Tautan produk hanya bisa dibuat kalau stoknya cukup. Tagihan yang belum dibayar menahan satu kode selama 24 jam. Pembayar yang terlambat saat stok kosong menerima kode berikutnya yang ditambahkan merchant.
- Siapa pun yang memegang tautan checkout yang sudah lunas dapat melihat isinya, seperti kartu hadiah lewat email.
- Buat tautan checkout produk digital dari dasbor. Pembeli membayar dengan DRACK Wallet yang mendukung QR pesanan. Penanda dalam transfer mengikat pembayaran ke tagihan sebelum isi dibuka. Respons tagihan dan webhook tidak membawa isi produk.
- Batas: 2.000 kode belum terjual per produk dan 60 kali penambahan (maksimal 100 kode) per toko per hari.

### Panel admin Cloudflare

Buka `https://merchant.drackpay.online/admin` dan masuk dengan OTP admin. Sesi admin berdurasi 12 jam, terpisah dari sesi merchant. Pemilik mengelola akun melalui Pengaturan. Bagikan URL panel secara terpisah. Penambahan akun tidak mengirim email otomatis. Tim admin mempunyai akses baca lintas merchant, staf toko hanya ke satu merchant. Pencabutan mengakhiri semua sesi admin dan membatalkan OTP admin akun tersebut. Perubahan disimpan di admin_events.

Deployment DRACK Pay menetapkan satu pemilik melalui `ADMIN_OWNER_SHA256` di wrangler.jsonc. Untuk mengganti pemilik, ganti sidik SHA-256 email yang sudah dipangkas dan diubah ke huruf kecil atau hapus konfigurasi itu dan atur `ADMIN_OWNER_EMAIL` sebagai secret di Worker. Nilai ini menggantikan sidik email pemilik bawaan di edge/admin.js. Pada deployment independen, tetapkan pemilik sendiri sebelum membuka akses. OTP selalu diperlukan. Riwayat menampilkan pembayaran KAS yang terdeteksi serta USDT yang sudah terkonfirmasi, dalam satuan aset masing-masing.

### Checkout produk bersamaan

Jika semua alamat toko untuk harga dan aset yang sama sedang dipakai, QR memakai `/checkout/v2#<invoice>`. DRACK Wallet menyertakan penanda publik 20 byte (awalan `44504701` dan 16 byte acak) dalam payload KAS atau setelah argumen transfer USDT BEP-20. Nominal tetap. Verifikasi mencocokkan transaksi dengan penanda, alamat, aset, nominal, dan batas awal tagihan. TX ID saja tidak membuktikan kepemilikan. Jangan memindahkan pembayaran bertanda ke dompet yang hanya mendukung alamat.

### Pengujian API QRIS untuk pengembang

[Jalankan uji Bank INA dan Nobu melalui Duitku](tools/qris-uat/README.md) dengan Node.js 24 atau lebih baru. Perintah `npm run test:ina` dan `npm run test:nobu` bekerja tanpa akses bank. Hasilnya tidak mengubah status pembayaran DrackPay.

### Uji QRIS di DRACK Pay

Masuk ke [Uji QRIS](https://merchant.drackpay.online/qris/test) dari dasbor merchant. Buat tagihan, buka tautannya di tab lain, lalu pilih hasil di tab merchant. QR hanya memuat URL halaman uji. Pindai dengan kamera biasa. Halaman pembeli hanya membaca status dan memeriksanya setiap 10 detik selama masih menunggu. Ini simulasi internal tanpa jaringan perbankan, saldo, webhook pembayaran, pengiriman barang atau pengiriman KAS.

Untuk menguji integrasi server, buat kunci uji di menu Pengembang. Gunakan kunci `dp_test_` di server penguji saja. Contoh dengan variabel lingkungan `DRACK_TEST_KEY` dan referensi unik per percobaan.

```sh
base=https://merchant.drackpay.online/api/qris/test
curl -fsS "$base" -H "Authorization: Bearer $DRACK_TEST_KEY" -H 'Content-Type: application/json' -H 'Idempotency-Key: percobaan-0001' -d '{"amount":27500,"orderRef":"INV-001"}'
# Gunakan id dari respons, termasuk awalan qt_
curl -fsS "$base/$id" -H "Authorization: Bearer $DRACK_TEST_KEY" -H 'Content-Type: application/json' -d '{"outcome":"success"}'
curl -fsS "$base/$id" -H "Authorization: Bearer $DRACK_TEST_KEY"
```

Nominal Rp1.500 sampai Rp10.000.000 dalam rupiah bulat. Gunakan kembali kunci permintaan yang sama jika respons pembuatan terputus. Satu hasil akhir per tagihan. Nilai `outcome` yang tersedia adalah `success`, `failed`, `cancelled` dan `expired`. Respons selalu bertanda `sandbox: true`, `mode: internal` dan status berawalan `test_`. Jangan gunakan hasil uji sebagai bukti pembayaran. Masa berlaku 15 menit. Riwayat API menampilkan 50 uji terbaru secara bawaan. Gunakan `GET /api/qris/test?limit=100` untuk membaca hingga 100 uji per toko dalam 24 jam. Baris lebih lama dibersihkan saat ada pembuatan berikutnya.

Merchant dapat mengisi `orderRef` opsional sepanjang 1–48 karakter. Awali dengan huruf atau angka, lalu gunakan huruf ASCII, angka, titik, garis bawah atau tanda hubung. Nomor ini peka huruf besar dan kecil, unik per toko selama 24 jam dan hanya dikirim ke merchant. Pengulangan dengan kunci yang sama memerlukan nominal dan nomor yang sama. Konflik menghasilkan HTTP 409. Gunakan nomor contoh tanpa data pribadi.

Di **Riwayat uji**, cari nomor pesanan atau ID, pilih status lalu pilih **Unduh CSV**. Total nominal dan CSV mengikuti filter yang aktif. CSV memuat ID uji, nomor pesanan, nominal rupiah, status uji serta waktu pembuatan, pembaruan dan kedaluwarsa dalam UTC. CSV ini hanya untuk mencocokkan hasil simulasi.

Jalankan `npm test` untuk memeriksa Worker lokal beserta halaman uji. Setelah deploy, jalankan `node tools/qris-check.js` dari jaringan yang dapat mengakses DrackPay. Perintah ini hanya membaca halaman publik, mencocokkan lima berkas JS dan CSS, lalu memeriksa pembatasan sesi. Respons 403 atau tantangan Cloudflare menggagalkan pemeriksaan.

### QRIS Sandbox Midtrans

Pilot Android **DeFi → Beli → Kaspa → QRIS uji** memerlukan kurs uji yang disimpan pemilik di panel **Beli KAS · Uji**. Pemilik juga membuat kode akses di panel itu dan membagikannya kepada penguji terpilih. Kode berdurasi tujuh hari dan pembuatan kode baru mengganti kode sebelumnya. Aplikasi tidak menyimpan kode di APK. Rute publik `GET /api/qris/kas` melaporkan status sandbox dan kurs uji. `POST /api/qris/kas` memerlukan kode sebagai bearer dan menghitung KAS dari kurs server. Panel pemilik menampilkan kesiapan tiap binding, kurs, dan kode akses tanpa menampilkan nilai secret. Pengaturan Midtrans Sandbox di bawah tetap diperlukan.

Pesanan Wallet baru muncul di **Beli KAS · Uji** beserta kurs saat konfirmasi. Worker memeriksa status meski pembeli menutup aplikasi. Pemeriksaan otomatis berjalan setiap 30 detik selama 10 menit, lalu semakin jarang sampai 24 jam. Pemeriksaan manual tetap tersedia. Setelah konfirmasi Midtrans, server mencatat satu simulasi untuk jumlah KAS dan alamat pesanan tersebut. Refund mengubah status yang ditampilkan. Tidak ada kredit ke saldo asli. Demo lokal Wallet memakai kurs contoh dan QR teks tanpa membuat pesanan di server.

Pemilik admin dapat membuat tautan pembelian KAS uji di **Beli KAS · Uji**. Isi harga dalam rupiah, KAS bersih dan alamat publik uji pembeli. Periksa pembayaran melalui Midtrans sebelum menyimulasikan pengiriman. Server memeriksa ulang status saat verifikasi dan simulasi. Alur ini tidak mengirim KAS atau menampung rupiah sungguhan. Gunakan data uji saja.


Uji QRIS pada Cloudflare Worker memakai akun Midtrans Sandbox dengan Core API QRIS aktif. Pasang `MIDTRANS_SANDBOX_SERVER_KEY` dan `QRIS_SANDBOX_MERCHANT_EMAIL` sebagai secrets Worker. Email harus sama dengan merchant DrackPay yang diizinkan menguji. Tanpa kedua binding, pembuatan tagihan dan API checkout uji tidak tersedia.

Untuk menerima notifikasi opsional, ambil **Signature Secret Key** dari [Access Keys Midtrans Sandbox](https://docs.midtrans.com/docs/access-keys) dan simpan sebagai secret Worker `MIDTRANS_SANDBOX_SIGNATURE_KEY`. Isi **Payment Notification URL** akun sandbox khusus pengujian dengan `https://pay.drackpay.online/api/qris/midtrans/notify`. Jika akun dipakai bersama aplikasi lain, koordinasikan pengaturan URL agar notifikasi aplikasi tersebut tetap sampai. Panel **Beli KAS · Uji** menampilkan kesiapan kunci dan waktu perubahan terakhir yang terverifikasi.

Worker memverifikasi [tanda tangan notifikasi](https://docs.midtrans.com/reference/handle-notifications) dan mencocokkan pesanan, transaksi, metode, mata uang serta nominal. Status hanya diambil dari GET Status resmi di sandbox. Notifikasi ganda tidak menggandakan bukti uji. Worker menyimpan satu status dan waktu verifikasi per pesanan tanpa menyimpan isi notifikasi. Jika kunci notifikasi belum tersedia, pemeriksaan berkala tetap dapat berjalan dengan dua binding utama.

Masuk ke dasbor merchant yang diizinkan dan buka **Midtrans Sandbox**. Masukkan nominal rupiah, buka tautan uji, salin URL gambar QR dari riwayat, tempel di [simulator Midtrans](https://simulator.sandbox.midtrans.com/v2/qris/index), lalu periksa status checkout. Hanya merchant pilot yang masuk dapat mengambil URL gambar penyedia saat tagihan menunggu. Jalur ini tetap memerlukan akses Midtrans Sandbox dan tidak pernah beralih ke simulasi internal secara otomatis. Riwayat menampilkan hingga 50 tagihan merchant melalui `GET /api/qris`. Riwayat ini tidak memuat pesanan Wallet. API merchant `POST /api/qris` memerlukan autentikasi dan header `Idempotency-Key` berisi UUID. Body `{"amount":27500}` menggunakan rupiah bulat. Gunakan kunci yang sama saat mencoba ulang permintaan yang sama.

Checkout `https://pay.drackpay.online/qris#<id>` menampilkan QR dan membaca status melalui server. Server membaca status dari Midtrans melalui Core API Sandbox dan mencocokkan nomor pesanan, nominal, mata uang, metode serta ID transaksi. Tagihan uji terpisah dari laporan pembayaran KAS dan USDT. Endpoint penyedia dikunci ke sandbox dan tidak menerima dana nyata. Akun produksi, persetujuan merchant, dan alur rekonsiliasi produksi diperlukan sebelum menyediakan pembayaran QRIS sungguhan.

- [Core API QRIS Midtrans](https://docs.midtrans.com/reference/qris)
- [Get Transaction Status Midtrans](https://docs.midtrans.com/reference/get-transaction-status)

## Estimasi publik dan pilot swap USDT → KAS

Merchant yang sudah masuk dapat membuka Dasbor → Swap tanpa kode pilot. Sesi aktif dan wilayah dalam `DRACKPAY_SWAP_COUNTRIES` diperlukan untuk membuat pesanan USDT BEP-20 → KAS melalui StealthEX. Riwayat dipisahkan per merchant.

Untuk penguji Android, pemilik masuk ke /admin → Pengaturan → Pilot swap, verifikasi kelayakan pengguna dan wilayah dengan penyedia, lalu terbitkan kode khusus untuk satu negara (ISO 3166-1 alpha-2). Kode berlaku tujuh hari dan hanya ditampilkan sekali. Pembatasan DRACKPAY_SWAP_COUNTRIES jika terpasang tetap berlaku. Negara dibaca dari Cloudflare. Kode hanya memberi akses ke order kode tersebut. Pencabutan kode menghentikan akses, termasuk status, tanpa membatalkan transaksi. Simpan ID sebelum mencabut akses.

Di DeFi, aktifkan dan verifikasi alamat Kaspa, buka Swap USDT → KAS, masukkan jumlah dan kode pilot. Periksa alamat pengembalian dan penerima, setujui ketentuan dan buat order. Pengiriman BEP-20 perlu BNB untuk gas dan persetujuan perangkat terpisah. Jika TX ID lokal sudah ada, periksa BscScan dan status penyedia sebelum tindakan lanjutan. Jangan bayar order yang sama dari perangkat lain. Tidak ada pembelian fiat.

Website dan DeFi Drack Wallet Android memakai `POST https://pay.drackpay.online/api/swap/estimate` dengan JSON `{"amount":"100"}`. Rute publik hanya untuk USDT BEP-20 ke KAS mainnet via StealthEX. Respons memuat amount, receive, network, from, to, destination, dan expiresAt (milidetik Unix). Tidak ada alamat, ID kuotasi, atau akses order. Batas per menit 10 permintaan per IP dan 120 total.

Checkout terpisah di `https://pay.drackpay.online/swap`. Halaman publik drackpay.online tidak menautkannya. StealthEX dan SwapSpace diakses dari Worker lewat API partner masing-masing. Checkout membandingkan kuotasi tetap yang tersedia, menerima pilihan pengguna, membuat order, dan membaca status serta TX ID pengiriman KAS. Untuk SwapSpace, hanya penawaran dari partner yang sudah disetujui yang ditampilkan. Jika respons pembuatan order hilang, tautan order tetap tersimpan di browser dan order ditandai untuk ditinjau. Selidiki melalui dasbor partner sebelum mengizinkan percobaan baru.

### Konfigurasi Worker

- Hanya untuk pilot web lama dengan akses bersama, pasang secret `DRACKPAY_SWAP_PILOT_TOKEN` berisi kode akses acak minimal 32 karakter. Bagikan hanya kepada penguji. Kode tidak ditanam di APK dan tidak dikirim ke penyedia.
- Pasang `STEALTHEX_API_KEY` dan, jika akun dan izin pembuatan order sudah aktif dari tim SwapSpace, `SWAPSPACE_API_KEY` sebagai secrets. Satu penyedia dapat diaktifkan sendiri.
- Set `DRACKPAY_SWAP_COUNTRIES` ke kode negara ISO dua huruf yang disetujui semua penyedia yang diaktifkan, dipisahkan koma. Pembuatan kuotasi dan order dibatasi ke wilayah ini. Riwayat order pilot tetap dapat dibuka dengan kode akses dan ID order.
- Set `DRACKPAY_SWAP_ROUTES` sebagai JSON. Kunci DrackPay yang didukung adalah `tron`, `ethereum`, `bsc`, dan `arbitrum`. Setiap objek memuat kode jaringan USDT dari katalog penyedia di `stealthex` dan/atau `swapspace`. Untuk SwapSpace, sertakan juga kode jaringan KAS di `swapspaceKas`. Verifikasi pasangan dan kode jaringan pada akun partner sebelum mengaktifkan rute. StealthEX memakai simbol `kas` dan jaringan `mainnet` untuk penerima KAS.
- Untuk SwapSpace, set `SWAPSPACE_ALLOWED_PARTNERS` ke daftar kode penyedia rute yang sudah diperiksa, dipisahkan koma. Daftar kosong membuat adapter SwapSpace tetap nonaktif.

Setelah konfigurasi dipasang, buka checkout pilot dan ambil kuotasi asli pada nominal kecil. Cocokkan nominal, alamat tujuan Kaspa, detail refund, kurs, dan masa berlaku dengan dasbor penyedia. Jangan kirim dana sampai izin wilayah, persyaratan akun, dan operator pengembalian dana sudah diverifikasi. Status selesai berasal dari penyedia dan ditampilkan dengan TX ID jika tersedia.

### Urutan produk DrackPay

| Alur | Kondisi |
| --- | --- |
| Swap kripto, kuotasi, checkout dan status | Pilot USDT → KAS tersedia setelah binding provider dipasang |
| Tombol swap dari Wallet serta pengiriman dari dompet untuk order | Pilot Android StealthEX BEP-20 dengan persetujuan terpisah |
| Beli kripto via fiat dan jual kembali ke bank | Memerlukan mitra on-ramp/off-ramp, wilayah, serta persetujuan kanal pembayaran dan identitas |
| Gateway fiat langsung ke aset tujuan dan widget mitra | Memerlukan alur fiat yang aktif, pengendalian sesi untuk aplikasi mitra, dan konfigurasi rute |
| Metode kartu, transfer bank, Apple Pay dan Google Pay | Tergantung dukungan mitra dan negara. Pembayaran kartu perlu alur autentikasi dan penanganan transaksi berisiko dari mitra |
| Akun pelanggan, pengembalian dana, rekonsiliasi, notifikasi dan audit | Sesuaikan aturan dan akses data dengan setiap penyedia sebelum penggunaan umum |

- [StealthEX API](https://api.stealthex.io/docs/)
- [SwapSpace API v2](https://api.swapspace.co/api/doc/api-v2#description/introduction)
- [Referensi alur MoonPay](https://dev.moonpay.com/widget/overview)

### Pembekuan merchant

Di **Admin → Merchant**, pemilik dapat memilih **Bekukan** atau **Aktifkan kembali** dan memasukkan alasan internal. Riwayat pembekuan menampilkan 100 perubahan terakhir. Pembekuan mengakhiri sesi merchant dan staf toko. Login, penggunaan kunci API, pembuatan tagihan, dan penerimaan pembayaran baru melalui DRACK Pay dihentikan. Setelah aktivasi kembali, login ulang diperlukan dan kunci API yang belum dicabut dapat dipakai lagi.

Checkout yang sudah dibuka menyembunyikan QR saat menerima pembaruan status. Verifikasi TX ID, pemantauan blockchain, bukti transaksi lunas, dan riwayat admin tetap tersedia. DRACK Pay tidak memegang kunci dompet merchant. Pembekuan tidak memblokir transfer langsung di blockchain atau membatalkan transaksi.

## Pemeriksaan Cloudflare untuk drackpay.online

Jalankan `node tools/cloudflare.js --public-only` untuk memeriksa respons enam URL tanpa login, OTP, atau transaksi. API admin harus mengembalikan 401. Pemeriksaan ini tidak menguji pembayaran atau efektivitas mitigasi serangan.

Untuk laporan zona, sediakan `CLOUDFLARE_API_TOKEN` melalui pengelola rahasia dengan izin baca Zone, Zone WAF dan HTTP DDoS Managed Ruleset khusus drackpay.online. Jalankan `node tools/cloudflare.js`. Semua permintaan hanya membaca data. Token hanya dikirim ke api.cloudflare.com.

- `null` berarti pemeriksaan gagal. HTTP 404 berarti endpoint tidak ditemukan. Keduanya belum membuktikan status proteksi.
- Di fase managed, periksa aturan execute dengan enabled aktif. Akhiran ID 376e9aee dan dfb893ba masing-masing menandai Cloudflare Managed Ruleset dan Free Managed Ruleset. Periksa cakupan, pengecualian dan aturan skip di dasbor sebelum mengubah konfigurasi.
- Proteksi HTTP DDoS berlaku otomatis. Fase ddos_l7 menunjukkan penyesuaian di zona. Laporan tidak mencakup pengaturan tingkat akun.
- Kode keluar nol menunjukkan pembacaan berhasil. Evaluasi isi aturan secara terpisah.

Rujukan [WAF](https://developers.cloudflare.com/waf/managed-rules/) dan [HTTP DDoS](https://developers.cloudflare.com/ddos-protection/managed-rulesets/http/http-overrides/configure-api/).

### KYC individu dan KYB badan usaha

Di `/dashboard#verification`, merchant memilih KYC atau KYB. Merchant mengisi profil, meninjau isian dan mengonfirmasi pernyataan serta persetujuan. Satu pengajuan aktif per jenis per toko. Pengajuan KYB dari formulir lama perlu dilengkapi dan dikonfirmasi ulang. Menu Ringkasan menampilkan permintaan perbaikan dan perubahan status terbaru yang belum dibaca. Merchant dapat menandai pembaruan status sebagai sudah dibaca. Permintaan perbaikan tetap tampil sampai pengajuan dikirim ulang atau dibatalkan. Pembeli tetap bisa langsung checkout tanpa pengajuan.

Hanya pemilik platform dapat membuka `/admin#verification`. Antrean menampilkan toko dan status. Saat rincian dibuka, sistem mencatat akses pemilik. Alur yang tersedia meliputi tahapan berikut.

- `pending` → `review` saat pemilik mulai meninjau.
- `review` → `needs_info` saat pemilik memilih satu atau beberapa kolom yang perlu dikoreksi. Merchant meninjau isian dan menyetujui kembali sebelum mengirim ulang. Riwayat menyebutkan kolom yang berubah tanpa menyimpan isi sebelumnya.
- `review` → `ready` setelah pemilik memeriksa kelengkapan. Status ini tidak membuktikan identitas, memberi izin transaksi, menaikkan limit, atau menyetujui pembiayaan.
- `ready` → `referral` hanya jika `SERVICE_PARTNERS` memuat halaman HTTPS mitra resmi untuk negara domisili KYC atau negara pendirian KYB. Tidak ada penerusan profil. Hasil resmi memerlukan integrasi khusus dengan mitra yang disetujui.
- Pemilik dapat menolak saat meninjau dengan memilih alasan. Merchant dapat menarik pengajuan yang terbuka. Penutupan menghapus profil dari catatan aktif dan mempertahankan metadata audit.

API merchant menggunakan `/api/business/verification` dengan sesi merchant email. Pemilik menggunakan `/api/admin/verification` dan membuka detail melalui `?id=...`. Setiap perubahan memerlukan revisi terkini. Jangan kirim nomor dokumen, foto, atau data biometrik. API hanya menerima spesifikasi bidang di `verification-spec.js`. Tidak ada mekanisme unggah berkas dalam tahap ini.

### Tinjauan layanan dan rujukan mitra

Merchant masuk ke `/dashboard#services` untuk mengajukan layanan, melihat riwayat, memperbaiki data atas permintaan pemilik, atau membatalkan pengajuan. Hanya pemilik di `/admin` yang dapat memproses pengajuan. Catatan bisa dibaca kedua pihak. Jangan masukkan nomor identitas, data kartu, kredensial, atau dokumen rahasia. Pengajuan tidak mengaktifkan transaksi keuangan atau menetapkan hasil KYB.

Jika sudah ada mitra resmi, isi variabel Worker `SERVICE_PARTNERS` dengan JSON berupa layanan, kode negara badan usaha, dan URL HTTPS publik untuk pendaftaran di situs mitra. Contoh struktur dengan domain contoh yang tidak aktif:

```json
{"Bank":{"ID":"https://partner.example/onboarding"}}
```

Nama layanan yang dikenali adalah `KYC`, `KYB`, `Card`, `Bank`, `Advance`, `CrossBorder`, `Automatic`, `Batch`, dan `FiatSell`. Hanya masukkan situs yang disetujui untuk layanan dan negara tersebut. Hindari parameter, fragmen, kredensial dan tautan yang berisi data pribadi. Setelah peninjauan, pemilik bisa merujuk pengajuan yang sesuai. DRACK Pay tidak meneruskan data ke mitra. Mengubah atau menghapus URL menonaktifkan tautan pada rujukan yang sudah ada. Pembatalan di DRACK Pay tidak membatalkan kegiatan di sistem mitra.

### Transfer keluar

Di `/dashboard#payouts`, catat TX ID setelah menyetujui transfer di dompet. Di Rincian, pilih Verifikasi di blockchain. Verifikasi memeriksa pengirim terdaftar, penerima, nominal, waktu, dan konfirmasi. KAS memerlukan semua input dari satu alamat toko dan kedalaman 1.200 blue score. USDT memerlukan transfer langsung Binance-Peg BSC-USD dengan 15 konfirmasi dan dua RPC yang sepakat. Status hanya berlaku untuk transfer keluar ini. Pencatatan TX ID membuat jadwal berikutnya bila berulang. Koreksi TX ID baru berlaku saat lolos verifikasi. DRACK Pay tidak menandatangani atau mengirim dana.

USDT yang jatuh tempo juga bisa dikirim dari dompet browser (`payout-wallet.js`, `edge/sends.js`). Dompet harus memakai alamat USDT toko yang terdaftar. Satu CSV memuat hingga 50 baris. Dompet dengan dukungan EIP-5792 menandatangani hingga 10 transfer per persetujuan, dompet lain satu per satu. Tidak ada approval token dan tidak ada kontrak perantara. Alurnya:

1. `start` mengunci baris (`sending`) sebelum dompet terbuka. Baris terkunci tidak bisa dikirim ulang, dibatalkan, atau dicatat manual.
2. `sent` mencatat hash dari dompet. `release` membuka kunci hanya jika dompet sendiri menolak permintaan.
3. `settle` dan alarm membaca receipt dari dua RPC, lalu mencocokkan setiap log Transfer dengan satu baris. TX ID disimpan sebagai `hash#log`, karena satu transaksi bisa membayar banyak baris.
4. `unlock` tersedia setelah 10 menit (60 menit jika hash sudah diketahui), atau segera jika transaksinya gagal di jaringan. Server hanya mengizinkannya jika pencarian log tanpa celah tidak menemukan transfer, atau, untuk pengiriman satu per satu, nonce dompet tidak berubah.

### Subdomain toko

Merchant yang masuk dengan email membuka Pengaturan → Subdomain toko. Satu toko memilih satu nama permanen. Menyembunyikan halaman mempertahankan kepemilikan nama dan tidak membatalkan tautan pembayaran yang sudah dibagikan. Katalog hanya memuat produk yang diterbitkan. Checkout tetap berjalan di pay.drackpay.online.

Tautan bawaan berupa `https://pay.drackpay.online/toko/<nama>`. Dasbor hanya menawarkan tautan subdomain jika HEAD ke halaman toko mengembalikan penanda toko yang sesuai melalui HTTPS. Tanpa akses DNS, tautan bawaan tetap bisa digunakan.

Zona Cloudflare memakai AAAA wildcard `*` ke `100::` dengan proxy aktif. Wrangler memasang route `*.drackpay.online/` untuk halaman utama tanpa path tambahan atau parameter. Gunakan URL persis yang ditawarkan dasbor. Request Beatrice diteruskan ke Custom Domain Worker webpayment. Host merchant dan pay tetap memakai handler masing-masing. Pertahankan DNS eksplisit host yang sudah ada. Saat menambah layanan baru, cadangkan namanya di edge/storefront.js dan kecualikan host itu di edge/worker.js sebelum mengaktifkannya.
