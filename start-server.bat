@echo off
REM Jalankan server lokal agar perangkat lain di WiFi/hotspot yang sama bisa membuka PasarLatih tanpa internet.
cd /d "%~dp0"
echo PasarLatih berjalan di http://localhost:8000
echo Perangkat lain: buka http://ALAMAT-IP-KOMPUTER-INI:8000  (lihat alamat IPv4 di bawah)
ipconfig | findstr IPv4
echo Tekan Ctrl+C untuk berhenti.
python -m http.server 8000 || py -m http.server 8000
pause
