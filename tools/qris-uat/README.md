# Uji penerimaan QRIS rupiah

Gunakan Node.js 24 atau lebih baru dari direktori utama DPG. Pengujian terpisah dari checkout, saldo, pengiriman barang, pembelian KAS, dan Worker produksi.

| Jalur | Uji lokal | Saat akses uji tersedia |
| --- | --- | --- |
| Bank INA | `npm run test:ina` | Jalankan pemeriksaan respons di koleksi Postman resmi bank atau periksa salinan respons secara lokal. |
| Nobu melalui Duitku SNAP | `npm run test:nobu` | Buat QR dan periksa transaksi lewat server pengembangan Duitku dengan kanal `NQ`. |

Kedua perintah tes memakai data buatan tanpa jaringan. Tes yang lulus hanya menunjukkan perilaku perangkat uji. Koneksi dan persetujuan penyedia perlu diuji tersendiri. Jangan gunakan QR dengan aplikasi pembayaran sungguhan. Pakai hanya simulator penyedia.

## Persiapan tanpa akses bank

```sh
npm run test:ina
npm run test:nobu
npm run ina:prepare -- 27500
npm run nobu:prepare -- 27500
```

Setiap perintah `prepare` membuat satu kasus dengan referensi unik. Rentang pengujian lokal Rp1.500 sampai Rp10.000.000. Nominal bawaan Rp27.500. Perintah tidak menimpa kasus sebelumnya. Folder `.ina-uat/` dan `.nobu-uat/` diabaikan Git. Untuk kasus baru, tutup dan cocokkan transaksi sebelumnya dahulu, lalu simpan foldernya di lokasi privat di luar repo.

## Bank INA

[API Binadigital](https://binadigital.id/api-binadigital/) memerlukan kerja sama. Pastikan PT mendapat akses penerimaan QRIS dinamis dan pengecekan status. Gunakan spesifikasi resmi yang diberikan untuk akun penguji. Nama properti di bawah adalah konfigurasi lokal DrackPay. Belum ada asumsi mengenai alamat API, autentikasi atau kode respons Bank INA.

1. Lengkapi `.ina-uat/case.json`. Isi `merchantId` dan `qrName` dengan ID dan nama yang diharapkan pada QR merchant uji. Pertahankan `mode` bernilai `uat`. Tentukan target `expected` sebelum meminta QR. Pilih `paid`, `failed`, `expired`, `cancelled` atau `refunded`.
2. Isi `.ina-uat/mapping.json` dari spesifikasi bank. Untuk setiap operasi, isi `successCode` dengan nilai sukses persis sebagai string. Properti lain berisi jalur field dalam objek JSON, dipisahkan titik. Misalnya `data.id` berarti baca properti `id` di dalam objek `data`.
3. Untuk `create` dan `query` petakan `code`, `orderRef` dan `bankRef`. Untuk `create` petakan juga `qr` ke teks QR. Untuk `query` petakan `merchantId`, `amount`, `currency` dan `status`. Isi `statusCodes` dengan pasangan kode bank sebagai kunci dan status lokal sebagai nilai. Selain target di atas, `pending` berarti masih menunggu. Jika spesifikasi berbeda, sesuaikan pemeriksa setelah meninjau dokumentasi. Jangan mengisi respons dengan data perkiraan.
4. Untuk Postman, isi `sandboxOrigin` sesuai dokumen resmi. Alat hanya menerima origin HTTPS tanpa path dengan penanda `sandbox` atau `uat` di bawah bankina.id, bankina.co.id atau binadigital.id. Ini batas alat lokal. Jika alamat resmi berbeda, tinjau dahulu atau gunakan pemeriksaan luring.
5. Jalankan `npm run ina:check`. Skrip hanya membuat berkas lokal setelah konfigurasi lengkap. Jalankan ulang dan perbarui skrip Postman setiap kali konfigurasi berubah.

### Postman Collection Runner

Gunakan salinan privat koleksi uji resmi bank. Pertahankan autentikasi bank. Matikan pengalihan HTTP otomatis dan gunakan Postman yang mendukung `pm.execution.skipRequest()`. Periksa alamat seluruh permintaan, termasuk autentikasi, sebelum menjalankan koleksi. Skrip hanya memeriksa URL langkah tempat skrip dipasang.

| Urutan | Permintaan di koleksi uji | Pasang di Pre-request |
| --- | --- | --- |
| 1 | Pembuatan QR | `create-pre.js` |
| 2 | Cek status, opsional | `query-pre.js` |
| 3 | Cek status akhir setelah simulasi | `final-pre.js` |

Pasang `post-response.js` di Post-response setiap langkah tersebut. Jalankan ketiganya dalam satu iterasi Runner agar variabel lokal bertahan. Petakan `{{ina_order_ref}}`, `{{ina_amount_idr}}` (rupiah bulat) dan `{{ina_bank_ref}}` (setelah pembuatan) sesuai format bank sebelum penandatanganan permintaan. Atur jeda sesuai panduan simulator. Gunakan satu referensi untuk satu kasus. Status akhir harus sesuai target.

### Pemeriksaan luring

Simpan salinan JSON dari respons UAT yang sudah dibersihkan di `.ina-uat/responses.json` dalam larik berurutan. Setiap elemen berisi `step` (`create` atau `query`), `http` (angka) dan `body` (objek JSON asli tanpa data sensitif yang tidak diperlukan). Jalankan `npm run ina:verify`. Pemeriksaan ini tidak memakai origin atau kredensial. Maksimal 100 respons dan 1 MiB. Hasilnya tidak membuktikan asal respons.

## Nobu melalui Duitku SNAP

Ini integrasi uji dengan [Duitku SNAP](https://docs.duitku.com/snap-api/id/). Pastikan kanal Nobu QRIS `NQ` diaktifkan pada proyek pengembangan. Siapkan variabel lingkungan berikut lewat pengelola secret lokal. Jangan memasukkan kunci ke argumen CLI, berkas kasus, Git atau chat.

| Variabel | Isi |
| --- | --- |
| `DUITKU_UAT_PARTNER_ID` | ID proyek pengembangan Duitku |
| `DUITKU_UAT_CLIENT_SECRET` | Kunci proyek pengembangan untuk tanda tangan simetris SNAP |
| `DUITKU_UAT_ACCESS_TOKEN` | Token B2B pengembangan aktif dari proses autentikasi resmi, tanpa awalan Bearer |
| `DUITKU_UAT_QR_NAME` | Nama yang diharapkan di tag 59 QR uji |
| `DUITKU_UAT_RETURN_URL` | URL HTTPS kembali yang disetujui untuk pengujian, tanpa parameter rahasia |

`npm run nobu:check` hanya memeriksa konfigurasi lokal. Token tidak dibuat atau diperbarui oleh alat ini. Hanya dua perintah berikut yang menghubungi `https://snapdev.duitku.com`. Keduanya memakai POST bertanda tangan dan menolak pengalihan.

1. `npm run nobu:uat -- create` mengirim satu permintaan ke `/merchant/qris/v1.0/qr/qr-mpm-generate`. Gunakan teks `qr` dari `.nobu-uat/order.json` hanya di simulator resmi.
2. `npm run nobu:uat -- query` memanggil `/merchant/qris/v1.0/qr/qr-mpm-query` satu kali. Ikuti batas frekuensi Duitku. Kode respons sukses belum berarti pesanan dibayar. Periksa juga kedua referensi, layanan 47, nominal, IDR dan status transaksi. Status 00 berarti berhasil, 03 menunggu, 04 refund, 06 gagal. Kode lain menghentikan pengujian.

Jika pembuatan terputus atau ditolak, `attempt.json` mencegah percobaan kedua. Cocokkan referensi di portal sandbox sebelum memulai kasus baru. Jika proses pemeriksaan terhenti dan meninggalkan `query-lock.json`, pastikan tidak ada pemeriksaan aktif sebelum memindahkan berkas kunci tersebut.

## Batas hasil

Pemeriksa QR hanya memeriksa sebagian format EMV MPM ASCII, termasuk tag nominal, IDR, negara, nama merchant, penanda dinamis dan CRC. CRC mendeteksi kesalahan data dan tidak membuktikan keaslian penerbit. Gunakan hanya data UAT. Alat ini tidak menerima webhook dan tidak pernah menandai pembayaran DrackPay sebagai lunas.
