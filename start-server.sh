#!/bin/sh
# Jalankan server lokal agar perangkat lain di WiFi/hotspot yang sama bisa membuka PasarLatih tanpa internet.
cd "$(dirname "$0")"
PORT=${1:-8000}
echo "PasarLatih berjalan di port $PORT"
echo "Di komputer ini : http://localhost:$PORT"
IP=$( (hostname -I 2>/dev/null || ipconfig getifaddr en0 2>/dev/null) | awk '{print $1}')
[ -n "$IP" ] && echo "Perangkat lain  : http://$IP:$PORT"
echo "Tekan Ctrl+C untuk berhenti."
if command -v python3 >/dev/null 2>&1; then exec python3 -m http.server "$PORT"; else exec python -m http.server "$PORT"; fi
