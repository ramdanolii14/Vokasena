# Vokasena

Vokasena adalah aplikasi percakapan pribadi untuk Android dan web (PWA). Satu proses Python melayani antarmuka, API, notifikasi WebSocket, dan media terenkripsi. PostgreSQL menyimpan akun dan antrean pesan. Klien memakai JavaScript, Web Crypto, IndexedDB, dan WebRTC tanpa proses build frontend.

**[Unduh artefak APK Android](https://github.com/ramdanolii14/Vokasena/actions/workflows/android.yml)** · [Panduan Android dan uji USB](android/README.md)

**Status versi awal.** Gunakan untuk pengujian dengan data percobaan. Implementasi enkripsi belum diaudit secara independen. Satu alamat email terikat pada satu kunci perangkat. Menghapus data situs, kehilangan profil browser, atau kehilangan HP dapat membuat akun dan riwayat tidak dapat diakses kembali. Belum ada transfer kunci atau pemulihan akun.

## Yang bisa dicoba

- Masuk dengan kode email. Cari kontak memakai alamat email lengkap, lihat profil, cocokkan kode keamanan, dan atur nama serta foto lewat URL HTTPS.
- Chat pribadi, tanda kirim dan baca, galeri, kamera, lokasi satu kali, kartu kontak Vokasena, dokumen, polling, pesan suara, dan stiker gambar kustom. Pilih gambar hingga 2 MB untuk stiker. Dukungan kamera mengikuti pemilih berkas perangkat.
- Panggilan audio dan video antardua pengguna saat aplikasi aktif. Koneksi lintas jaringan tertentu memerlukan TURN. Belum ada notifikasi push untuk aplikasi tertutup.
- VSnap teks, audio, foto, atau video. Pilih kontak yang boleh melihatnya. Setiap penerima mendapat salinan terenkripsi tersendiri. Masa tayang 24 jam.
- Tab Admin menampilkan jumlah pesan, total byte unggahan, ruang yang dipesan, status blokir, dan pilihan blokir 1 jam, 1 hari, 7 hari, permanen atau buka blokir.

## Menjalankan tanpa Docker

Gunakan Python 3.12, PostgreSQL lokal yang sudah berjalan, akses SMTP dengan TLS langsung, dan Chrome atau Chromium modern. Contoh berikut memakai autentikasi PostgreSQL lokal melalui Unix socket. Lewati pembuatan role jika nama pengguna Linux sudah terdaftar di PostgreSQL.

```bash
git clone https://github.com/ramdanolii14/Vokasena.git
cd Vokasena
sudo -u postgres createuser "$USER"
sudo -u postgres createdb -O "$USER" vokasena
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
umask 077
cp .env.example .env
chmod 600 .env
python -c 'import secrets,base64; print(base64.b64encode(secrets.token_bytes(32)).decode())'
```

Salin hasil perintah terakhir ke VAULT_KEY dalam .env. Buat kunci ini **sekali** untuk instalasi baru. Simpan cadangan terpisah dari database. Mengganti nilainya tanpa migrasi membuat indeks pencarian dan profil lama tidak terbaca.

| Variabel | Penggunaan |
| --- | --- |
| DATABASE_URL | Nilai bawaan contoh memakai dbname=vokasena. Untuk koneksi jarak jauh, aktifkan TLS dengan verifikasi sertifikat dan nama host. |
| ADMIN_EMAIL | Alamat email milik administrator. Admin perlu masuk pertama kali memakai OTP yang benar. Tidak tersedia kata sandi bawaan. |
| SMTP_HOST, SMTP_PORT, SMTP_FROM, SMTP_USER, SMTP_PASSWORD | Isi dari penyedia email. Server memakai SMTP_SSL, biasanya port 465. Kode berlaku 5 menit dan maksimal 5 percobaan. |
| ORIGIN, PORT | Untuk uji lokal gunakan http://localhost:8080 dan port 8080. ORIGIN harus persis sama dengan alamat browser tanpa garis miring di akhir. |
| ICE_SERVERS | Array JSON konfigurasi RTCIceServer. Nilai kosong hanya memakai kandidat lokal. |
| MEDIA_PATH, STORAGE_BYTES | Direktori privat dan batas total reservasi media. Bawaan 100 GB. Sesuaikan dengan ruang disk dan sisakan ruang untuk sistem serta PostgreSQL. |
| TRUST_LOCAL_PROXY | Aktifkan dengan nilai 1 hanya jika reverse proxy lokal menimpa X-Real-IP dengan alamat klien yang sah. |

Setelah mengisi .env sendiri, jalankan dari direktori repo. File ini dijalankan oleh shell sehingga jangan memakai konfigurasi dari sumber yang tidak dipercaya.

```bash
set -a
source .env
set +a
python server.py
```

Buka [localhost](http://localhost:8080). Skema dibuat otomatis. Coba dua profil browser permanen dengan dua alamat email berbeda. Simpan kontak melalui **Chat baru**, lalu kirim pesan. Satu centang berarti server menerima pesan. Dua centang abu berarti pesan tersimpan di perangkat penerima. Dua centang merah berarti penerima telah membuka pesan di layar.

### Android dan server HTTPS

1. Arahkan domain ke server. Pasang aplikasi di /opt/vokasena dan buat virtual environment di direktori tersebut. Buat akun sistem dan role PostgreSQL bernama vokasena dengan database yang dimilikinya.
2. Salin konfigurasi rahasia ke /etc/vokasena.env, batasi akses ke root, set ORIGIN sesuai domain HTTPS dan MEDIA_PATH ke /var/lib/vokasena/media. Contoh unit [systemd](deploy/vokasena.service) membuat direktori induk yang dapat ditulis layanan.
3. Sesuaikan nama domain di [Caddyfile](deploy/Caddyfile). Aktifkan TRUST_LOCAL_PROXY=1 untuk contoh ini. Batasi akses dari internet ke reverse proxy. Aplikasi hanya mendengarkan di 127.0.0.1. Jangan mengekspos PostgreSQL, direktori media, atau file konfigurasi.
4. Setelah memasang unit dan menggabungkan konfigurasi proxy dengan konfigurasi host, jalankan perintah berikut.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now vokasena.service
sudo systemctl reload caddy
sudo journalctl -u vokasena.service -n 50
```

5. Buka domain HTTPS di Chrome Android. Pilih menu **Tambahkan ke layar utama** atau **Instal aplikasi**. Berikan izin mikrofon, lokasi, atau kamera saat diperlukan. Jika menggunakan APK, ikuti [panduan Android](android/README.md) dan masukkan alamat server di aplikasi.
6. Untuk panggilan lintas NAT, isi ICE_SERVERS dengan STUN dan TURN milik instalasi. Contoh format ada di bawah. Kredensial yang dimasukkan akan terlihat oleh pengguna yang masuk. Gunakan kredensial TURN terbatas dan berumur pendek. Penerbitan otomatis kredensial TURN sementara belum tersedia.

```json
[{"urls":"stun:rtc.example.org:3478"},{"urls":"turns:rtc.example.org:5349","username":"temporary","credential":"temporary"}]
```

## Pengujian

```bash
python -m unittest discover -s tests -v
python -m pip install playwright
python -m playwright install chromium
PYTHONPATH=. python tests/browser.py
```

Tanpa TEST_DATABASE_URL, pengujian menggunakan adaptor SQLite di direktori sementara. Server normal selalu menggunakan PostgreSQL. Untuk PostgreSQL, gunakan database percobaan kosong yang berbeda untuk setiap rangkaian seperti di [workflow](.github/workflows/test.yml). Pengujian browser memakai kotak masuk simulasi di memori dan perangkat media simulasi. Pengujian tidak mengirim email sungguhan.

### Hasil uji kapasitas

Pada [pengujian GitHub Actions](https://github.com/ramdanolii14/Vokasena/actions/runs/52427499571), satu runner membuka 20.000 koneksi WebSocket terautentikasi dalam 41,63 detik. Saat koneksi masih terbuka, 1.000 permintaan kirim pesan sintetis berukuran 512 byte selesai dalam 2,12 detik dengan konkurensi 40.

Pengujian berjalan melalui loopback dengan PostgreSQL lokal. Batas IP untuk satu mesin dinaikkan khusus di fixture. Klien tidak menjalankan unduhan, dekripsi, atau konfirmasi baca massal. Angka ini mengukur koneksi dan penerimaan permintaan dalam waktu singkat. Kapasitas produksi perlu diukur lagi dengan TLS, jaringan seluler, pola penggunaan sesungguhnya, penyimpanan, dan TURN. Jalankan ulang melalui **Actions > Verify > Run workflow** pada runner Linux dengan batas berkas terbuka yang cukup.

## Batas keamanan dan penyimpanan

Baca [SECURITY.md](SECURITY.md) sebelum menggunakan data nyata. Database masih memuat metadata operasional. Belum ada audit kriptografi, jaminan penghapusan fisik dari cadangan, atau jaminan semua jaringan dan perangkat dapat memproses berkas maksimum.
