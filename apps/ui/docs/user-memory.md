# Catatan konteks Viper Pro

Catatan berikut adalah dokumentasi dan bukti historis UI asal, bukan spesifikasi terkini Viper Pro. Core Viper Pro berada di `apps/core`; periksa implementasi dan pengujian memori saat ini sebelum mengandalkan rincian di bawah.

# Memori pengguna

UM-01,21 November2026. Backend: viper-host dengan paket engine yang menyediakan memory API.

## Pemakaian

1. Full-page `/chat`: Menu akun → Pengaturan → Memori.
2. Tambahkan preferensi yang berguna jangka panjang, misalnya format laporan atau gaya jawaban.
3. Cari, ubah atau hapus catatan. Koreksi/hapus memakai revisi terbaru, bukan menimpa diam-diam.
4. Saat AI mengusulkan preferensi, kartu belum disimpan. Periksa/ubah isinya lalu Simpan, atau abaikan.

AI meminta memori melalui tool saat relevan. Isi semua catatan tidak ikut otomatis pada setiap pesan.
Hanya definisi tool kecil yang tersedia. Tidak ada classifier sapaan atau model call tambahan.
Preferensi yang disimpulkan AI tetap usulan sampai Anda setujui; tidak ada profil perilaku tersembunyi.
Catatan tetap per pengguna/aplikasi/tenant, bukan fakta bisnis terkini atau izin untuk bertindak.

Pengaturan embed tetap tersembunyi. Kartu usulan dapat tampil di embed; pengelolaan lengkap lewat
full-page. `read_page` tetap terpisah dan tidak ikut diaktifkan pada full-page.

## Konfigurasi

Hanya host `.env`: `VIPER_USER_MEMORY_ENABLED=true` (default). Host meneruskan opsi ke engine/HTTP;
Compose sudah meneruskannya. `false` menonaktifkan routes/tools tanpa menghapus database.
Tidak perlu key/setting memori di env UI atau engine. Restart/rebuild host dan UI sesuai deployment.

## Implementasi dan batas

- `lib/memory`: DTO/client, parsing kartu, service dan hook daftar. Komponen tidak memanggil HTTP sendiri.
- `MemoryPanel`, `MemoryEditor`, `MemorySuggestionCard`: pengelolaan dan review terlokalisasi ID/EN.
- `http-mapping`/driver memulihkan kartu dari hasil tool canonical, termasuk SSE/history replay.
  Native origin ditandai sebelum alias MCP disingkat agar remote tools tidak dapat memalsukan kartu.
- Tidak menyimpan isi memori/token di localStorage. Teks ditampilkan sebagai plain text, bukan HTML.
- Retry memakai request ID stabil; teks sama tidak menciptakan catatan aktif duplikat. Konflik revisi
  ditampilkan dan perlu muat ulang. Daftar lama langsung dibersihkan setelah koreksi/hapus.
- Catatan maksimal8KB UTF-8. UI menampilkan50 hasil dan memberi tahu bila masih ada; gunakan pencarian.
- Penghapusan menghentikan retrieval; sumber historis/audit mengikuti retensi server. Jawaban lama
  bisa masih berisi informasi sebelumnya. Abaikan kartu adalah state tampilan; kartu lama dapat
  muncul kembali setelah reload. AI tidak diberi kemampuan menulis memori otomatis.

## Bukti validasi

- `npm run check`: typegen/typecheck/lint dan89/89 tes PASS.
  Raw `artifacts-user-memory-check.log`.
- Build production Next/standalone PASS memakai snapshot source terpisah. Output `.next/standalone`
  utama dikunci server yang sudah berjalan, sehingga tidak dihentikan/dipakai untuk bukti baru.
  Snapshot: host `artifacts/user-memory-ui-build/node_modules/viper-ui`; dependensi sama dengan
  instalasi UI; tidak menyalin `.env`. Font publik Google diambil saat build. Raw `build-final.log`.
- Playwright offline6/6 PASS: desktop1440/light + mobile360/dark; settings correct/delete dengan
  CAS fixture, live native card/no automatic write, embed hide-settings dan text-only greeting.
  Tidak menghubungi model, backend, SSO atau MCP nyata. Raw `artifacts-user-memory-browser.log`;
  screenshots `e2e/results/offline/**/memory-*.png`.
- Browser fixture memerlukan permission `local-network-access` untuk cross-origin loopback.
  Windows teardown fixture tertahan; hanya PID server yang dibuat tes ini dihentikan via CIM
  setelah enam case selesai. Server pengguna di3399 tidak disentuh.
- Backend521 offline +199 PostgreSQL, host43 dan fresh compiled package CRUD PASS. Docker image
  tidak dibangun/dijalankan karena daemon tidak tersedia. Tidak ada benchmark kualitas model live.

Reproduksi normal: `npm run build`, lalu `npm run test:embed:offline`. Bila port sibuk,
set `E2E_OFFLINE_PORT`; untuk snapshot terpisah set `E2E_OFFLINE_BUILD_ROOT` ke root build tersebut.
Env ini khusus pengujian, bukan konfigurasi produksi. New docs/tests mengikuti ignore policy repo.
