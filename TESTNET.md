# DRACK Pay tanpa cadangan likuiditas

## Model uji

Merchant menetapkan jumlah USDT atau USDC uji dan menggunakan alamat penerima sendiri. Pelanggan meninjau jaringan, penerima, jumlah, referensi tagihan dan biaya gas di dompet. Pembayaran dikirim langsung ke alamat tersebut. DRACK Pay memeriksa transaksi dan finalisasi tanpa memegang kunci privat. Layanan tidak menalangi pembayaran, menukar aset, menjamin kurs, atau mencairkan dana ke bank.

Anvil menggunakan akun dan saldo lokal. Untuk Sepolia, pembayar membutuhkan ETH uji termasuk gas. Gunakan kunci merchant dan dompet khusus pengujian. Jangan gunakan dana asli. Server saat ini hanya mendukung satu merchant per proses. Demo publik tidak mengirim transaksi.

## Urutan pilot

1. Uji transaksi token Sepolia dengan dua dompet uji. Periksa penolakan untuk nominal, penerima, referensi atau jaringan yang salah. Pastikan transaksi yang belum final tidak memicu pengiriman pesanan.
2. Sebelum pilot banyak merchant, pisahkan akun, alamat dan data per merchant. Tambahkan MFA, audit perubahan alamat, webhook bertanda tangan dengan pengiriman ulang, dan rekonsiliasi untuk pembayaran terlambat atau ganda. Pengembalian dana memerlukan persetujuan dan saldo merchant.
3. Gunakan satu jaringan uji untuk kedua token. Cocokkan alamat kontrak resmi, jumlah unit terkecil, penerima, dan bukti transfer untuk tiap tagihan. Jangan mengandalkan simbol token atau menggunakan pemeriksa ETH untuk token. Stablecoin tetap memiliki risiko kehilangan patokan nilai dan pembekuan.
4. Untuk penggunaan nyata, batasi wilayah berdasarkan tinjauan regulasi, pemeriksaan merchant dan risiko transaksi. Untuk pembayaran domestik Indonesia, pertahankan jalur rupiah dengan mitra pembayaran berizin. QRIS saat ini hanya simulasi. Jangan menawarkan konversi kripto otomatis sebagai jalan pintas.
5. Uji model langganan perangkat lunak. Jika dibutuhkan penukaran atau pencairan fiat di wilayah yang mengizinkan, gunakan mitra berizin dan pastikan kontrak menjelaskan kebutuhan prefunding, biaya, batas, penyelesaian, dan penanganan kegagalan.

## Pilihan jaringan

Mulai dari EVM dengan dua token simulasi Anvil. Sebelum memakai jaringan lain, cek dukungan penerbit, jalur pencairan merchant, risiko jembatan dan biaya gas. Kaspa dan Kasplex belum tercantum pada daftar [Circle](https://developers.circle.com/stablecoins/usdc-contract-addresses) dan [Tether](https://tether.to/en/supported-protocols/) saat diperiksa. KAS dapat dinilai terpisah jika merchant ingin menerima KAS langsung. Jangan mengasumsikan nilai token hasil bridging sama dengan aset yang diterbitkan langsung.
