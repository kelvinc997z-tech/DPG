# DRACK Pay — PT Drack Things Indonesia

Gateway Ethereum testnet, dasbor simulasi, dan landing page bilingual. Lihat bagian **Gateway ETH untuk pengembangan** untuk menjalankan backend.

## Dasbor simulasi

Prototipe merchant lokal. Jalankan `python3 -m http.server 3000 --bind 127.0.0.1` dari direktori ini dan kunjungi http://127.0.0.1:3000/. Untuk membangun ulang index.html setelah mengedit source.html, app.js, style.css atau assets, jalankan `python3 build.py`.

Desain Netral, Onest, logo dan ikon aset berasal dari kelvinc997z-tech/Drack-Wallet-Manager pada eed7eff595378c0869d0c39c8d26ebc16a4dc099. Lihat DESIGN.md dan assets/LICENSE untuk syarat izin PT. Drack Things Indonesia. Ikon kontrol Phosphor mengikuti assets/Phosphor-LICENSE.

Semua transaksi dan kurs adalah contoh buatan. Jangan masukkan data pelanggan asli. Data disimpan di localStorage per mata uang. Setiap pasar memiliki kumpulan contoh sendiri. Mengubah mata uang tidak mengonversi tagihan. Waktu mengikuti perangkat. Simulasi IDR hanya menyediakan QRIS. Tidak ada penerimaan dana, koneksi jaringan pembayaran, autentikasi atau sinkronisasi lintas perangkat. Pilihan global belum mengecek yurisdiksi merchant atau pembayar.

Sebelum produksi, tetapkan negara yang dilayani, validasi aturan dan izin setempat, pilih mitra pembayaran berizin, dan bangun backend dengan autentikasi, verifikasi merchant, pencatatan transaksi, verifikasi webhook, rekonsiliasi serta kontrol risiko. Status lunas dalam demo diubah manual dan tidak dapat digunakan sebagai bukti pembayaran.

## Gateway ETH untuk pengembangan

Node.js 24 di Linux x64. Jalankan dari direktori drack-pay.

```sh
npm ci
npm test
npm run dev
```

Buka http://127.0.0.1:3000/ dan gunakan kunci merchant sementara yang dicetak terminal. Buat tagihan 0.001 ETH dan pilih Bayar via Anvil. Anvil berjalan di loopback port 18545. Saldo dan SQLite lokal hanya bertahan selama sesi. Jangan memakai akun bawaan Anvil di jaringan publik. Rute /demo memuat prototipe simulasi lama secara terpisah.

### Ethereum Sepolia

Tetapkan variabel lingkungan MERCHANT_KEY (acak, minimal 32 karakter), RPC_URL (HTTPS Sepolia yang mendukung finalized), RECEIVER (alamat EOA publik uji, tanpa kontrak) dan jalankan npm start. Server hanya mendengarkan loopback. File gateway.sqlite menyimpan invoice dan kandidat transaksi. Gunakan dompet ekstensi pada jaringan 11155111 dengan ETH uji. Jangan masukkan private key ke server. Checkout memakai eth_sendTransaction dengan data 32 byte yang wajib dipertahankan. Tautan loopback hanya untuk perangkat yang sama.

### API

- POST /api/invoices memakai Authorization Bearer, Idempotency-Key unik 8–80 karakter, Content-Type application/json dan body `{"wei":"1000000000000000"}`. Nilai bilangan bulat positif di bawah 1 ETH. Satu merchant per proses.
- GET /api/invoices memakai Authorization Bearer untuk 100 tagihan terbaru.
- GET /api/invoices/{id} dan /checkout#{id} dapat diakses oleh pemilik tautan. Referensi terlihat di blockchain. Jangan sertakan data pribadi.
- POST /api/invoices/{id}/verify menerima `{"hash":"0x..."}`. Hash harus diajukan oleh checkout atau pemanggil API. Jika transaksi belum ditemukan RPC, ajukan ulang setelah terlihat. Server mengecek kembali kandidat yang cocok setiap 20 detik. Status confirming bersifat sementara. Baca kembali invoice sampai paid. Tidak ada pemindaian otomatis semua blok.
- POST /api/invoices/{id}/local-pay hanya untuk merchant pada Anvil lokal.

Hanya ETH native, tanpa kustodi atau smart contract. Belum ada pemrosesan IDR, settlement, webhook, otorisasi multi-merchant, pembatasan wilayah atau proteksi beban produksi. Jangan mengekspos layanan ini ke internet. Pengujian memakai Anvil dan respons tiruan Sepolia. Uji ulang dengan RPC dan dompet Sepolia sebelum integrasi lanjutan.

Rujukan agency-agents revisi 589a1bb mencakup Backend Architect untuk skema dan validasi, Solidity Smart Contract Engineer untuk batas kepercayaan EVM, dan API Tester untuk kasus negatif serta pengulangan transaksi. Landing page terpisah di `landing/` hanya menjalankan simulasi browser.
