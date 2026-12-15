# PasarLatih — Simulator Trading Offline

Website **simulator trading (paper trading)** yang bisa dipakai **tanpa internet**.
Pengguna mendapat saldo virtual **$10.000** untuk berlatih membeli dan menjual aset. Harga di dalamnya dibuat oleh simulasi, jadi bukan harga pasar sungguhan.

> Trading sungguhan tidak mungkin dilakukan tanpa internet karena order harus sampai ke bursa.
> Website ini dibuat untuk belajar dan berlatih, tanpa memakai uang asli.

## Fitur
- 6 pasar simulasi: BTC, ETH, SOL, XRP, DOGE, dan Emas (XAU). Harganya bergerak setiap detik dan punya tren, koreksi, serta lonjakan.
- Grafik candlestick dengan timeframe 5 detik, 1 menit, atau 5 menit. Grafik bisa di-zoom (scroll mouse), punya crosshair, dan menampilkan volume.
- Order **Market** dan **Limit**, tombol 25/50/75/100%, serta biaya 0,1%.
- Order book simulasi: klik salah satu harga untuk mengisi harga limit.
- Portofolio dengan harga rata-rata beli, untung/rugi, order terbuka (bisa dibatalkan), dan riwayat transaksi.
- Kecepatan waktu bisa diatur 1×, 5×, 15×, atau 60× supaya latihan lebih cepat.
- Data tersimpan otomatis di perangkat (localStorage). Saat aplikasi dibuka lagi, pasar "berjalan" selama waktu yang terlewat (maks. 24 jam) dan order limit bisa terisi selama Anda pergi.
- Bisa dipasang sebagai aplikasi (PWA) di HP atau laptop dan tetap berfungsi offline.

## Cara memakai tanpa internet

### 1. Buka langsung di satu perangkat
Salin folder ini (atau file `index.html` saja) ke perangkat, lalu buka `index.html` dengan browser. Tidak perlu internet sama sekali.

### 2. Bagikan ke banyak orang lewat WiFi/hotspot (tanpa internet)
Satu laptop menjadi "server" dan perangkat lain terhubung ke WiFi atau hotspot yang sama:
- **Windows:** klik dua kali `start-server.bat` (Python harus sudah terpasang).
- **Mac/Linux:** jalankan `./start-server.sh`.

Setelah itu, perangkat lain cukup membuka `http://ALAMAT-IP-LAPTOP:8000` di browser. Alamat IP-nya ditampilkan oleh script.
Setiap orang punya akun latihan sendiri karena data disimpan di browser masing-masing.

### 3. Pasang sebagai aplikasi (sekali online, lalu selamanya offline)
Unggah folder ini ke hosting HTTPS gratis, misalnya GitHub Pages. Pengguna cukup membukanya **sekali** saat online, lalu bisa menekan "Pasang aplikasi" atau "Add to Home Screen". Sesudah itu aplikasi bisa dibuka kapan saja tanpa internet karena service worker (`sw.js`) sudah menyimpan semua filenya.

## File
| File | Isi |
|---|---|
| `index.html` | Seluruh aplikasi (HTML, CSS, JS dalam satu file, tanpa library dari luar) |
| `sw.js` | Service worker untuk mode offline |
| `manifest.webmanifest`, `icon*.{svg,png}` | Data untuk instalasi sebagai aplikasi |
| `start-server.sh` / `start-server.bat` | Server lokal untuk berbagi lewat WiFi/hotspot |
