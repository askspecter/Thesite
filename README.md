# Arus — Social trading on-chain di Robinhood Chain

Website trading memecoin/token on-chain di **Robinhood Chain** (chain ID 4663) yang dilengkapi fitur sosial:
token yang sedang tren, peringkat trader, ikuti trader, feed, dan salin trade dengan satu ketukan.
Transaksi memakai **dompet Anda sendiri** (MetaMask, Rabby, dll.) dan dieksekusi lewat **Uniswap V2** resmi di Robinhood Chain.

> Arus tidak berafiliasi dengan Robinhood maupun aplikasi lain. Memecoin sangat berisiko. Banyak token baru adalah
> penipuan (rug pull/honeypot), jadi jangan memakai uang yang tidak siap hilang.

## Fitur
| Halaman | Isi |
|---|---|
| **Beranda** | Nilai portofolio, Deposit, Top trader, daftar token: **Tren / Naik / Baru / ★ Pantau**, filter likuiditas |
| **Cari** | Cari token berdasarkan nama/simbol, atau tempel alamat kontrak token maupun dompet |
| **Feed** | Transaksi trader yang Anda ikuti, transaksi "paus" (≥ $500), dan semua transaksi. Ada tombol **Salin** di tiap transaksi beli |
| **Trader** | Peringkat PnL per 1 jam / 6 jam / 24 jam, win rate, volume, tombol ikuti, dan sembunyikan bot |
| **Profil trader** | PnL, posisi per token, riwayat, dan tombol ikuti / ubah nama / salin trade |
| **Halaman token** | Grafik candlestick (1m–1j), market cap, likuiditas, volume, beli/jual, top trader, transaksi terbaru, peringatan risiko (likuiditas habis, simbol ganda, token baru), serta tombol **Beli / Jual** |
| **Beli / Jual** | Perkiraan hasil, minimal diterima, dampak harga, slippage, simulasi transaksi sebelum dikirim ke dompet, dan approve otomatis saat menjual |
| **Profil** | Saldo ETH dan token beserta PnL, aktivitas, Deposit, pengaturan, kunci PIN, dan hapus data |
| **Notifikasi copy-trade** | Saat trader yang Anda ikuti membeli, muncul notifikasi dengan tombol **Salin** |

## Cara kerja (tanpa server, private)
- Semua data dibaca **langsung dari RPC Robinhood Chain** di browser Anda: event `Swap` dan `PairCreated` Uniswap V2, `Transfer`, dan Multicall3. Tidak ada backend, tidak ada akun, dan tidak ada analytics atau pelacak.
- Daftar trader yang diikuti, pantauan, pengaturan, dan cache disimpan hanya di browser (localStorage/IndexedDB).
- Kunci privat tidak pernah meninggalkan dompet Anda. Setiap transaksi harus Anda setujui di dompet.
- Kunci PIN opsional mengunci layar aplikasi di perangkat tersebut.
- Catatan: transaksi blockchain sifatnya publik dan bisa dilihat siapa pun lewat alamat dompet.

Alamat kontrak (dari `deployments/json/4663.json` di repo resmi Uniswap, sudah dicek on-chain):
UniswapV2Factory `0x8bceaa40…937f`, UniswapV2Router02 `0x89e5db8b…9eba`, WETH `0x0bd7d308…ad73`, USDG `0x5fc5360d…d168`. Semuanya ada di `src/config.ts`.

## Menjalankan
```bash
npm install
npm run dev      # mode pengembangan
npm run build    # hasil statis di folder dist/
```
Isi folder `dist/` bisa diunggah ke hosting statis mana pun, misalnya GitHub Pages, Netlify, atau Cloudflare Pages, atau dijalankan di komputer sendiri.
Di HP, buka alamat situs dari **browser di dalam aplikasi dompet** (MetaMask/Rabby/Coinbase Wallet) agar dompet bisa terhubung.

## Batasan
- Hanya pair **Uniswap V2** yang dipasangkan dengan WETH atau USDG yang diindeks. Pool V3/V4 belum termasuk.
- Statistik dihitung dari rentang data yang dimuat (1, 6, atau 24 jam; atur di Profil → Pengaturan).
- Tidak ada jumlah "followers", karena itu butuh server pusat.
- "Salin trade" berupa notifikasi dan pembelian satu ketukan. Pembelian otomatis tanpa persetujuan dompet tidak mungkin dilakukan tanpa menyerahkan kunci privat, jadi sengaja tidak dibuat.
- RPC publik punya batas kecepatan. Untuk pemakaian berat, isi RPC sendiri (Alchemy/QuickNode/Chainstack) di Pengaturan.
