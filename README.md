# DRACK Pay — PT Drack Things Indonesia

Gateway Ethereum testnet, dasbor simulasi, dan landing page bilingual. Lihat bagian **Gateway USDT dan USDC untuk pengembangan** untuk menjalankan backend.

## Dasbor simulasi

Gunakan server Node di bawah untuk membuka /dashboard dan /demo. Keduanya memerlukan login. Jangan sajikan seluruh repositori melalui server statis. Hanya direktori `landing/` yang boleh disajikan sebagai situs publik. Untuk memperbarui demo.html setelah mengedit source.html, app.js, style.css atau assets, jalankan `npm run build`.

### Login merchant testnet

Login di /login dengan merchant key. Sesi acak berada di memori server, berlaku 30 menit dan dicabut saat logout atau server dimulai ulang. Cookie HttpOnly dan SameSite=Strict memakai Secure pada TLS. Lingkungan pengembangan HTTP hanya untuk loopback. Server membatasi login menjadi lima percobaan per menit per alamat. Permintaan perubahan dengan cookie memerlukan Origin yang sama. Integrasi mesin tetap menggunakan bearer key. Data simulasi /demo disimpan per browser, hindari perangkat bersama. Kode demo dan data contoh di repo publik dapat disalin dan dijalankan sendiri. Login melindungi rute server serta API merchant.

Desain Netral, Onest, logo dan ikon aset berasal dari kelvinc997z-tech/Drack-Wallet-Manager pada eed7eff595378c0869d0c39c8d26ebc16a4dc099. Lihat DESIGN.md dan assets/LICENSE untuk syarat izin PT. Drack Things Indonesia. Ikon kontrol Phosphor mengikuti assets/Phosphor-LICENSE.

Semua transaksi dan kurs adalah contoh buatan. Jangan masukkan data pelanggan asli. Data disimpan di localStorage per mata uang. Setiap pasar memiliki kumpulan contoh sendiri. Mengubah mata uang tidak mengonversi tagihan. Waktu mengikuti perangkat. Simulasi IDR hanya menyediakan QRIS. Tidak ada penerimaan dana, koneksi jaringan pembayaran atau sinkronisasi lintas perangkat. Pilihan global belum mengecek yurisdiksi merchant atau pembayar.

Sebelum produksi, tetapkan negara yang dilayani, validasi aturan dan izin setempat, pilih mitra pembayaran berizin, dan bangun backend dengan autentikasi, verifikasi merchant, pencatatan transaksi, verifikasi webhook, rekonsiliasi serta kontrol risiko. Status lunas dalam demo diubah manual dan tidak dapat digunakan sebagai bukti pembayaran.

## Gateway USDT dan USDC untuk pengembangan

Node.js 24 di Linux x64. Jalankan dari direktori drack-pay.

```sh
npm ci
npm test
npm run dev
```

Buka http://127.0.0.1:3000/ dan gunakan kunci merchant sementara yang dicetak terminal. Buat tagihan 25 USDC uji dan pilih Bayar via Anvil. Anvil berjalan di loopback port 18545. Saldo dan SQLite lokal hanya bertahan selama sesi. Jangan memakai akun bawaan Anvil di jaringan publik. Rute /demo memuat prototipe simulasi lama secara terpisah.

### Ethereum Sepolia

Belum ada deployment Sepolia. Untuk menguji sendiri, gunakan dua token ERC-20 uji berbeda dengan enam desimal dan dompet khusus testnet. Verifikasi asal kontrak token secara independen. Nama USDT dan USDC adalah label konfigurasi, bukan bukti penerbit. Deploy kontrak Stable dalam Stable.sol dengan parameter alamat merchant, token USDT uji, token USDC uji. MockStable bawaan hanya bisa dibuat di Anvil.

Set MERCHANT_KEY (acak minimal 32 karakter), RPC_URL (HTTPS Sepolia yang mendukung finalized), RECEIVER (alamat merchant), TEST_CONTRACT (alamat Stable), TEST_USDT dan TEST_USDC lalu jalankan npm start. Jangan masukkan kunci privat ke server. Registrasikan tagihan lewat dompet merchant sebelum membagikan checkout. Pembayar menyetujui jumlah persis lalu memanggil pay. ETH uji untuk gas diperlukan oleh kedua pihak. Jika pembayaran gagal setelah persetujuan, cek dan cabut sisa izin di dompet. Server hanya mendengarkan loopback. Tautan checkout hanya bisa dipakai di perangkat yang sama. SQLite menyimpan tagihan stablecoin secara terpisah dari data ETH versi sebelumnya.

### API

- POST /api/invoices memakai Authorization Bearer, Idempotency-Key unik 8–80 karakter, Content-Type application/json dan body `{"token":"USDC","units":"25000000"}`. Token USDT atau USDC, nilai dalam unit terkecil berupa string 1–12 digit positif. Contoh setara 25 USDC. Satu merchant per proses.
- GET /api/invoices memakai Authorization Bearer untuk 100 tagihan terbaru.
- GET /api/invoices/{id} dan /checkout#{id} dapat diakses oleh pemilik tautan. Referensi terlihat di blockchain. Jangan sertakan data pribadi.
- POST /api/invoices/{id}/verify menerima `{"hash":"0x..."}`. Hash harus diajukan oleh checkout atau pemanggil API. Jika transaksi belum ditemukan RPC, ajukan ulang setelah terlihat. Server mengecek kembali kandidat yang cocok setiap 20 detik. Status confirming bersifat sementara. Baca kembali invoice sampai paid. Tidak ada pemindaian otomatis semua blok.
- POST /api/invoices/{id}/local-pay hanya untuk merchant pada Anvil lokal.

Kontrak meneruskan token dari pembayar ke merchant tanpa menahan dana. Server memeriksa calldata, event Paid dan Transfer, serta finalitas blok. Belum ada pemrosesan IDR, settlement, webhook, otorisasi multi-merchant, pembatasan wilayah atau proteksi beban produksi. Jangan mengekspos layanan ini ke internet. Pengujian memakai Anvil dan respons tiruan Sepolia. Uji ulang dengan RPC dan dompet Sepolia sebelum integrasi lanjutan.

Rujukan agency-agents revisi 589a1bb mencakup Backend Architect untuk skema dan validasi, Solidity Smart Contract Engineer untuk batas kepercayaan EVM, dan API Tester untuk kasus negatif serta pengulangan transaksi. Landing page terpisah di `landing/` hanya menjalankan simulasi browser.

Lihat [rencana pilot testnet tanpa cadangan likuiditas](TESTNET.md).

## Kaspa mainnet · dana nyata

KAS native memakai 8 desimal. Jalankan Node 24.5+ dengan `npm run kaspa` untuk mode KAS lokal. File lokal `.env.kaspa` memuat MERCHANT_KEY acak minimal 32 karakter dan KASPA_ADDRESSES berupa daftar alamat publik kaspa: milik merchant, dipisahkan koma. Jangan menyimpan seed atau kunci privat. Jangan memakai ulang alamat antartagihan, aplikasi atau database. Cadangkan gateway.sqlite dan pertahankan alamat terdahulu di konfigurasi agar tagihan bisa dibuka. Alamat tidak terikat ke identitas pembayar. Gunakan alamat baru yang tidak menerima transfer lain untuk menghindari kecocokan yang salah.

Gunakan POST /api/invoices dengan `{"token":"KAS","units":"100000000"}` untuk 1 KAS. Pelanggan mengirim sendiri melalui dompet dan mengajukan ID transaksi 64 digit heksadesimal tanpa 0x. Backend membaca api.kaspa.org dan memeriksa transaksi native yang diterima, waktu, blue score, satu output dengan alamat dan nominal yang cocok, serta ID unik. Saat menunggu, halaman mengulang pemeriksaan setiap 15 detik. Setelah menutup halaman, buka lagi atau kirim ulang ID untuk melanjutkan pemeriksaan.

Ambang 100 blue score dipilih untuk prototipe. Ini bukan jaminan finalitas. Implementasi bergantung pada satu pengindeks eksternal dan belum mendeteksi reorganisasi setelah status paid. Verifikasi independen diperlukan sebelum menyerahkan barang. Belum diaudit atau disediakan untuk pembayaran publik. Landing page hanya simulasi. USDT dan USDC tetap di jaringan uji EVM.

## Cloudflare Workers

Landing page diterbitkan sebagai Worker bernama `drackpay` yang hanya berisi aset statis. Pengaturannya ada di `wrangler.jsonc`: nama Worker dan direktori `landing`. Tidak ada kode server, jadi hanya isi `landing/` yang terbit. Jangan tambahkan kredensial merchant atau dompet ke Worker ini.

Di Workers & Pages, buka Worker `drackpay`, lalu Settings > Build. Hubungkan GitHub `kelvinc997z-tech/DPG` dan batasi izinnya ke repo ini. Isi pengaturannya:

- Production branch: `main`
- Build command: kosong
- Deploy command: `npx wrangler deploy`
- Root directory: root repo
- Build variable `SKIP_DEPENDENCY_INSTALL`: `1`, karena halaman ini tidak memakai paket npm

Setiap perubahan di `main` lalu terbit otomatis. Setelah deployment pertama berhasil, periksa alamat workers.dev yang diberikan Cloudflare. Bandingkan konten dengan landing/index.html dan uji kedua bahasa. Domain drackpay.online saat ini memakai ChatGPT Sites. Pindahkan domain melalui Settings > Domains & Routes pada Worker hanya setelah alamat workers.dev berfungsi. Hindari mengubah DNS sebelum Worker siap.
