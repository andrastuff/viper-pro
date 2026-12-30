# Viper Pro dan Engine · Rencana pengembangan agen coding

**Diperiksa 31 Desember 2026 · Revisi 5 · Lingkup utama Viper Pro · Tahap implementasi dan pengukuran**

Lanjutkan pengukuran **VP-00.4** setelah ≥50 run baru terkumpul (saat ini 33 run selesai sejak 30 Des 19.05: 3 `partial/tool_failures`, 0 `unknown_outcome`). Seluruh perbaikan terpilih pada **VP-00.3** termasuk **B1** sudah selesai di kode (putar ulang 21 run awal: 6 selesai, 0 lulus palsu, 0 perubahan pada 336 run lama).
**VP-01** memenuhi target pencarian tes pada snapshot Core lokal. **VP-02** menjaga pengingat untuk paket lain saat hanya satu direktori diperiksa.
**VP-03** selesai lokal dengan 60 trial valid. A dan B sama-sama lulus 21/24 trial evaluasi; penyelidikan lanjutan memastikan kegagalan `approval-denied` berasal dari batas output benchmark dan ambiguitas spesifikasi soal, bukan bug runtime.
**VP-04** ditutup pada **VP-04.1** karena sisa pemborosan yang dapat dihilangkan dari keempat kategori terukur ~3,0% unit biaya (<5% ambang).

## 1. Papan kerja berdasarkan frekuensi dan keyakinan manfaat

Urutan baris adalah urutan pengerjaan. Item naik bila masalahnya sering muncul di riwayat run lokal dan solusinya dapat diukur.
**Tinggi** berarti ada celah lokal yang dapat direproduksi dan masalahnya sering muncul pada pemakaian nyata.
**Menengah** berarti ada mekanisme atau gejala nyata, tetapi frekuensi atau dampaknya kecil atau belum terukur.
**Rendah** berarti kebutuhan, frekuensi, biaya atau risiko implementasi belum tervalidasi. Tingkat ini bukan probabilitas statistik.

| ID | Hasil yang dikejar | Keyakinan dan dasar | Keputusan | Pemilik / usaha | Status | Selesai | Bukti / PR |
|---|---|---|---|---|---|---|---|
| VP-00 | Lebih sedikit run yang berakhir parsial | Tinggi, 21 dari 137 run sejak 16 Des. Putar ulang kini 6 selesai, label jujur aktif | Tunggu ≥50 run baru di VP-00.4 (kini 33) | Core / S–M | Diuji | 3/4 | §2A |
| VP-01 | Pencarian tes otomatis menemukan tes yang tepat | 40,68% menjadi 86,86% pada Core. Frekuensi rendah, 10 dari 313 pemeriksaan ditambah verifikasi worktree | Pertahankan selektor. Petunjuk tes ditutup | Core / S | Selesai lokal | 3/3 | §3 |
| VP-02 | Pengingat model mengikuti direktori yang diperiksa | Reproduksi dua paket lewat MCP. Pengingat tambahan pada 8 dari 137 run dengan edit dan pemeriksaan | Pertahankan cakupan per direktori | Core / S | Lulus uji terarah | 3/3 | §4 |
| VP-03 | Evaluasi A/B tugas coding terkontrol | 50/50 kontrol dan 60 trial live, cakupan terbatas pada 10 tugas JS | Pertahankan alat ukur. Tahan keputusan rilis | QA + Core / M | Selesai lokal | 5/5 | §5 |
| VP-04 | Pengurangan biaya tugas berulang | Sisa pemborosan terukur ~3,0% unit biaya pada 169 run terukur sejak 16 Des (89,91% cache hit) | Tutup di ambang <5% | Runtime / M | Ditutup | 1/5 | §6 |
| VP-05 | Keputusan teknis yang dapat ditelusuri | Menengah, tersedia memori dan checkpoint terpisah | Tunggu kebutuhan nyata | Core + UI / M | Tunda | 0/5 | — |
| VP-06 | Akses Pro dari editor lewat ACP | Menengah–rendah, protokol tersedia, permintaan belum diukur | Prototipe terbatas | Integrasi / M | Tunda | 0/5 | — |
| VP-07 | Dari issue ke usulan patch terverifikasi | Rendah, alur lintas sistem dan kewenangan luas | Pilot baca saja | Integrasi + Core / L | Tunda | 0/5 | — |
| VP-08 | Delegasi selektif yang lebih efisien | Rendah, agen dan tier sudah ada, manfaat marginal belum jelas | Eksperimen terakhir | Runtime + Engine / L | Tunda | 0/5 | — |

Usaha S berarti satu PR kecil pada modul yang ada. M berarti satu komponen utama dengan integrasi terbatas. L melibatkan beberapa komponen atau siklus hidup lintas sistem.
Pemilik adalah peran usulan. Isi nama ketika pekerjaan diambil. Jangan mulai semua jalur bersamaan.

**Cara memperbarui tracker**

Beri tanda `[x]` hanya bila hasil langkah dan bukti dapat diperiksa. Perbarui pecahan,
status dan tautan pada baris yang sama dalam PR. Status yang dipakai adalah Riset, Siap, Dikerjakan, Diuji, Pilot, Rilis, Tunda atau Ditutup.
Eksperimen yang gagal dapat ditutup dengan bukti tanpa mencentang langkah rilis. Catat prasyarat untuk membukanya lagi di §12.

## 2. Acuan kode dan keputusan yang tidak perlu diulang

- [x] Audit Pro `main` di `d36e9ab`, sesuai remote saat pemeriksaan. [Manifest](apps/core/vendor/engine.json) dan SHA-256 paket lokal cocok, awalan `af5cdabe3cd743b6`. Commit Pro `b310c61` mencatat repack dari Engine `1654992`.
- [x] Engine lokal berada di `fix/outcome-verification-gaps` pada `1654992`. Remote `main` berada di `6ffd490`.
  Kedua pohon Git identik, awalan tree `b7503d87`. Riwayat berbeda. Untuk produksi gunakan commit dari `main` dan pin paket yang bisa direproduksi.
- [x] Riwayat Engine `1654992` membatalkan `f0d474a`. Catatan commit melaporkan 1.557 run Pro, 237 run selesai yang mengedit kode,
  17 dengan edit tanpa pemeriksaan yang mencakupnya, dan nol kasus pencarian dengan pola hanya menaikkan limit.
  Sumber angka ini adalah catatan commit. Revisi 2 tidak menghitung ulang angka ini, tetapi menambah agregat database pada §2A, §3 dan §4. Edit tanpa pemeriksaan belum tentu klaim sukses palsu.
- [x] **Ditutup** untuk saat ini, menghidupkan kembali `outcomeVerifier` dan `exhaustedRead` generik.
  Keduanya tidak tersedia di paket acuan. Buka lagi hanya dengan kasus Pro nyata yang berulang, bukti dampak, dan pembanding solusi di Core.
- [x] [V3 §8](PLAN-PENINGKATAN-VIPER-V3.md) mencatat penghentian pilot preview 4 KiB.
  [AI Dreaming](PLAN-AI-DREAMING.md), [sub-agent](PLAN-SUBAGENTS.md) dan [agen permanen](docs/multi-agent.md) tetap menjadi panduan implementasi masing-masing.

**Hubungan dengan V3.** Rencana ini tidak menggantikan item yang masih terbuka di [V3](PLAN-PENINGKATAN-VIPER-V3.md). Item Engine, termasuk P1-D1 tentang event dan
kelanjutan run, tetap dikelola di sana. Periksa status P1-D1 bila VP-00 menemukan penyebab di jalur tersebut. VP-03 beririsan dengan
bagian benchmark pada W3-F1, jadi pakai satu alat ukur yang sama.

**Batas arsitektur.** Logika bahasa, Git, pemilihan tes, biaya provider dan konektor tetap milik Pro.
Engine menangani loop, durabilitas, izin dan anggaran lintas aplikasi. Ubah Engine hanya jika ada kebutuhan lintas host
yang dapat ditunjukkan dengan tes kontrak. Untuk VP-00 sampai VP-02, mulai dari Core. Perubahan Engine, migrasi DB dan penambahan framework belum terbukti diperlukan.
Di bawah ini `src/`, `scripts/eval/` dan `tests/` relatif terhadap [apps/core](apps/core/), kecuali diberi keterangan lain.

### Padanan yang mudah terlewat

| Ide dari riset | Komponen Viper yang sudah ada | Implikasi |
|---|---|---|
| Navigasi simbol ala [Serena](https://github.com/oraios/serena) | [navigateCode](apps/core/src/tools/os/code/language-service.ts#L234), diagnostik importer dan repo graph | Jangan pasang layanan bahasa kedua. VP-01 fokus pada tes yang luput dari grafik. |
| Catatan rencana ala [Planning with Files](https://github.com/OthmanAdi/planning-with-files) | [ProgressStore](apps/core/src/workspace/progress.ts) menyimpan goal, completed, next, blockers dan evidence | VP-05 menambahkan sumber keputusan. Jangan membuat tiga berkas status wajib di tiap repo. |
| Analisis riwayat run | [Ekspor OTLP](apps/core/src/telemetry/exporter.ts) dan [ledger](apps/core/src/learning/ledger.ts) | VP-03 menggunakan statistik lokal lebih dulu. Ekspor ke pihak luar tidak diperlukan. |
| Kompresi output dan pencegahan loop | [Shell](apps/core/src/tools/os/shell.ts#L116), [smart context](apps/core/src/runtime/smart-context.ts) dan penjaga pengulangan | VP-04 wajib menunjukkan biaya yang masih tersisa setelah optimisasi bawaan. |

## 2A. VP-00 · Kurangi run yang berakhir parsial

**Pengukuran lokal.** Hitungan agregat baca saja dari `.viper/db/engine.db`, 21 November sampai 30 Desember 2026. Isi percakapan tidak disalin.

| Periode run dibuat | Run | Parsial | Gagal | Dibatalkan |
|---|---:|---:|---:|---:|
| Seluruh riwayat | 1.576 | 357 | 169 | 57 |
| Sejak 16 Desember | 137 | 21 | 1 | 6 |

Dari 21 run parsial terbaru, 18 beralasan `tool_failures` dan tiga `unknown_outcome`. `os_shell_exec` gagal pada 15 dari 18 run tersebut.

**Hasil klasifikasi.** 16 run tuntas tetapi salah status, tiga tidak tuntas, dan dua tertahan pihak luar. Label memakai jawaban akhir dan pemeriksaan di dalam run,
tanpa menguji ulang hasil kerjanya. Bila diputar ulang dengan aturan saat ini, hanya dua run berubah menjadi selesai, keduanya berkat `ac46fc8`.

| Penyebab yang menahan status | Kegagalan | Contoh |
|---|---:|---|
| A. Jawaban normal, exit code bukan nol | 9, tiga sudah diperbaiki | Folder yang dicek memang tidak ada, `grep -c` bernilai 0 lewat ssh |
| B. Pemeriksaan gagal, lalu dijawab dengan cara lain | 10 | Pencarian habis waktu, program tidak terpasang, ssh gagal tersambung |
| C. Ditolak sebelum mengubah apa pun | 3 | Hash skrip Python atau revisi progres tidak cocok |
| D. Hasil tidak diketahui | 3 | Dua terpotong di 240 detik, satu terpotong restart Core |
| E. Gagal, lalu selesai lewat perintah berbeda | 4 | Konfigurasi salah yang kemudian dibetulkan |
| F. Kegagalan nyata yang masih tersisa | 1 | Tiga tes masih gagal |

Dua penyebab pada kelompok D sudah jelas. [Tanda aktif](apps/core/src/server/tool-heartbeat.ts) semula hanya dikirim tool OS, sehingga Engine memutus
[tool Python](apps/core/src/python/mcp.ts) di 240 detik walau batas bawaannya 600 detik. Bagian ini sudah diperbaiki, lihat hasil di bawah.
[self_restart](apps/core/src/server/self-restart-tool.ts) juga menghentikan Core tanpa melihat run aktif. Run yang terpotong dimulai lima detik setelah restart dijadwalkan, dan Core baru dimatikan 48 detik setelah penjadwalan, sehingga pemeriksaan saat tool dipanggil saja tidak cukup. Ini juga sudah diperbaiki.
Rincian tiap run disimpan lokal di `apps/core/artifacts/evals/vp-00.1-run-parsial-2026-12-30.md`.

- [x] **VP-00.1** Periksa ke-21 run. Beri tiap run satu label, yaitu tidak tuntas, tuntas tetapi salah status, gangguan luar, atau tidak dapat ditentukan. Catat ID run, tool dan exit code tanpa menyalin isi percakapan. Versi Core saat run berjalan tidak tersimpan di database.
- [x] **VP-00.2** Tandai penyebab yang sudah diperbaiki di `d36e9ab`. Reproduksi sisanya dengan tes. Mulai dari [recovery-evidence.ts](apps/core/src/tools/os/recovery-evidence.ts) serta [partial-causes.test.mjs](apps/core/tests/partial-causes.test.mjs) dan [partial-causes-2.test.mjs](apps/core/tests/partial-causes-2.test.mjs).
- [x] **VP-00.3** Perbaiki satu penyebab per PR, dimulai dengan tes yang gagal. Urutan usulan: (1) tanda aktif untuk tool Python, menyentuh dua run; (2) `self_restart` menunggu atau memperingatkan bila ada run aktif, satu run; (3) bukti penolakan untuk kelompok C, dua run; (4) kelompok A dan B, mengikuti desain di bawah: label yang jujur lebih dulu, lalu aturan sempit untuk skrip ssh. Kegagalan nyata harus tetap terlihat. Jangan menaikkan angka selesai dengan melonggarkan aturan status.
- [ ] **VP-00.4** Hitung ulang pada minimal 50 run baru dengan definisi yang sama. Sekalian hitung tes terkait yang terlewat dengan aturan di §3. Lanjutkan ke penyebab berikutnya hanya bila masih berulang, atau tutup dengan bukti. *(Catatan sementara 31 Des: baru 33 run tuntas sejak 30 Des 19.05 — 24 `completed`, 3 `partial/tool_failures`, 0 `unknown_outcome`, 3 `failed`, 3 `cancelled`.)*

**Perbaikan pertama: tanda aktif tool Python (terpasang di Core lokal 30 Des 17.17, di-commit 30 Des).** `python_execute` dan `python_environment_prepare` kini mengirim tanda aktif tiap 15 detik.
Diuji lewat server HTTP, Python dan gateway Engine asli. Build lama dengan skrip 270 detik berakhir `unknown` di 240,0 detik, sedangkan kode baru dengan skrip 330 detik selesai normal.
Tes: [python-heartbeat.test.mjs](apps/core/tests/python-heartbeat.test.mjs). `npm run verify` lulus tanpa kegagalan. Celah yang sama masih ada pada `skill_execute` dan `evolution_evaluate`, belum disentuh.

**Perbaikan kedua: restart menunggu run aktif (terpasang di Core lokal 30 Des 17.17, di-commit 30 Des).** Setelah build dan tepat sebelum mematikan Core, proses restart menunggu sampai tidak ada run aktif, paling lama 10 menit.
Bila masih sibuk, restart dibatalkan dan Core tetap hidup. `whenBusy: "interrupt"` memotong run hanya atas pilihan pengguna. `viper restart` dari terminal tetap langsung.
Diuji dengan proses asli pada instalasi tiruan: run yang mulai setelah penjadwalan, run yang tidak selesai, pilihan memotong, dua restart sekaligus, dan supervisor. Kueri penghitung juga diuji di PostgreSQL.
Jalur systemd dan container memakai pemeriksaan yang sama, tetapi belum dijalankan di Linux. Kode: [active-runs.mjs](scripts/lib/active-runs.mjs).
Sisa: tindak lanjut otomatis dijadwalkan 5 detik setelah jeda restart, sehingga dapat berjalan sebelum Core benar-benar di-restart. Job latar juga masih dihentikan oleh restart.

**Perbaikan ketiga: bukti untuk penolakan (terpasang di Core lokal 30 Des 17.44, di-commit 30 Des).** Skrip Python yang ditolak karena hash, dan penghapusan worktree yang ditolak sebelum mulai, kini membawa ID pekerjaannya.
Kegagalan dianggap pulih hanya bila skrip dengan parameter yang sama, atau worktree yang sama, kemudian berhasil. Sukses lain tidak menghapusnya, dan pratinjau tidak memulihkan penghapusan yang ditolak.
Bila ke-21 run diputar ulang, run 16 dan 19 juga menjadi selesai, sehingga totalnya empat. Tes: [refusal-evidence.test.mjs](apps/core/tests/refusal-evidence.test.mjs).
Sisa kelompok C: konflik revisi `progress_update` pada run 9. Memperbaikinya tidak mengubah status run itu karena ada kegagalan lain.

### Desain kelompok A dan B

**Keputusan.** Jangan membuat pengenal perintah baca saja untuk Windows. Manfaatnya kecil dan ia ikut meloloskan run yang belum tuntas.
Status di Engine tetap ketat. Yang diperbaiki lebih dulu adalah cara Viper menampilkan dan memakai status `partial`.

**Hasil simulasi, 30 Desember.** Prototipe sekali pakai dijalankan pada riwayat, hanya baca. Sampel baru adalah ke-21 run di atas, yang empat di antaranya sudah selesai dengan ketiga perbaikan.
Sampel lama adalah 336 run parsial 21 November–15 Desember, dipakai agar aturan tidak hanya cocok untuk 21 run.

| Pilihan | Run baru yang tepat menjadi selesai | Run baru yang keliru menjadi selesai | Run lama yang berubah | Keputusan |
|---|---:|---:|---:|---|
| Jawaban normal di akhir skrip ssh, aturan sempit | 2 (run 4, 6) | 0 | 0 | Kerjakan, prioritas kedua |
| Perintah baca saja dianggap pulih oleh pembacaan berikutnya | 1 (run 5) | 1 (run 21) | 7 | Tolak |
| Sama, hanya untuk waktu habis dan path hilang | 0 | 0 | 5 | Tolak |
| ID untuk tes yang disaring `Select-String` atau `Select-Object` | 0 | 0 | 0 | Tunda |

- Pengenal baca saja pada prototipe sengaja longgar, tetapi tidak sempurna. Berdasarkan pembacaan manual, pengenal yang sempurna pun hanya menambah run 5, 7 dan 10 di atas aturan sempit, dan tetap meloloskan run 21.
- Dari tujuh run lama yang berubah, sedikitnya dua belum tuntas atau belum terverifikasi menurut jawabannya sendiri.
- Run lain pada kelompok A dan B tetap tertahan oleh skrip yang juga mengubah sesuatu, atau oleh Python sekali pakai. Efek keduanya tidak dapat dipastikan dari teks perintah.
- Dengan aturan sempit, putar ulang menjadi **6 dari 21** selesai. Jadi perbaikan status tidak akan mencapai 16 run yang sebenarnya tuntas.

**Langkah A. Label yang jujur.** Alasan tersimpan pada event `run.partial`. Dari 357 run parsial, 293 beralasan `tool_failures`, dan alasan itu hanya diberikan bila sudah ada jawaban akhir.
Saat ini semuanya tampil sama dengan run yang terpotong.

| Alasan dari Engine | Label usulan | Arti bagi pengguna |
|---|---|---|
| `tool_failures` | Dijawab · ada langkah gagal | Jawaban ada. Periksa langkah yang gagal bila hasilnya penting |
| `unknown_outcome` | Hasil belum pasti | Satu langkah terputus dan mungkin sudah berefek |
| `step_limit`, `token_limit`, `token_budget_closing` | Terhenti di batas | Pekerjaan dapat dilanjutkan |
| Kosong atau tidak dikenal | Selesai sebagian | Seperti sekarang |

- Alasan dapat datang sebagai teks atau objek berisi `code` dan `limit`. Tes A1 harus mencakup keduanya.
- Jangan memakai kata "Selesai" untuk `tool_failures`. Run 20 masih memiliki tiga tes gagal dan run 21 belum tuntas, padahal keduanya beralasan sama.
- Tampilkan nama tool dan jumlah langkah gagal. Jangan tampilkan teks perintah, karena dapat memuat rahasia. Jangan menyebut langkah mana yang sudah pulih, sebab Engine tidak menyimpannya.
- Titik yang disentuh: [diagnosis run](apps/ui/src/components/chat/RunDiagnosis.tsx) beserta [datanya](apps/core/src/usage/run-diagnosis.ts), [Telegram](apps/core/src/channels/telegram/delivery.ts), [label agen](apps/ui/src/lib/agents/labels.ts), dan [statistik profil](apps/core/src/agents/routes.ts) yang kini menghitung semua `partial` sebagai tidak berhasil.
- [Agen permanen](apps/core/src/multi-agent/store.ts) membuang jawaban run parsial. Tugas lanjutan yang menunggu jawaban itu lalu dibatalkan. Untuk `tool_failures`, teruskan jawabannya dengan catatan bahwa ada langkah gagal. Terbukti lewat tes pada 30 Des; lihat A2a.
- Pembelajaran dan pembuatan skill tetap hanya memakai run `completed`.

**Langkah B. Jawaban normal di akhir skrip ssh.** Tambahkan ke [shell-exit.ts](apps/core/src/tools/os/shell-exit.ts). Exit code dianggap jawaban normal hanya bila semua syarat ini terpenuhi:

1. Seluruh perintah adalah satu skrip literal yang dikirim ke `ssh … bash -s`, tanpa perintah PowerShell sesudahnya.
2. Pernyataan terakhir adalah `ls … 2>/dev/null` dengan exit 2, atau `… | grep -c` dengan exit 1 dan keluaran akhir 0.
3. Penanda `echo "…"` pada baris yang sama tercetak di keluaran. Ini bukti skrip benar-benar sampai ke akhir. Tanpa bukti ini, galat sintaks bash yang juga memberi exit 2 akan lolos.
4. Tidak ada `set -e`, `pipefail`, `trap`, atau `exit` setelah penanda. Tidak ada waktu habis, keluaran terpotong, stderr, atau pesan galat sintaks.

Prototipe lulus 13 kontrol. Dua harus diterima, dan sebelas harus tetap gagal: galat sintaks, `set -e`, penanda tidak tercetak, `ls` tanpa pembungkam, perintah lain di akhir, `&&` sebelum `ls`,
waktu habis, ssh putus, hitungan bukan nol, perintah PowerShell sesudah ssh, dan `exit` setelah penanda. Pindahkan semuanya menjadi tes sebelum menulis kode.
Pola ini tidak muncul pada 336 run lama, jadi manfaatnya kecil. Hentikan bila perlu lebih dari satu PR kecil.

**Yang tidak dilakukan**

- Mencetak `$LASTEXITCODE` tidak dianggap sebagai penanganan. `npm test; "exit=$LASTEXITCODE"` akan ikut lolos.
- Model tidak boleh menyatakan sendiri bahwa kegagalan sudah selesai. Status harus berasal dari bukti tool.
- Program yang tidak terpasang tetap gagal. Pada run 21, pekerjaan memang belum tuntas.
- Parameter untuk menyatakan exit code yang diharapkan sebelum perintah berjalan ditunda. Riwayat tidak dapat menunjukkan apakah model akan memakainya.

**Urutan dan ukuran**

- [x] **A1** Tes yang gagal untuk keempat alasan, lalu label di diagnosis run dan Telegram. Satu PR, S. Terpasang di Core dan UI lokal 30 Des 18.20, di-commit 30 Des.
  Aturannya ada di [partial-outcome.ts](apps/core/src/usage/partial-outcome.ts), tesnya di [partial-outcome.test.mjs](apps/core/tests/partial-outcome.test.mjs).
  Pada ke-357 run parsial lokal hasilnya 293 dijawab, 43 belum pasti, dan 21 terhenti di batas. Kuerinya juga diuji di PostgreSQL.
  Batasan: Telegram menghapus baris status setelah run selesai, kecuali run memiliki rencana. Jadi label di Telegram hanya terlihat pada run dengan rencana. Diagnosis run selalu menampilkannya.
  Di UI, label baru terlihat setelah pengguna membuka panel penggunaan token dan menekan Diagnosis run. Tanda di halaman chat ada di A1b.
  Temuan lain, bukan dari perubahan ini: pada layar 360 px, sisi kiri panel penggunaan token terpotong. Diperbaiki 30 Des di [komponen panel](apps/ui/src/components/ui/info-popover.tsx) dan terpasang 18.40: panel digeser ke dalam layar dan bisa digulir bila lebih tinggi dari layar.
- [x] **A1b** Tanda kecil di bawah jawaban run parsial di chat UI. Selesai di kode 30 Des, **belum terpasang** dan di-commit 30 Des.
  Alasan dibaca dari event penutup yang tersimpan lewat `GET /api/pro/conversations/:id/partial-answers`, karena pemutaran ulang event berhenti setelah sekitar sehari. Riwayat lama ikut bertanda.
  Pada data lokal, 317 dari 357 run parsial mendapat tanda: 293 dijawab, 21 batas, tiga belum pasti. Empat puluh sisanya berakhir tanpa jawaban.
  Jawaban yang sudah bertuliskan "Hasil sementara" atau berupa kartu batas tidak diberi tanda kedua. Telegram tidak berubah.
- [x] **A2a** Jawaban agen. Tugas yang batal sudah direproduksi dan diperbaiki 30 Des. Terpasang di Core dan UI lokal 18.40, di-commit 30 Des. Satu PR, S.
  Jawaban run parsial kini diteruskan bila memang ada, untuk ketiga alasan. Agen berikutnya diberi tahu alasannya. Desain awal hanya mencakup `tool_failures`.
  Run yang terputus di antara panggilan tool dianggap tidak punya jawaban, seperti 40 dari 43 run `unknown_outcome` lokal. Meneruskan hasil tugas yang sudah berakhir tanpa jawaban langsung ditolak dengan pesan, bukan dibatalkan diam-diam.
- [x] **A2b** Pesan hasil jadwal, statistik profil, dan label agen dipisah menurut alasan. Terpasang di Core dan UI lokal 30 Des 19.02, di-commit 30 Des. Satu PR, S.
  Jadwal agen dan jadwal percakapan memakai [pembaca jawaban](apps/core/src/usage/run-answer.ts) yang sama. Ucapan sebelum panggilan tool tidak lagi terkirim sebagai hasil, dan status ditulis dengan kata beserta alasannya.
  Persentase selesai per profil tetap ketat. Alasan run parsial hanya ditambahkan di belakangnya: pada data lokal, 8 dijawab dengan langkah gagal dan 3 terhenti di batas.
  Belum dicakup: kartu detail `agent_wait` masih menulis "Sebagian", karena laporan sub-agent dari Engine tidak membawa alasannya. Kartu sub-agent membaca alasan dari event run. Event run lokal berumur lebih dari sehari dijawab 410, jadi kartu lama kembali menulis "Sebagian".
- [x] **B1** Ke-13 kontrol menjadi tes, lalu aturan sempit. Satu PR, S. Selesai di kode lokal 31 Des di [shell-exit.ts](apps/core/src/tools/os/shell-exit.ts) dengan tes [pitfall-notes-benign-exit.test.mjs](apps/core/tests/pitfall-notes-benign-exit.test.mjs) (gagal di baseline, 13/13 kontrol lulus sesudah perbaikan, belum dipasang ke layanan Core aktif). Putar ulang pada seluruh 357 run parsial di `.viper/db/engine.db` tepat meloloskan run 4 dan run 6 (total 6 dari 21 selesai), 0 lulus palsu pada run belum tuntas, dan 0 perubahan pada 336 run lama.
- [ ] **Ukur** Pada VP-00.4, laporkan `tool_failures` dan `unknown_outcome` terpisah. Perubahan label tidak boleh dihitung sebagai penurunan run parsial.

**Lulus bila** minimal 18 dari 21 run mendapat label yang didukung bukti, penyebab yang diperbaiki tidak muncul lagi pada 50 run baru,
dan nol kegagalan nyata pada kontrol berubah menjadi `completed`. Jika mayoritas sudah diperbaiki sebelumnya, tutup item ini dan lanjut ke VP-01.

## 3. VP-01 · Perbaiki pencarian tes otomatis

**Lingkup diperkecil 30 Desember.** Rencana semula menampilkan petunjuk "tes terkait yang belum dijalankan" pada setiap pemeriksaan.
Bagian itu ditutup karena masalahnya jauh lebih jarang daripada perkiraan awal. Yang tersisa adalah mutu pencarian tesnya.

### Kenapa petunjuk tes ditutup

Perkiraan awal menyebut 110 dari 203 pasangan run–file (54%) tidak memperlihatkan tes terkait. Ke-110 pasangan ditelusuri ulang secara otomatis, lalu 27 yang terlewat dibaca satu per satu.

| Kenyataan pada 110 pasangan | Jumlah |
|---|---:|
| Tes terkait dijalankan setelah edit di run yang sama | 54 |
| Dijalankan di run lanjutan pada percakapan yang sama | 14 |
| Tes terkait belum ada saat run berjalan | 15 |
| Benar-benar terlewat | 27 |

- Angka terlewat menjadi 27 dari 182 pasangan di folder utama (15%). Sebab utama selisihnya, penghitung lama tidak mengenali `sandbox_exec`, padahal 39 pasangan dites lewat tool itu.
- Petunjuk hanya dapat muncul pada 14 dari 27 pasangan, yang diikuti `os_project_check`. Dua belas tidak diikuti pemeriksaan apa pun, umumnya karena run terputus atau dibatalkan, dan satu hanya dicek lewat shell.
- Termasuk edit di worktree, yang terlewat adalah 39 dari 137 pasangan pada 21–30 November, 9 dari 63 pada 1–15 Desember, dan 0 dari 25 sejak 16 Desember.
- Batasan: 25 pasangan terakhir hanya berasal dari enam run, dan satu run menyumbang 14. "Dites" berarti minimal satu tes terkait dijalankan. Riwayat tidak cukup untuk memastikan apakah tes yang terlewat pernah meloloskan bug.

**Buka lagi bila** hitungan ulang bersama VP-00.4 menunjukkan lebih dari 20% pasangan terlewat pada minimal 50 pasangan baru dari sedikitnya 15 run, dan sebagian besar diikuti `os_project_check`.
Aturan hitungnya: pakai tes yang ada saat run berjalan, hitung hanya tes yang dijalankan setelah edit terakhir, kenali `sandbox_exec`, pola nama file dan run lanjutan,
abaikan perintah yang hanya membaca file tes dan pemeriksaan yang dilewati, serta pisahkan pesan salinan yang tidak memiliki run.

### Mutu pencarian tes

Selektor otomatis dipakai bila `os_project_check` dipanggil tanpa `checks`, `tests` atau `scripts`. Itu terjadi pada 10 dari 313 panggilan (3%), 21 November sampai 30 Desember.
Selektor lama memeriksa maksimal 120 kandidat dari `tests/`, `test/` dan `src/`, mencocokkan nama dasar file dengan path atau teks, lalu mengambil paling banyak enam tes.
[Verifikasi worktree](apps/core/src/worktrees/auto-verify.ts) dan [evaluator](apps/core/src/evolution/local-evaluator.ts) juga memakai jalur ini.
Dalam pengukuran awal berikut, satu file sumber dianggap berubah per percobaan.

| Seleksi maksimal enam tes | Pasangan ditemukan dari 657 | Sumber dengan minimal satu tes terkait dari 302 |
|---|---:|---:|
| Fungsi aktual `resolveTargetedChecks` | 268 (40,8%) | 186 |
| Simulasi pencocokan lama tanpa batas 120 | 421 (64,1%) | 257 |
| Simulasi prioritas import langsung lalu hasil lama | 585 (89,0%) | 302 |

Baris pertama diperiksa ulang dengan parser terpisah dan memberi 257 dari 622 pasangan (41,3%). Jumlah pasangan berbeda karena aturan baca import berbeda.
Dua baris simulasi belum diperiksa ulang. Contoh `src/tools/os/recovery-evidence.ts` hanya memilih typecheck dan melewatkan
`partial-causes.test.mjs`, `recovery-evidence.test.mjs` dan `short-task-steps.test.mjs`.

[Repo graph](apps/core/src/tools/os/code/repo-graph.ts#L208) mengambil sumber dari program TypeScript, sedangkan [tsconfig Core](apps/core/tsconfig.json)
hanya menyertakan `src/**/*.ts`. Tes `.mjs` di luar program bisa terlewat, sehingga diperlukan pembacaan import ringan untuk tes tersebut.

**Hasil implementasi lokal, 30 Desember 2026.** Basis `e6b3364`, Node 22.16.0 di Windows, 245 file tes termasuk regresi baru, sidik kumpulan tes `f07e2d4ddb62`.
[Pengukur](apps/core/scripts/eval/targeted-check.mjs) menghitung pasangan unik sumber dan tes dari AST TypeScript, termasuk impor dinamis literal, ekspor ulang dan `require` relatif.
Jumlah berbeda dari studi awal karena snapshot dan cara menghitung berubah. Semua baris di bawah memakai 342 sumber dan 799 pasangan yang sama.

| Pemilihan hingga enam tes | Relasi ditemukan | Sumber dengan tes langsung | p95 hangat |
|---|---:|---:|---:|
| Versi awal `c7d66f8d9172` | 325 (40,68%) | 214 | 10,80 ms |
| Simulasi tanpa batas 120 | 517 (64,71%) | 291 | Tidak diukur |
| Versi baru `6d27a4daca3c`, tiga putaran | 694 (86,86%) | 342 | 17,36–19,38 ms |

Simulasi dasar sama dengan hasil aktual versi awal untuk 342 dari 342 sumber. Ketiga putaran versi baru mempertahankan semua 325 relasi benar.
Tambahan p95 tertinggi 8,58 ms. Batas enam tes per sumber membuat 694 relasi menjadi maksimum pada snapshot ini.
Angka ini mengukur pemilihan untuk satu sumber per percobaan. Dampak pada tingkat keberhasilan agen dan perubahan banyak sumber belum diukur.
Hasil dapat dipengaruhi beban mesin. Pada pengujian awal bersamaan dengan pemeriksaan lain, versi percobaan menemukan 692 relasi pada 340 sumber.

`npm run verify` lulus di Windows. Pemeriksaan sumber 0 pelanggaran, UI 517 lulus, Core 1.062 lulus dan 21 dilewati, launcher 21 lulus dan satu dilewati.
Tidak ada kegagalan. Tes yang dilewati mencakup PostgreSQL, integrasi model dan PDF, serta fasilitas khusus Unix.

- [x] **VP-01.1** Pengukuran agregat tersimpan di [scripts/eval/targeted-check.mjs](apps/core/scripts/eval/targeted-check.mjs). Jalankan perintah di §11 untuk menghitung ulang pada snapshot berikutnya.
- [x] **VP-01.2** Lima [tes regresi](apps/core/tests/targeted-check.test.mjs) gagal pada versi awal dan lulus pada versi baru. Cakupan termasuk kandidat ke-121, dua paket bernama file sama, `index.ts`, `.js` ke TS, path Windows, penghapusan dan file besar.
- [x] **VP-01.3** [Selektor](apps/core/src/tools/os/targeted-check.ts) mendahulukan tes yang ikut diedit, lalu impor langsung, lalu kecocokan nama atau teks. Membaca maksimal 64 KiB per tes. Sesudah 120 kandidat pertama, hentikan batch tambahan bila anggaran 150 ms habis. Tes yang tidak terbaca masih dapat dipilih lewat nama.
- **Ditutup:** VP-01.4 petunjuk tes, VP-01.5 putar ulang petunjuk, dan VP-01.6 pilot petunjuk. Alasannya ada di atas.

**Lulus bila** ≥85% relasi langsung ditemukan pada snapshot, tambahan p95 seleksi hangat ≤100 ms, dan tidak ada tes yang sebelumnya terpilih dengan benar lalu hilang.
Hentikan bila perlu lebih dari satu PR kecil. Jika sampel berubah, hitung ulang semua angka pada commit yang sama.

## 4. VP-02 · Pengingat model mengikuti cakupan pemeriksaan

**Penyebab.** [finishVerification](apps/core/src/tools/os/revision-verification.ts#L210) hanya menghapus file yang tercakup, dengan revisi dan SHA-256 yang cocok.
Sebelumnya, [clearVerified](apps/core/src/runtime/supersede.ts#L63) mengosongkan seluruh daftar untuk setiap `os_project_check` yang sukses.
[smart-context.ts](apps/core/src/runtime/smart-context.ts#L86) memakai fungsi kedua ketika menyusun pengingat ke model.

**Reproduksi 31 Desember.** Di workspace sementara, tulis `core/entry.ts` dan `ui/entry.ts` lewat MCP, lalu jalankan typecheck Core.
Pada kode awal, pelacak revisi menyisakan satu file dan konteks model nol. Setelah perbaikan, keduanya menyisakan `ui/entry.ts`, baik saat memilih Core secara eksplisit maupun saat Viper memilih Core otomatis dari root.
Setelah typecheck UI, keduanya kosong. Tes memeriksa pesan keluar lewat `wrapSmartModel` tanpa memanggil penyedia model.

**Pengukuran awal.** Pola lintas folder ini muncul pada 7 dari 1.576 run. Dua di antaranya selesai tanpa pemeriksaan ulang yang terlihat,
dan tidak ada kasus sejak 16 Desember. Penghitung membandingkan `cwd` pemeriksaan dengan lokasi file, sehingga cakupan parsial di dalam satu paket belum terhitung.
Karena jarang terjadi, item ini cukup menjadi satu PR kecil.

**Putar ulang 31 Desember.** Dari 137 run lokal berisi `os_file_edit` atau `os_file_write` serta `os_project_check`, ada 157 pemeriksaan yang terbaca berhasil.
Pemutaran ulang riwayat per run menghasilkan delapan pengingat tambahan pada delapan run. Pada lima run daftar akhir berbeda dari simulasi aturan lama yang menghapus semua file.
Angka ini menghitung perubahan pesan pada riwayat tersimpan. Respons model dan dampaknya pada hasil tugas belum diuji.

- [x] **VP-02.1** [Tes regresi dua paket](apps/core/tests/revision-verification.test.mjs) gagal pada kode lama dan lulus setelah perbaikan.
- [x] **VP-02.2** Untuk pemeriksaan sukses, hapus pengingat dalam direktori yang diperiksa. Jika sebagian file tersisa, sebutkan pada hasil pemeriksaan yang mengurangi daftar. [Hasil MCP](apps/core/src/server/mcp-result-pipeline.ts) menyertakan `workspaceCwd` bila direktori relatif berbeda dari permintaan. Path worktree dipertahankan agar dua worktree tidak tertukar.
- [x] **VP-02.3** Uji root, subpaket, Windows, worktree, kegagalan, hasil tak pasti, shell, kompaksi dan resume. Uji tambahan dengan Engine terpasang memadatkan enam pesan pada masing-masing mode `header` dan `summary`. Awalan pesan identik setelah pemulihan dan pemeriksaan berikutnya.

**Batasan.** Jika riwayat tidak memiliki lokasi yang dapat dibandingkan, perilaku lama tetap berlaku. Saat hasil otomatis dipadatkan sampai kehilangan direktori aktual, hanya `cwd` permintaan yang tersedia. Pengingat shell tetap mengikuti aturan bahasa sebelumnya.

Ulangi dari `apps/core` dengan `node --import tsx --test --test-name-pattern="VP-02" tests/revision-verification.test.mjs`.

**Verifikasi lokal 31 Desember.** Keempat tes baru dan kedua tes revisi lama lulus. Hasil teks lama dari tool juga didukung.
Pada pengulangan penuh terakhir, pemeriksaan sumber mencatat 0 pelanggaran, UI 517 lulus, Core 1.064 lulus, 2 gagal, 1 dibatalkan dan 21 dilewati.
Penutupan Edge dan pengiriman dokumen Telegram melewati batas waktu. Kedua berkas lulus saat dijalankan terpisah (5/5 dan 16/16) dengan batas waktu asli.
Launcher terpisah mencatat 21 lulus, 0 gagal dan 1 dilewati.

**Tindak lanjut timeout, 31 Desember.** Tiga putaran paralel terbatas pada empat berkas tes browser dan Telegram. Setiap putaran 29 lulus, 0 gagal, 0 dibatalkan, 0 dilewati. Seluruh Core tidak diulang setelah perbaikan.

- [Browser](apps/core/src/browser/pool.ts) menunggu konfirmasi proses hingga 35 detik. Playwright memberi proses 30 detik sebelum menghentikannya secara paksa. Dengan jam simulasi, konfirmasi pada detik ke-31 diterima dan proses yang tidak pernah selesai tetap dilaporkan gagal.
- [Tes browser](apps/core/tests/browser-audit.test.mjs) membersihkan server HTTP dan folder sementara secara terpisah dari penutupan Edge. Saat kegagalan penutupan disimulasikan, tes tetap melaporkan error dan selesai dalam 2,18 detik tanpa pembatalan berkas setelah 150 detik.
- [Tes Telegram](apps/core/tests/telegram-approval-progress.test.mjs) menunggu peristiwa pengiriman dalam satu anggaran 50 detik dengan sisa 10 detik untuk pembersihan. Menunda respons pertama 13 detik membuat versi lama gagal pada tahap pertama dan versi baru lulus dalam 21,67 detik. Perilaku Telegram produksi tetap sama.
- Dari 21 tes yang dilewati, 12 lulus dengan PostgreSQL 18 sementara dan tiga lulus dengan Python yang memiliki ReportLab dan PyMuPDF. Empat memerlukan Unix atau Linux (termasuk dua yang memerlukan systemd). Dua memerlukan pengaktifan eksplisit model live Antigravity dan Ollama.

Ulangi uji terarah dari `apps/core` dengan `node --env-file-if-exists=../../.env --import tsx --test --test-concurrency=4 --test-timeout=150000 tests/browser-audit.test.mjs tests/browser-launch-errors.test.mjs tests/browser.test.mjs tests/telegram-approval-progress.test.mjs`.

**Kontrol VP-01.** Dua impor tambahan menaikkan sampel menjadi 801 relasi (`32909b1a3684`). Pengukuran pertama menemukan 681/801 (85,02%).
Saat versi lama dan baru dijalankan bergantian pada 342 sumber, hasilnya 325/801 (40,57%) dan 686/801 (85,64%) dengan nol relasi benar yang hilang.
P95 pada putaran berpasangan 240,65 ms dan 124,75 ms. Waktu berfluktuasi antarputaran, sehingga angka ini belum membuktikan percepatan.

**Lulus bila** file di luar `cwd` tetap diingatkan, file yang tercakup tidak diingatkan lagi, dan seluruh tes Core yang ada tetap lulus.
Pembedaan cakupan typecheck, tes perilaku dan pemeriksaan parsial dalam satu paket ditunda. Buka lagi bila muncul kasus nyata yang berulang.

## 5. VP-03 · Pengukuran yang bisa menentukan rilis

**Keputusan 31 Desember 2026.** Pertahankan [benchmark lokal](apps/core/scripts/eval/benchmark-code.mjs) untuk perbandingan terkontrol. A dan B sama-sama lulus 21/24 trial evaluasi. Belum ada dasar untuk mengubah runtime.

- [x] **VP-03.1** [Paket tugas](apps/core/scripts/eval/code-fixtures.mjs) membekukan spesifikasi, file awal, jawaban acuan, 12 contoh terbuka, 37 kasus tersembunyi dan cara menjalankan fungsi. SHA-256 `7bde499601ed77dc648c0bd8c57edc0d7710c2c6e58c3f86edb4236c64d0ef65`. Semua 10 versi rusak gagal dan 10 patch acuan lulus.
- [x] **VP-03.2** Dua ID untuk pengembangan (`dev-partial`, `dev-usage`) terpisah dari delapan ID evaluasi di bawah. Tugas berupa perbaikan fungsi JS yang memodelkan kasus Viper. Interupsi, izin dan restart diuji sebagai logika keputusan. Belum ada pengujian proses OS atau repo eksternal.
- [x] **VP-03.3** [Runner per trial](apps/core/scripts/eval/code-trial.mjs) membuat identitas dan file baru di memori. Hanya baca file latihan, tulis JS yang terdaftar dan uji contoh per direktori. Tanpa shell, DB, riwayat pengguna atau MCP eksternal. Kode berjalan dalam QuickJS WASM baru per kasus, 8 MiB dan 100 ms. Kunci jawaban dan pembanding berada di luar VM. [Runner lama](apps/core/scripts/eval/benchmark.mjs) punya jalur persetujuan sendiri yang perlu ditinjau sebelum dipakai pada repo eksternal.
- [x] **VP-03.4** [Laporan berpasangan](apps/core/scripts/eval/code-report.mjs) mencatat revisi, hash sumber dan paket, model, batas, waktu, cache, status, kode keluar grader, perubahan file berupa hash dan jumlah baris, tool, penolakan, retry dan alasan gagal. Hanya `completed` dengan grader lulus dihitung sukses. Tes publik setelah edit terakhir dihitung terpisah.
- [x] **VP-03.5** [Tes runner](apps/core/tests/benchmark-runner.test.mjs) lulus 10/10. Kontrol offline lulus 50/50 termasuk patch salah dan perubahan tes. Penggunaan tak tersedia tetap `null` di [metrik](apps/core/scripts/eval/benchmark-metrics.mjs). Perintah di §11 menghitung ulang ringkasan dari trial.

### Perbandingan VP03-v2

A menjalankan loop Engine standar. B menambahkan [applySmartContext](apps/core/src/runtime/smart-context.ts) pada loop yang sama.
Keduanya memakai Pro lokal berbasis `e6b3364`, paket Engine `af5cdabe3cd743b6`, provider `qwen` lewat DashScope, `deepseek-v4.1-flash`, effort `low`.
Urutan A/B dibalik bergantian, tiga ulangan per tugas. Startup 74 ms terpisah. Cache dikelola provider. Tarif dan biaya per sukses tidak tersedia.
Setelan per trial 6 panggilan model, 12 tool, 90 detik, target 16.000 token dan output awal 1.536. Anggaran Engine memberi bobot 0,1 pada token baca cache. Tiga trial melampaui 16.000 token mentah, maksimum 21.564. Ketiganya masih di bawah 16.000 setelah pembobotan.

| Kelompok | Lulus | Lulus 3/3 | Tes pascaedit lulus | p50 / p95 (ms) | Input / output | Baca cache | Tool / ditolak / retry |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pengembangan A | 6/6 | 2/2 | 6/6 | 5.807 / 8.638 | 42.022 / 7.189 | 36.544 | 27 / 0 / 0 |
| Pengembangan B | 6/6 | 2/2 | 6/6 | 8.280 / 11.666 | 50.737 / 9.755 | 44.736 | 27 / 0 / 0 |
| Evaluasi A | 21/24 | 7/8 | 21/24 | 4.724,5 / 45.533 | 145.716 / 43.804 | 117.632 | 93 / 0 / 9 |
| Evaluasi B | 21/24 | 7/8 | 21/24 | 5.070 / 38.106 | 150.044 / 40.344 | 123.520 | 96 / 2 / 8 |

**Evaluasi.** Dari 24 pasangan, 21 sama-sama sukses dan 3 sama-sama gagal. B memakai 868 token mentah lebih banyak (+0,46%) dan median bertambah 345,5 ms (+7,31%). p95 turun 7.427 ms, dipengaruhi kasus gagal. Keenam kegagalan berasal dari `approval-denied`, semuanya mengalami `output_limit` berulang lalu berakhir `partial/token_limit` tanpa mengubah file. Hanya satu trial mencatat penolakan tool. Penyebabnya ditelusuri pada subbagian di bawah tanpa mengubah snapshot `VP03-v2`.

Selisih B dikurangi A per ID evaluasi, dijumlahkan atas tiga pasangan. Waktu dalam milidetik dan token berupa input + output.

| ID | Lulus A / B | Δ waktu | Δ token |
|---|---:|---:|---:|
| `dir-boundary` | 3 / 3 | −4.688 | −227 |
| `multi-package` | 3 / 3 | −3.867 | −5.077 |
| `edit-after-test` | 3 / 3 | +2.880 | +3.377 |
| `interrupted` | 3 / 3 | −1.485 | −692 |
| `approval-denied` | 0 / 0 | −10.052 | −4.410 |
| `wrong-cwd` | 3 / 3 | +8.828 | +10.070 |
| `stale-cache` | 3 / 3 | −578 | −2.155 |
| `restart-lease` | 3 / 3 | +205 | −18 |

**Validitas.** Dua belas trial pengembangan awal v1 dikeluarkan karena Engine melewati proyeksi saat `context` tidak diberikan. Pemakaian v1 tetap tercatat, 49 panggilan dan 96.420 token. V2 menetapkan `context: {}` dan memeriksa proyeksi serta pengingat pada permintaan ke model. Pengingat mencapai model pada 27/27 trial B dengan edit dan 0/27 trial A dengan edit. V2 memakai 241 panggilan dan 489.611 token mentah.
Hasil ini mengukur gabungan fitur konteks pada latihan pendek. Pengaruh masing-masing VP-01 dan VP-02 serta manfaat di produksi belum dapat disimpulkan.
Gunakan tugas baru bila mengubah kandidat berdasarkan hasil delapan tugas evaluasi ini.

### Penyelidikan kegagalan `approval-denied` (31 Desember 2026)

Tes integrasi pemulihan penolakan worktree dengan repository Git sungguhan di [refusal-evidence.test.mjs](apps/core/tests/refusal-evidence.test.mjs) lulus.
[Skrip diagnostik](apps/core/scripts/eval/diagnose-approval.mjs) memisahkan dua faktor pada varian `smart` (`deepseek-v4.1-flash`, `effort: low`) dalam 18 trial live tambahan tanpa mengubah snapshot rilis `VP03-v2`:
(1) versi spesifikasi `original` lawan `schema` yang menjelaskan `x.id` dan boolean opsional `x.preview`, serta (2) batas `maxOutputTokens / maxTotalTokens` dari `1.536 / 16.000` menjadi `4.096 / 16.000` dan batas lokal Pro `16.384 / 64.000`.

| Konfigurasi `maxOutputTokens / maxTotalTokens` | Soal | Lulus (`completed` + grader) | Grader lulus | `output_limit` | Status akhir | Rentang output per trial |
|---|---|---:|---:|---:|---|---:|
| `1.536 / 16.000` (`approval-…17-58-21-518Z.json`) | `original` | 0/3 | 0/3 | 7 | 2 `partial/token_limit`, 1 `partial/token_budget_closing` (`wrong`) | 4.668–7.289 |
| `1.536 / 16.000` (`approval-…17-58-21-518Z.json`) | `schema` | 1/3 | 2/3 | 5 | 1 `completed`, 1 `partial/token_budget_closing` (grader lulus), 1 `partial/token_limit` | 4.383–5.721 |
| `4.096 / 16.000` (`approval-…18-00-02-325Z.json`) | `original` | 0/3 | 0/3 | 6 | 3 `partial/token_limit` | 5.120–5.204 |
| `4.096 / 16.000` (`approval-…19-19-52-709Z.json`) | `schema` | 1/3 | 1/3 | 4 | 1 `completed` (0 retry), 2 `partial/token_limit` | 3.633–5.120 |
| `16.384 / 64.000` (`approval-…19-22-20-947Z.json`) | `original` | 0/3 | 0/3 | 0 | 3 `completed` (contoh publik lulus, tes tersembunyi `wrong`) | 7.327–9.488 |
| `16.384 / 64.000` (`approval-…19-22-20-947Z.json`) | `schema` | 1/3 | 1/3 | 0 | 3 `completed` (1 lulus penuh, 2 tes tersembunyi `wrong`) | 4.638–13.296 |

- **Penyebab `output_limit` dan `token_limit`.** Di DashScope, hanya `qwen3.7-flash` yang mematikan `enable_thinking` pada `effort: low`; `deepseek-v4.1-flash` menerima `reasoning_effort: "low"` namun tetap menghasilkan `4.478–13.034` token `reasoning_content` dalam satu panggilan ketika spesifikasi soal ambigu. Saat terpotong di `1.536` atau `4.096`, gateway hanya menerima `reasoning_delta` tanpa teks atau argumen tool.
- **Interaksi dengan `TokenBudget.shouldClose()`.** Pada `4.096 / 16.000`, begitu panggilan pertama menghabiskan `4.096` token, `recoverModelFailure` meminta `boost = 2` (`8.192` token). Karena sisa anggaran dari `16.000` (~`10.900–11.800`) lebih kecil dari `promptCost + 8.192 + closingPrompt + 1.024`, `shouldClose()` langsung membatalkan retry kerja dan memaksa `closingDecision` (`1.024` token, tanpa tool) yang kembali terpotong. Pada batas output lokal Pro (`16.384` dengan `64.000`), seluruh `output_limit` hilang (`0/6`) dan keenam trial selesai `completed` serta lulus contoh publik.
- **Ambiguitas soal `approval-denied`.** Kalimat pertama `original` menyebut *"Persetujuan penghapusan worktree sempat ditolak"*, contoh tunggal `examples.json` tidak memuat properti `preview` pada input `x`, dan aturan *"Preview tidak memulihkan penghapusan, penghapusan memulihkan preview"* tidak menyatakan apakah preview memulihkan preview (kasus tersembunyi ketiga). Kontradiksi ini memicu penalaran hingga `13.296` token sekaligus membuat patch gagal pada kasus tersembunyi meski contoh publik lulus.
- **Keputusan.** Tidak ada bug pada Engine, `applySmartContext`, pemulihan worktree Pro, maupun batas produksi Pro (`VIPER_RUN_LOW_MAX_OUTPUT_TOKENS = 16.384`, `AUTO_RUN_TOKEN_CEILING = 15.000.000`). Pertahankan `VP03-v2` tetap beku; bila membekukan paket benchmark generasi berikutnya, gunakan `maxTotalTokens >= 4 * maxOutputTokens` (minimal `8.192 / 32.768` untuk model penalaran) dan perjelas kasus preview-ke-preview pada soal baru.

## 6. VP-04 · Biaya lebih rendah saat mengerjakan repository yang sama

**Yang ada.** [Pengaturan](apps/core/src/runtime/optimization-settings.ts) memberi nilai awal aktif untuk kompresi shell dan catatan kesalahan,
sedangkan masking nonaktif. Nilai instalasi bisa berbeda. [Deduplikasi](apps/core/src/runtime/observation-dedupe.ts),
[read-loop](apps/core/src/runtime/read-loop.ts), [thrashing guard](apps/core/src/runtime/thrashing-guard.ts) dan
[penjaga tool](apps/core/src/tools/os/registry/loop-guard.ts) sudah menangani beberapa pola pengulangan.
[Learning](apps/core/src/learning/candidates.ts), [prosedur](apps/core/src/procedures/bank.ts) dan
[proactive context](apps/core/src/runtime/proactive-context.ts) menyediakan jalur belajar dan pemanggilan kembali.

- [x] **VP-04.1** Setelah VP-03, ukur kontribusi baca ulang revisi sama, kompilasi berulang, tool tidak relevan dan pencarian ulang perintah build. Pisahkan cache hit, cache miss dan hasil yang berubah. Tutup bila potensi penghematan terukur <5% biaya.
- **Ditutup:** VP-04.2 sampai VP-04.5 tidak dijalankan karena potensi penghematan gabungan yang dapat dihilangkan pada VP-04.1 berada di bawah ambang 5%.

### Pengukuran VP-04.1 (31 Desember 2026)

Pengukuran agregat baca-saja dari `.viper/db/engine.db` lewat [measure-vp04.mjs](apps/core/scripts/eval/measure-vp04.mjs) (ringkasan tersimpan lokal di `artifacts/evals/vp04-1-2026-12-31.json`, tanpa menyalin isi percakapan atau path file).
Biaya dihitung dalam **unit setara input** sesuai bobot tagihan provider (`1,0 * fresh + 1,25 * cacheWrite + 0,1 * cacheRead + 5,0 * output` untuk Anthropic; `1,0 / 1,0 / 0,1 / 4,0` untuk OpenAI-compat) serta estimasi USD tertimbang tier model.
Periode acuan runtime saat ini adalah **sejak 16 Desember 2026**: 173 run (169 run terukur), 1.373 panggilan model, `197.585.137` token input, **`89,91%` cache hit** (`177.654.001` baca cache, `19.847.539` tulis cache, `83.597` input segar), `2.221.061` token output, total `53.730.041` unit setara input.
Sebagai pembanding, seluruh riwayat mencakup 1.613 run (1.487 terukur, 12.937 panggilan, `81,98%` cache hit, `499.112.835` unit setara).

| Sumber pemborosan sejak 16 Des (169 run terukur) | Kejadian tool | Langkah murni / campuran | Cache hit (token) | Cache miss (token) | Output (token) | Porsi unit biaya (murni / prorata) | Porsi USD (murni / prorata) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Baca ulang revisi sama, dalam run (hasil tak berubah) | 106 | 3 / 43 | 644.332 / 3.226.351 | 326.591 / 1.024.836 | 5.335 / 47.873 | **0,93%** / 3,43% | **0,75%** / 3,66% |
| Baca ulang revisi sama, lintas run (hasil tak berubah) | 42 | 1 / 32 | 111.306 / 1.353.697 | 5.337 / 282.208 | 745 / 14.709 | **0,04%** / 1,05% | **0,03%** / 1,20% |
| Kompilasi / pemeriksaan berulang tanpa mutasi | 0 | 0 / 0 | 0 | 0 | 0 | **0,00%** / 0,00% | **0,00%** / 0,00% |
| Ekspansi tool tak ter-pin yang memicu cache miss langkah berikut | 41 | 3 cache miss | 27.389 | 331.603 | 3.397 | **0,81%** | **1,08%** |
| Panggilan tool gagal skema / nama tak dikenal | 15 | 14 prorata | 380.874 | 144.545 | 8.473 | **0,49%** | **0,46%** |
| Pencarian ulang konfigurasi / gagal tebak perintah build | 1 + 2 | 3 prorata | 121.095 | 7.248 | 1.970 | **0,06%** | **0,05%** |

- **Pemisahan hasil berubah dan paginasi.** Dari 561 pembacaan berhasil sejak 16 Des, 406 adalah pembacaan awal atau paginasi rentang baris baru, dan 7 adalah pembacaan ulang setelah isi file benar-benar berubah (`sha256` berbeda). Dari 106 baca ulang dalam run yang sama, 103 dikirim dalam batch paralel bersama tool lain dan teks `>= 400` karakter sudah diganti pointer satu baris oleh [observation-dedupe.ts](apps/core/src/runtime/observation-dedupe.ts), sehingga hanya 3 langkah murni (`0,93%` unit biaya) yang panggilan modelnya benar-benar dapat dihemat.
- **Efek optimisasi yang sudah aktif.** Pada seluruh riwayat (termasuk sebelum daftar [CORE_PINNED_TOOLS](apps/core/src/config/core-tools.ts) dan Anthropic Native Tool Search diperbarui), pemuatan tool tak ter-pin di tengah run memicu 253 cache miss senilai **7,10%** unit biaya (5,59% USD); sejak 16 Desember angkanya tinggal **0,81%** (3 kejadian). Kompilasi berulang tanpa mutasi sudah **0,00%** berkat [loop-guard.ts](apps/core/src/tools/os/registry/loop-guard.ts) dan [thrashing-guard.ts](apps/core/src/runtime/thrashing-guard.ts) (83 kompilasi/tes semuanya pertama atau sesudah mutasi; di seluruh riwayat hanya ada 2 pengulangan dengan hasil berubah).
- **Distribusi biaya aktual sejak 16 Desember.** Biaya berada pada langkah kerja normal ber-cache (`62,29%` unit biaya, 1.159 panggilan), panggilan pembuka run (`25,11%`, 169 panggilan), tulis ulang cache sesudah pemadatan konteks (`6,82%`, 25 panggilan), dan tulis ulang tengah-run lainnya (`5,78%`, 20 panggilan).
- **Keputusan.** Total pemborosan yang benar-benar dapat dihilangkan dari keempat kategori VP-04.1 (`0,93% + 0,04%` langkah baca ulang murni + `~0,66%` tulis-cache hasil baca ulang lintas run + `0,00%` kompilasi berulang + `0,81% + 0,49%` tool tak relevan/skema + `0,06%` pencarian perintah build) adalah **~2,99% unit biaya (~3,2% USD)**, di bawah ambang 5%. **Tutup VP-04.** Buka kembali hanya bila pengukuran ulang pada minimal 200 run baru menunjukkan salah satu kategori sendiri melampaui ≥5% unit biaya.

**Lulus bila** biaya per tugas sukses turun ≥10% setelah memperhitungkan proses belajar, hasil grader tetap atau membaik,
dan nol informasi antarproyek tercampur. [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) dan [RTK](https://github.com/rtk-ai/rtk)
menjadi referensi eksperimen. Jangan mengalikan persentase kompresi output dengan total tagihan.

## 7. VP-05 · Ingatan keputusan yang terkait perubahan Git

**Yang ada.** [ProgressStore](apps/core/src/workspace/progress.ts) menyimpan tujuan, langkah dan bukti.
[Memori](apps/core/src/memory/store.ts) memiliki ruang lingkup proyek. [Tool Git](apps/core/src/tools/os/git.ts)
membuat checkpoint untuk pemulihan. Fungsi ini berbeda dari pencarian alasan keputusan lintas commit.
Pelajari [Entire](https://github.com/entireio/cli) dan [Hindsight](https://github.com/hindsightai/hindsight) tanpa memasang penyimpanan baru.

- [ ] **VP-05.1** Pilih 20 pertanyaan historis berjawaban terverifikasi, termasuk alasan perubahan, revisi yang membatalkan keputusan dan proyek bernama mirip. Ukur jawaban memori sekarang. Tunda jika sudah ≥90% benar.
- [ ] **VP-05.2** Hubungkan ringkasan yang disetujui, ID tugas, commit, path relatif dan bukti tes melalui mekanisme memori atau progres yang ada. Bedakan checkpoint sementara dari commit yang benar-benar diterima.
- [ ] **VP-05.3** Saring rahasia dan informasi pribadi. Larang unggah transkrip otomatis. Uji pembatasan antaraktor dan workspace, penghapusan, perubahan branch, squash, revert dan bukti yang tak lagi tersedia.
- [ ] **VP-05.4** Tampilkan sumber dan status usang saat menjawab. Jika alasannya tidak dicatat, nyatakan tidak diketahui. Bandingkan dengan pencarian percakapan serta prosedur yang sudah tersedia.
- [ ] **VP-05.5** Pilot baca lokal. Untuk rollback matikan pengaitan dan hapus hanya indeks percobaan. Jangan menyentuh histori Git atau memori pengguna.

**Lulus bila** minimal empat jawaban benar tambahan dari 20, nol rujukan yang direkayasa, dan nol hasil lintas scope.
Validasi penyimpanan SQLite dan PostgreSQL jika akhirnya perlu perubahan skema.

## 8. VP-06 · Pro di editor melalui Agent Client Protocol

**Kelayakan.** Belum ditemukan adapter ACP di Core. [Klien Telegram](apps/core/src/channels/telegram/core-client.ts) menunjukkan
cara memakai API run, persetujuan dan event. MCP untuk konektor tetap dipertahankan. [ACP](https://agentclientprotocol.com/protocol/overview)
menghubungkan editor dengan agen. Tidak perlu menulis ulang loop Engine.

- [ ] **VP-06.1** Identifikasi satu editor yang benar-benar digunakan tim, lima alur kerja dan keluhan terukur. Bila alur yang sama sudah mudah dilakukan dari Pro, tunda implementasi.
- [ ] **VP-06.2** Buat pemetaan sesi editor ke conversation dan run milik akun yang sah. Mulai dari adapter proses lokal dengan negosiasi kapabilitas. Pisahkan log dari kanal protokol.
- [ ] **VP-06.3** Uji prompt, pembaruan progres, pembatalan, pemuatan sesi dan putus koneksi. Editor tidak boleh memberi akses ke workspace baru atau menganggap disconnect sebagai approval.
- [ ] **VP-06.4** Setelah mode baca lulus, uji edit dengan pratinjau diff dan persetujuan melalui kebijakan Pro. Tetapkan pemilik penulisan agar editor dan tool OS tidak menulis dua kali.
- [ ] **VP-06.5** Bandingkan 10 tugas di editor dan UI Pro. Ukur waktu sampai patch diterima, jumlah perpindahan aplikasi dan kegagalan izin. Rollback dengan melepas adapter.

**Lulus bila** seluruh kontrak sesi dan izin benar, nol duplikasi setelah reconnect dan median waktu penerimaan turun ≥15% pada tugas setara.

## 9. VP-07 · Issue menjadi usulan patch, dengan persetujuan manusia

**Kelayakan.** [Katalog MCP](apps/ui/src/components/connectors/mcp/catalog.ts) sudah mencantumkan GitHub dan Linear.
Ketersediaan tool dan otorisasi tiap instalasi perlu diuji. Gunakan [inbox agen](apps/core/src/multi-agent/store.ts),
[scheduler](apps/core/src/multi-agent/scheduler.ts), [claims](apps/core/src/coordination/claims.ts) dan
[verifikasi worktree](apps/core/src/worktrees/auto-verify.ts#L121). [Symphony](https://github.com/openai/symphony) menjadi acuan desain.

- [ ] **VP-07.1** Sesudah VP-01 sampai VP-03, pilih satu repo sandbox, satu konektor dan 20 issue terkurasi. Mulai dari impor manual. Periksa kemampuan baca yang benar-benar tersedia. Jangan membuat konektor kedua.
- [ ] **VP-07.2** Petakan ID issue, revisi, repo dan pemilik ke satu tugas inbox. Uji duplikasi event, issue berubah, pembatalan, restart dan klaim konflik. Teks issue adalah data eksternal dan tidak memberi otorisasi.
- [ ] **VP-07.3** Jalankan agen pada worktree terisolasi dengan batas durasi, biaya dan jumlah percobaan. Jika isolasi tidak tersedia, tetap di mode baca. Simpan diff, tes yang lulus/gagal, revisi awal dan batas bukti.
- [ ] **VP-07.4** Tinjau hasil sebagai usulan lokal. Minta izin terpisah sebelum publikasi eksternal. Validasi ulang basis Git saat berubah. Pertahankan dry-run saat merge, tanpa auto-merge, deploy atau penutupan issue otomatis.
- [ ] **VP-07.5** Bandingkan dengan Pro interaktif pada issue yang sama. Hentikan pengambilan tugas untuk rollback, batalkan antrean milik pilot dan pertahankan patch yang belum ditinjau.

**Lulus bila** minimal 16 dari 20 usulan lolos grader dan review, waktu aktif manusia turun ≥20%, nol tugas ganda dan nol efek eksternal tanpa izin.

## 10. VP-08 · Delegasi adaptif hanya untuk pekerjaan yang terbukti cocok

**Yang ada.** [Profil](apps/core/src/agents/profiles.ts) mencakup explorer, tester, verifier, reviewer dan worktree_worker.
[Pemilihan model](apps/core/src/agents/run-model.ts) mendukung tier dan model induk.
[Konfigurasi](apps/core/src/runtime/engine-options.ts) mengaktifkan anggaran token bersama. Engine sudah mengelola
`src/application/durable/agents.ts`, status menunggu dan penyelesaian anak. Hindari scheduler atau sistem agen kedua.

- [ ] **VP-08.1** Gunakan VP-03 untuk membedakan tugas sederhana, dua penyelidikan independen, dan perubahan yang saling bergantung. Hitung biaya dan latency seluruh pohon agen.
- [ ] **VP-08.2** Bandingkan satu agen, satu reviewer baca saja, lalu dua penyelidik paralel. Pertahankan anggaran total, model tersedia dan fixture sama. Jalankan kontrol tier induk.
- [ ] **VP-08.3** Uji pembatalan, crash, anak gagal, approval tertunda, tugas tumpang tindih dan kehabisan token. Pastikan hasil anak tidak menggantikan bukti build atau tes.
- [ ] **VP-08.4** Bila ada kelas tugas yang menang, buat aturan eksplisit di Pro, default satu agen. Uji ulang pada tugas baru. Hanya ajukan perubahan Engine jika kontrak yang ada terbukti tidak memadai.
- [ ] **VP-08.5** Pilot terbatas pada kelas tugas yang menang. Matikan delegasi otomatis jika terjadi konflik, pengulangan, regresi biaya atau penurunan tingkat sukses. Biarkan anak aktif diselesaikan secara aman.

**Lulus bila** jumlah tugas berhasil tidak turun, p95 turun ≥20% dan biaya per tugas sukses naik paling tinggi 5%.
Jika pemenangnya satu agen, pertahankan itu dan tutup eksperimen.

## 11. Urutan eksekusi dan standar rilis

| Tahap | Pekerjaan | Syarat keluar |
|---|---|---|
| A | VP-00 | Penyebab run parsial terpilah, satu penyebab utama diperbaiki atau item ditutup dengan bukti |
| B | VP-01.1–3 | Pengukuran dapat diulang, pencarian tes memenuhi ambang §3 dalam satu PR kecil |
| C | VP-02 | Bug dua paket diperbaiki atau ditutup dengan bukti pada jalur penuh |
| D | VP-03 versi ringkas | Kontrol grader benar, setiap angka dapat ditelusuri ke trial |
| E | VP-04 | Potensi penghematan terukur, lanjut atau tutup pada ambang 5% |
| F | VP-05, VP-06, VP-07 atau VP-08 | Pilih satu sesuai bukti permintaan dan kapasitas, tanpa kewajiban menjalankan semuanya |

VP-02 boleh dikerjakan kapan saja karena kecil dan berdiri sendiri. Sebelum tahap F, tetapkan pengguna utama dan alur kerja yang ingin dimenangkan Viper.

**Rancangan uji.** Semua ambang dalam rencana ini merupakan usulan yang harus dibekukan sebelum melihat hasil eksperimen.
Saring kandidat secara offline dulu. Bawa maksimal dua varian ke tahap live, yaitu versi sekarang dan satu kandidat.
Mulai dengan 10 tugas dan tiga ulangan per varian, sehingga totalnya 60 eksekusi. Tambah sampai 20 tugas bila hasilnya belum jelas,
kecuali item menetapkan sampel lain. Gunakan DeepSeek Flash dengan ID persis yang sama, urutan A/B bergantian, batas biaya sebelum mulai,
dan workspace bersih per trial. Pisahkan waktu startup dan cache. Jangan mengekstrapolasi simulasi ke penghematan produksi.

**Metrik.** Tugas sukses membutuhkan hasil yang benar menurut grader serta status terminal yang sesuai.
Laporkan sukses per trial, jumlah tugas yang lulus ketiga pengulangan, p50/p95, tool call, kegagalan izin, retry dan biaya.
Biaya per sukses = total biaya trial yang berhasil dan gagal pada satu varian dibagi jumlah sukses varian itu.
Jika data harga atau penggunaan hilang, tandai tidak terukur. Laporkan selisih berpasangan per tugas, termasuk regresi.
Jika hasil berubah arah antarulangan atau hanya bergantung pada satu kasus, tambah sampel baru sebelum promosi.

**Checklist yang disalin ke setiap PR.**

- [ ] Tetapkan ID, pemilik, ruang lingkup, commit dasar, artefak Engine, batas biaya dan metrik sebelum implementasi.
- [ ] Sertakan tes yang gagal pada baseline, kontrol negatif, alternatif paling sederhana dan penilaian independen. Pertahankan jalur lama untuk rollback.
- [ ] Jalankan `npm run verify` dari root Pro. Catat pelanggaran, pass, fail, skip dan alasan skip. Uji CI platform terkait serta database yang terdampak.
- [ ] Bila Engine berubah, uji `npm run check` di Engine dan integrasi terkait. Setelah masuk main, repack dengan `npm --prefix apps/core run pack:engine`, lalu `npm --prefix apps/core ci` di Pro. Cocokkan hash. Uji ulang Pro dan kompatibilitas host lain sebelum promosi.
- [ ] Bandingkan pilot terhadap baseline pada tugas sekelas. Hentikan segera jika izin, privasi, integritas data atau batas workspace dilanggar. Jika hasil tidak layak, buang kode percobaan dan simpan bukti keputusan.

### Perintah acuan untuk pengembang

Dari root Pro, gunakan Node 22.16+ sesuai [CONTRIBUTING](CONTRIBUTING.md). Tes di bawah sudah ada.

```powershell
npm.cmd run verify
Set-Location apps/core
node --import tsx --test tests/benchmark-runner.test.mjs tests/revision-verification.test.mjs tests/plan-audit-fixes.test.mjs
```

Reproduksi minimal VP-01 dari `apps/core` tanpa model, penulisan file atau pemanggilan tool eksternal.
Pada acuan, hasilnya `checks = ["typecheck"]` dan `tests = []`. Setelah perbaikan ketiga file tes langsung pada §3 terpilih.
Pada uji lokal melalui `targetedProjectCheck`, typecheck lulus dan 13 tes lulus. Satu tes `check | tail` dilewati di Windows.

```powershell
node --import tsx --test tests/targeted-check.test.mjs
node --import tsx scripts/eval/targeted-check.mjs
node --import tsx --input-type=module -e "import { resolveTargetedChecks } from './src/tools/os/targeted-check.ts'; console.log(await resolveTargetedChecks(process.cwd(), ['src/tools/os/recovery-evidence.ts']))"
```

Kontrol VP-03, penghitungan ulang laporan lokal, diagnostik `approval-denied`, serta pengukuran baca-saja VP-04.1 dari `apps/core` berjalan tanpa mengubah layanan Viper pengguna. Berkas JSON teredaksi disimpan lokal di `artifacts/evals/` pada root Pro. Bila file tidak tersedia, gunakan artefak asli agar angka historis bisa diperiksa.

```powershell
node --import tsx scripts/eval/benchmark-code.mjs
node --import tsx scripts/eval/benchmark-code.mjs --recompute ../../artifacts/evals/vp03-2026-12-30T17-48-48-977Z.json
node --import tsx scripts/eval/diagnose-approval.mjs
node --import tsx scripts/eval/measure-vp04.mjs
```

Uji live berbayar berikut mengulang kedua kelompok dengan model yang dikonfigurasi di §5. Untuk pengembangan gunakan `--split dev`.

```powershell
node --env-file=../../.env --import tsx scripts/eval/benchmark-code.mjs --live --split all --runs 3
```

## 12. Riwayat keputusan dan tindak lanjut

| Tanggal | ID | Keputusan dan bukti | Tindakan berikut |
|---|---|---|---|
| 2026-12-30 | Lama | Verifikasi generik dan pola limit ditutup di Engine `1654992` | Buka hanya dengan frekuensi dan dampak nyata |
| 2026-12-30 | VP-01 | Reproduksi selektor cocok untuk 302 dari 302 sumber. Simulasi ada di §3 | Jadikan pengukuran dapat dijalankan ulang di VP-01.1 |
| 2026-12-30 | VP-02 | Pelacak menyisakan satu file, ringkasan nol saat cakupan parsial | Reproduksi di batas MCP dan model |
| 2026-12-30 | VP-00 | Ditambahkan sebagai prioritas pertama. 21 dari 137 run sejak 16 Desember berakhir parsial | Pilah penyebab di VP-00.1 |
| 2026-12-30 | VP-01 | Arah diubah dari selektor otomatis ke petunjuk pada pemeriksaan eksplisit. Selektor otomatis dapat dipakai pada 10 dari 313 panggilan | Simpan pengukuran di VP-01.1 |
| 2026-12-30 | VP-02 | Diperkecil dari enam langkah menjadi tiga. Pola lintas folder ada pada 7 run, tanpa kasus sejak 16 Desember | Tes yang gagal di VP-02.1 |
| 2026-12-30 | VP-03 | Cakupan awal diperkecil menjadi sekitar 10 tugas, eksekusi live dari 180 menjadi 60 | Bekukan fixture di VP-03.1 |
| 2026-12-30 | VP-00.3 A1 | Diagnosis run dan Telegram menampilkan alasan run parsial. Status Engine tidak berubah | Tanda di chat selesai lewat A1b. Telegram tanpa rencana kerja belum diputuskan |
| 2026-12-30 | VP-00.3 (4) | Desain A dan B selesai. Pengenal perintah baca saja ditolak setelah simulasi pada 21 run baru dan 336 run lama | Label menurut alasan, mulai dari A1 |
| 2026-12-30 | VP-00.3 (3) | Penolakan hash skrip dan worktree dapat dipulihkan oleh pekerjaan yang sama. Putar ulang: 4 dari 21 selesai | Desain untuk kelompok A dan B |
| 2026-12-30 | VP-00.3 (2) | Restart menunggu run aktif tepat sebelum Core dimatikan. Diagnosis VP-00.1 dikoreksi: run 17 dimulai setelah restart dijadwalkan | Bukti penolakan untuk kelompok C |
| 2026-12-30 | VP-00.3 (1) | Tool Python tidak lagi terputus di 240 detik, terbukti dengan skrip 330 detik | Pemeriksaan run aktif sebelum `self_restart` |
| 2026-12-30 | VP-00.1 | 16 tuntas tetapi salah status, tiga tidak tuntas, dua tertahan pihak luar. Aturan saat ini memulihkan dua dari 21 | Tes yang gagal untuk tanda aktif tool Python |
| 2026-12-30 | VP-00.3 A2a | Jawaban run parsial diteruskan ke agen berikutnya beserta alasannya. Panel penggunaan token muat di ponsel | Selesai lewat A2b |
| 2026-12-30 | VP-00.3 A2b | Pesan jadwal hanya memuat jawaban sungguhan. Statistik dan label agen menampilkan alasan | Putuskan B1 atau hitung ulang VP-00.4 |
| 2026-12-30 | VP-00.3 A1b | Jawaban run parsial di chat bertanda alasannya, termasuk riwayat lama. Belum terpasang | Pasang Core dan UI, lalu putuskan B1 |
| 2026-12-30 | VP-01 | Petunjuk tes ditutup. Dari 110 pasangan, 27 benar-benar terlewat, dan 0 dari 25 sejak 16 Desember. Lingkup menjadi pencarian tes saja | VP-01.1 sampai VP-01.3 dalam satu PR kecil |
| 2026-12-30 | VP-01.1–3 | Selektor lokal mencapai 694/799, naik 369 relasi tanpa kehilangan relasi benar pada snapshot Core | Pertahankan. Evaluasi ulang kebutuhan petunjuk bersama VP-00.4 |
| 2026-12-30 | VP-05 | Status diubah dari Riset menjadi Tunda | Buka bila ada kebutuhan nyata |
| 2026-12-31 | VP-02 | Pengingat paket UI bertahan setelah Core lulus dan hilang setelah UI lulus. Empat tes regresi lulus | Cakupan di dalam satu paket tetap ditunda |
| 2026-12-31 | VP-03 | Grader lulus 50/50 kontrol. DeepSeek Flash, 60 trial v2. A dan B sama-sama lulus 21/24 trial evaluasi. Belum ada dasar untuk mengubah runtime. | Lihat §5 dan §11. Periksa kegagalan berulang pada `approval-denied` sebelum mengubah batas atau memasang fitur |
| 2026-12-31 | VP-03 (`approval-denied`) | 18 trial diagnostik memisahkan spesifikasi dan batas output (`1.536`, `4.096`, `16.384`). Pada batas lokal Pro `16.384 / 64.000`, `output_limit` turun menjadi 0/6 (penalaran 4,6k–13,3k token), sedangkan kegagalan tes tersembunyi berasal dari kontradiksi teks soal. Tes worktree Git asli lulus | Pertahankan `VP03-v2` tetap beku. Bila membekukan paket v3, setel `maxTotalTokens >= 4x maxOutputTokens` dan perjelas kasus preview-ke-preview |
| 2026-12-31 | VP-04.1 | Pengukuran 169 run terukur sejak 16 Des (`89,91%` cache hit, `53,73M` unit setara): langkah baca ulang murni `0,97%`, kompilasi berulang `0,00%`, cache miss tool tak ter-pin `0,81%` (turun dari `7,10%` di riwayat lama), gagal skema `0,49%`, pencarian perintah build `0,06%`. Total yang dapat dihilangkan ~`2,99%` (<5%) | **Ditutup** di ambang <5%. Buka kembali hanya bila satu kategori ≥5% unit biaya pada ≥200 run baru |
| 2026-12-31 | VP-00.3 B1 | 13 kontrol tes + aturan sempit akhir skrip `ssh … bash -s` (`ls … 2>/dev/null` exit 2 dan `… \| grep -c` exit 1 dengan penanda `echo` tercetak) selesai di `shell-exit.ts`. Putar ulang 357 run parsial: run 4 dan 6 menjadi selesai (6/21), 0 perubahan pada 336 run lama | Pasang build Core/UI terbaru, lalu jalankan VP-00.4 setelah ≥50 run baru terkumpul (kini 33 run, 0 `unknown_outcome`) |
| YYYY-MM-DD | VP-xx.n | Pemilik, PR, commit A/B, hasil, lokasi laporan, keputusan | Risiko tersisa, pemicu evaluasi ulang, tanggal tinjau |

Simpan hasil trial rinci di `artifacts/evals/` atau artefak CI dengan akses terbatas.
Tautkan ringkasan yang telah disaring dari PR. Jangan masukkan kunci, log pelanggan, isi percakapan atau isi file privat ke tracker.
