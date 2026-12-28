# Changelog

Seluruh perubahan penting pada **Viper Pro** didokumentasikan di berkas ini.
Penomoran versi mengikuti [Semantic Versioning](https://semver.org/) dimulai dari rilis stabil `1.0.0`.

## [Unreleased]

### Added

- Viper dapat mengirim jejak run, panggilan model, dan panggilan tool ke kolektor OpenTelemetry (OTLP/HTTP). Fitur ini mati sampai endpoint diisi; lihat `.env.example`.
- CI memeriksa kerentanan dependensi, dan Dependabot mengusulkan pembaruan setiap minggu.

### Changed

- Adaptor database Engine tidak lagi membaca environment sendiri. Core meneruskan batas riwayat dan pengaturan SQLite secara eksplisit.

### Fixed

- Dependensi dengan kerentanan yang sudah diketahui diperbarui di Engine, Core, dan UI.

## [1.0.1] - 2026-12-04 (Stable)

### Added

- Viper dapat menangani tool MCP, sub-agen, dan memori dalam satu langkah. Jika salah satu aksi perlu persetujuan, Viper menunggu persetujuan sebelum menjalankan aksi lain di langkah tersebut.
- Self-Check menampilkan versi Viper saat anomali dicatat dan memberi tanda pada temuan dari versi sebelumnya.

### Changed

- Viper dapat mencari hingga tiga kebutuhan tool dalam satu panggilan. Pencarian memprioritaskan tool yang belum tersedia. Tool inti tetap siap sejak awal, dan run yang dilanjutkan tetap dapat memakai checkpoint yang sudah tersimpan.
- Run panjang dapat memanfaatkan cache prompt lebih lama. Saat konteks mendekati batas model, hasil tool lama dipadatkan sekaligus agar Viper lebih jarang menulis ulang cache. Ruang untuk jawaban akhir tetap dicadangkan.
- Repo Map menggunakan kembali struktur dan diagnostik yang masih valid saat fokus berpindah. Saat memindai kode lintas bahasa, Viper membaca hingga empat file sekaligus dengan urutan hasil yang tetap konsisten.
- Adaptor Core dirapikan dan paket distribusi Engine diverifikasi sebelum digunakan.

### Fixed

- Repo Map memperbarui nama simbol dan hubungan antarfile ketika isi kode berubah, meskipun jumlah file dan dependensinya sama. Fokus yang dipilih di panel graph juga terpisah dari tampilan workspace.
- Navigasi TypeScript menemukan deklarasi dan referensi berdasarkan simbol kode. Jika ada beberapa simbol dengan nama yang sama, Viper menampilkan posisi kandidat.
- Diagnostik run dapat menampilkan hasil tool di SQLite tanpa gagal membaca kolom yang hanya tersedia di PostgreSQL.
- Catatan dan status penyelesaian anomali yang disimpan dari luar proses Core tetap tersimpan saat Self-Check menulis pembaruan. Temuan lama terkait cache telah ditinjau dan ditutup.
- Migrasi SQLite untuk pengiriman jadwal telah diverifikasi saat Viper mulai berjalan.

## [1.0.0] - 2026-12-03 (Stable)

### Added
- **Agen Otonom & Eksekusi Terkendali:** Dukungan tool workspace lengkap (navigasi kode AST/LanguageService, baca/tulis file atomik, pencarian `os_grep`, terminal host, pekerjaan latar belakang, automasi browser Chrome DevTools, serta environment Python terkelola `python_execute`), lengkap dengan kartu persetujuan aksi berisiko dan penyamaran kredensial otomatis.
- **Multi-Model & Konektor:** Pilihan penyedia model AI (Anthropic, OpenAI/ChatGPT, Google Gemini, dan Ollama lokal), katalog plugin & konektor MCP standar dengan autentikasi OAuth PKCE, serta pemantauan konteks dan pemakaian token.
- **Kolaborasi Sub-Agen & Memori:** Delegasi sub-agen terisolasi (termasuk worker Git worktree), agen persisten terjadwal, pencabangan percakapan (branching), context handoff, serta pembelajaran preferensi berbasis persetujuan pengguna.
- **UI About & Changelog Modal:** Menu About pada dropdown akun yang menampilkan versi rilis aktif, status runtime, dan catatan pembaruan langsung dari CHANGELOG.md.

### Changed
- **Default Storage SQLite:** Viper Pro bermigrasi penuh memakai SQLite lokal (`.viper/db/engine.db` dan `pro.db`) sebagai penyimpanan default tanpa memerlukan layanan PostgreSQL eksternal.
- **Pemeriksaan Proyek Python Terpadu:** `os_project_check` dan `targeted-check` kini otomatis mengenali `.venv` proyek maupun environment `pytest` terkelola milik `python_execute` sebagai fallback, serta otomatis menjalankan `pytest` saat file `.py` berubah.
- **Optimasi Konteks & Evaluasi:** Pemadatan konteks berbasis anggaran (`sharedTaskTokenBudget`) dan script evaluasi yang mendukung mode SQLite maupun PostgreSQL.

### Fixed
- **Akurasi Status `tool_failures`:** Temuan diagnostik compiler/test yang berjalan bersih dari `os_project_check` dan `os_git_worktree_verify` tidak lagi dianggap sebagai kegagalan eksekusi tool (`isError: false`).
- **Stabilitas Tool & Proteksi Loop:** Guardrail deskripsi `os_shell_exec` agar tidak menebak `pytest` global tanpa `.venv`, pesan detail yang lebih jelas pada `os_file_write` (`overwrite: true`), serta proteksi read-loop dan shell listing berbatas.
