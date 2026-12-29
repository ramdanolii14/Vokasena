# Keamanan Vokasena

Versi awal untuk evaluasi. Hindari data sensitif sampai implementasi dan lingkungan produksi diaudit. Jangan mengunggah kunci, cookie, kode email, isi pesan, atau identitas nyata dalam issue publik.

## Apa yang dilindungi

| Data | Perlakuan |
| --- | --- |
| Teks, polling, kartu kontak, lokasi, detail media, VSnap, dan sinyal WebRTC | Klien mengenkripsi sebelum pengiriman. Server menerima paket terenkripsi dan melapisinya kembali sebelum INSERT. |
| Berkas | Kunci AES acak tersendiri per unggahan. Setiap potongan dienkripsi di klien. Kunci dan nama berkas hanya ada di dalam pesan terenkripsi. |
| Email, nama, tautan foto dan kunci publik | Disimpan dalam profil AES-256-GCM. Server membuka profil untuk pencarian kontak, autentikasi, dan administrasi. Profil tidak mendapat enkripsi ujung ke ujung. |
| Pencarian email, kode verifikasi dan token sesi | HMAC-SHA-256 dengan pemisahan tujuan. Kode email tidak dicatat dalam log aplikasi. |
| Riwayat lokal dan kontak | IndexedDB menyimpan nilai terenkripsi. Kunci privat ECDH dan kunci penyimpanan berupa CryptoKey yang tidak dapat diekspor melalui API biasa. |
| Status, ID, relasi pengirim-penerima, nomor urut, jenis antrean, batas waktu, ukuran dan penghitung | Metadata operasional terlihat dalam dump logis PostgreSQL. Nilai indeks deterministik dapat dikorelasikan. Nama kolom dan struktur tabel juga terlihat. |

Tidak ada kolom teks untuk konten pengguna. **Dump database tidak sepenuhnya acak.** Orang yang memperoleh dump dapat mengamati pola komunikasi dan volume aktivitas. Enkripsi volume PostgreSQL, direktori media, WAL, swap dan cadangan pada host diperlukan untuk melindungi salinan fisik. Pisahkan pengelolaan kunci dari media cadangan. Batasi akses SQL, akses host, log proxy dan log SMTP. Kehilangan VAULT_KEY membuat profil dan indeks tidak terbaca. Kebocoran VAULT_KEY bersama database membuka lapisan enkripsi server.

## Identitas dan panggilan

Perangkat membuat pasangan ECDH P-256. Dua perangkat memperoleh kunci AES-256-GCM per arah dengan HKDF-SHA-256. Setiap enkripsi memakai IV acak 96 bit. Versi, ID pesan, pengirim, penerima, jenis dan ID media terikat pada autentikasi pesan. ID media dan indeks terikat pada setiap potongan. Nomor urut dan waktu ditetapkan oleh server sehingga tetap perlu dipercaya.

Kontak dipasangkan pada pencarian pertama. Perubahan kunci ditolak. Untuk percakapan sensitif, cocokkan kode keamanan lengkap di **Info kontak** lewat kanal lain sebelum mengirim pesan pertama. Server direktori atau JavaScript yang disusupi dapat menipu pengguna pada pertemuan pertama. Penyerang yang mengendalikan browser atau origin dapat menggunakan kunci yang tersimpan. Implementasi ini belum memiliki ratchet, forward secrecy untuk pesan tersimpan, transparansi kunci, pemulihan perangkat, atau audit independen.

WebRTC mengangkut suara dan video menggunakan mekanisme keamanan bawaan browser. Pihak lawan bicara dapat melihat informasi jaringan melalui kandidat ICE. Penyedia TURN memproses trafik relay. Tautan foto eksternal dapat melacak alamat IP pemirsa. Gunakan host foto yang dipercaya. Layanan email mengetahui alamat tujuan dan OTP.

## Masa simpan dan tanda terima

1. Pengirim membuat ID acak dan menyelesaikan unggahan sebelum meminta nomor urut. Transaksi mengunci pasangan akun dalam urutan ID yang konsisten. Urutan chat mengikuti nomor server. Pengiriman ulang dengan ID yang sama selama masa simpan memakai nomor lama.
2. Penerima memverifikasi enkripsi dan menyimpan data di IndexedDB. Berkas dari kontak yang belum disimpan atau lebih dari 32 MiB menunggu persetujuan. Setelah konfirmasi tersimpan, server menghapus berkas sementara dan baris unggahannya.
3. Saat pesan tampil di ruang chat aktif atau VSnap dibuka, klien mengirim konfirmasi baca. Server mengosongkan payload dan mempertahankan penanda tanpa isi untuk tanda baca dan deduplikasi. Status tidak dapat bergerak mundur. Klien yang dimodifikasi bisa mengirim konfirmasi palsu.
4. Batas antrean chat dan media yang belum diterima adalah 7 hari. VSnap berlaku 24 jam, sinyal panggilan 60 detik dan unggahan belum selesai 2 jam. Pembersihan server dijadwalkan tiap menit. Klien membersihkan VSnap saat aktif dan ketika dibuka kembali. Konten yang sudah disalin penerima berada di luar kendali server.

Penghapusan merupakan penghapusan logis dari data aktif. Versi baris lama, WAL, snapshot disk, cadangan dan salinan perangkat bisa bertahan. Tentukan retensi cadangan dan prosedur penghapusan terpisah.

## Perlindungan sumber daya

- Maksimum 4.000.000.000 byte data asli per berkas. Tiap permintaan unggah maksimal 1 MiB ditambah 28 byte IV dan tag. Server memeriksa panjang deklarasi, jumlah byte aktual, indeks berurutan, kepemilikan, dan jumlah potongan akhir. Metadata kriptografi menambah ukuran di disk.
- Server memakai nama acak di direktori privat. Isinya tidak dieksekusi, diekstrak, atau ditranskode. Karena terenkripsi, server juga tidak memindai malware di dalamnya. Jangan membuka dokumen yang tidak dipercaya.
- Batas bawaan reservasi per akun pengirim 8 GB atau 64 unggahan dan per penerima 12 GB atau 128 unggahan. Berlaku juga kuota global serta batas permintaan IP, sesi, ukuran JSON, kapasitas kotak masuk, dan transfer bersamaan.
- Admin ditetapkan dari konfigurasi proses. Perubahan blokir dikirim ke socket aktif. Server memeriksa sesi dan blokir saat melakukan operasi, termasuk di dalam transaksi pengiriman. Pemblokiran menghentikan pengiriman baru. Pesan yang sudah diterima sebelum blokir tidak ditarik kembali.
- Satu proses memegang daftar WebSocket dan pembatas laju di memori. Jangan menjalankan beberapa worker tanpa koordinasi notifikasi, pembatasan laju, dan penyimpanan media. Tetapkan kuota filesystem, batas koneksi, timeout, pemantauan disk dan proteksi trafik di depan layanan. Uji kegagalan disk serta pemulihan cadangan sebelum membuka pendaftaran umum.

## Referensi teknis

- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
- [MDN Web Crypto deriveKey](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey)
- [PostgreSQL routine vacuuming](https://www.postgresql.org/docs/current/routine-vacuuming.html)
