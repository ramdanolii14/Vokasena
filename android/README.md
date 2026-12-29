# Vokasena untuk Android

APK hibrida untuk Android 10 ke atas. Activity Java menyediakan pilihan server, izin perangkat, pemilih dokumen, penyimpanan lampiran, dan tombol Kembali. Antarmuka dan logika chat berasal dari direktori web yang dibundel di APK dan dijalankan oleh Android System WebView. Gunakan WebView yang mutakhir.

## Memasang APK

1. Masuk ke GitHub dan pilih build yang berhasil di [Android APK](https://github.com/ramdanolii14/Vokasena/actions/workflows/android.yml).
2. Unduh artefak Vokasena, ekstrak ZIP, lalu buka berkas APK di Android. Cocokkan SHA-256 dengan SHA256SUMS.
3. Masukkan alamat dasar server Vokasena milikmu, misalnya domain HTTPS tanpa path. Tekan **Lanjutkan** dan masuk memakai kode email. Tombol Kembali dari layar utama membuka pengaturan server.

Tidak ada server publik bawaan. Server harus menjalankan kode Vokasena yang kompatibel dan memiliki PostgreSQL serta SMTP aktif. APK memakai ruang kunci sendiri. Akun yang pertama kali dibuat di Chrome tetap terikat pada profil Chrome itu. Untuk uji APK gunakan alamat email baru.

## Menguji dari laptop melalui USB

Jalankan [server lokal](../README.md#menjalankan-tanpa-docker) dengan ORIGIN=http://localhost:8080 dan PORT=8080. Aktifkan USB debugging di HP uji, hubungkan ke laptop dan setujui kunci ADB komputer milikmu.

```bash
# Arch Linux, jika adb belum terpasang
sudo pacman -S android-tools
adb devices
adb reverse tcp:8080 tcp:8080
```

Di aplikasi pilih **Uji lewat USB**, lalu **Lanjutkan**. Sambungan HTTP diizinkan khusus localhost. Setelah selesai, jalankan `adb reverse --remove tcp:8080` dan nonaktifkan USB debugging. Untuk penggunaan tanpa kabel gunakan server HTTPS.

## Build lokal

Pasang JDK 17, Android SDK Command-line Tools, zip dan unzip. Atur ANDROID_HOME sesuai lokasi SDK. Dari direktori induk repo jalankan perintah berikut.

```bash
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platforms;android-35" "build-tools;35.0.0"
bash android/build.sh
adb install -r android/build/Vokasena-0.1.0-debug.apk
```

Script memakai AAPT2, javac, D8, zipalign dan apksigner. Build lokal memakai kembali kunci debug di ~/.android/vokasena-debug.p12. Runner GitHub baru membuat kunci debug baru. Android tidak bisa memasang pembaruan dengan tanda tangan berbeda di atas instalasi lama. Jangan hapus aplikasi atau datanya untuk mengganti build jika masih memerlukan akun tersebut. Kunci privat dan riwayat akan hilang. Pakai akun pengujian saja hingga tersedia penandatanganan rilis tetap dan pemindahan kunci.

Panggilan memerlukan aplikasi aktif dan izin media. Pengiriman pesan memerlukan koneksi server. Belum ada push saat proses dihentikan.
