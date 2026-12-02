# Advisory yang pernah relevan

Catatan dari audit sebelumnya. Bukan daftar lengkap: selalu cek sumber resmi (Ubuntu Security tracker, CISA KEV, advisory vendor)
pada tanggal audit dan cocokkan versi yang benar-benar terpasang.

## Next.js App Router (15.x / 16.x): CVE-2025-66478

- Versi yang sudah diperbaiki: 15.0.5, 15.1.9, 15.2.6, 15.3.6, 15.4.8, 15.5.7, 16.0.7.
- Periksa pada host yang menjalankan container Next.js (versi dari `package.json` image atau `next --version` di container).
- Dalam laporan insiden, jalur masuk lewat celah ini tetap **dugaan** sampai ada bukti (log akses, artefak).
