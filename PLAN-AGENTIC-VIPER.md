# Viper Pro dan Engine · Rencana pengembangan agen coding

**Diperiksa 30 Desember 2026 · Revisi 2 pada tanggal yang sama · Lingkup utama Viper Pro · Tahap sekarang riset dan penentuan prioritas**

Mulai dari **VP-00**. Kelompokkan penyebab run yang berakhir parsial, karena 21 dari 137 run sejak 16 Desember masih berakhir begitu.
Lanjut ke **VP-01** agar hasil pemeriksaan menyebut tes terkait yang belum dijalankan, lalu **VP-02** sebagai satu perbaikan kecil.
Gunakan **VP-03** versi ringkas ketika ada perubahan yang perlu dibandingkan. Belum ada keputusan merilis fitur baru.

## 1. Papan kerja berdasarkan frekuensi dan keyakinan manfaat

Urutan baris adalah urutan pengerjaan. Item naik bila masalahnya sering muncul di riwayat run lokal dan solusinya dapat diukur.
**Tinggi** berarti ada celah lokal yang dapat direproduksi dan masalahnya sering muncul pada pemakaian nyata.
**Menengah** berarti ada mekanisme atau gejala nyata, tetapi frekuensi atau dampaknya kecil atau belum terukur.
**Rendah** berarti kebutuhan, frekuensi, biaya atau risiko implementasi belum tervalidasi. Tingkat ini bukan probabilitas statistik.

| ID | Hasil yang dikejar | Keyakinan dan dasar | Keputusan | Pemilik / usaha | Status | Selesai | Bukti / PR |
|---|---|---|---|---|---|---|---|
| VP-00 | Lebih sedikit run yang berakhir parsial | Tinggi, 21 dari 137 run sejak 16 Des. 16 di antaranya tuntas tetapi salah status | Perbaiki penyebab satu per satu | Core / S–M | Dikerjakan | 1/4 | §2A |
| VP-01 | Tes terkait terlihat pada setiap pemeriksaan | Tinggi untuk celah, 110 dari 203 edit tanpa tes langsung yang terlihat. Efek petunjuk belum diuji | Tambah petunjuk, lalu perbaiki pencarian | Core / M | Siap | 0/6 | §3 |
| VP-02 | Pengingat model mengikuti cakupan pemeriksaan | Tinggi untuk bug, rendah untuk frekuensi, 7 dari 1.576 run | Satu perbaikan kecil | Core / S | Siap | 0/3 | §4 |
| VP-03 | Keputusan rilis dari tugas coding nyata | Menengah–tinggi, alat ukur tersedia, cakupan sempit | Versi ringkas, sekitar 10 tugas | QA + Core / M | Siap | 0/5 | §5 |
| VP-04 | Pengurangan biaya tugas berulang | Menengah, optimisasi dasar sudah aktif | Ukur sisa pemborosan | Runtime / M | Riset | 0/5 | — |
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
- [ ] **VP-00.2** Tandai penyebab yang sudah diperbaiki di `d36e9ab`. Reproduksi sisanya dengan tes. Mulai dari [recovery-evidence.ts](apps/core/src/tools/os/recovery-evidence.ts) serta [partial-causes.test.mjs](apps/core/tests/partial-causes.test.mjs) dan [partial-causes-2.test.mjs](apps/core/tests/partial-causes-2.test.mjs).
- [ ] **VP-00.3** Perbaiki satu penyebab per PR, dimulai dengan tes yang gagal. Urutan usulan: (1) tanda aktif untuk tool Python, menyentuh dua run; (2) `self_restart` menunggu atau memperingatkan bila ada run aktif, satu run; (3) bukti penolakan untuk kelompok C, dua run; (4) kelompok A dan B, mengikuti desain di bawah: label yang jujur lebih dulu, lalu aturan sempit untuk skrip ssh. Kegagalan nyata harus tetap terlihat. Jangan menaikkan angka selesai dengan melonggarkan aturan status.
- [ ] **VP-00.4** Hitung ulang pada minimal 50 run baru dengan definisi yang sama. Lanjutkan ke penyebab berikutnya hanya bila masih berulang, atau tutup dengan bukti.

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
- [ ] **B1** Ke-13 kontrol menjadi tes, lalu aturan sempit. Satu PR, S.
- [ ] **Ukur** Pada VP-00.4, laporkan `tool_failures` dan `unknown_outcome` terpisah. Perubahan label tidak boleh dihitung sebagai penurunan run parsial.

**Lulus bila** minimal 18 dari 21 run mendapat label yang didukung bukti, penyebab yang diperbaiki tidak muncul lagi pada 50 run baru,
dan nol kegagalan nyata pada kontrol berubah menjadi `completed`. Jika mayoritas sudah diperbaiki sebelumnya, tutup item ini dan lanjut ke VP-01.

## 3. VP-01 · Tampilkan tes terkait yang belum dijalankan

**Masalah.** Model hampir selalu memilih pemeriksaannya sendiri. Pada jalur itu [targetedProjectCheck](apps/core/src/tools/os/targeted-check.ts#L139)
langsung meneruskan permintaan ke [runner](apps/core/src/tools/os/project-check.ts), sehingga model tidak diberi tahu tes terkait yang terlewat.
Memperbaiki selektor otomatis saja hanya menyentuh sebagian kecil pemeriksaan.

| Pemakaian `os_project_check`, 21 Nov–30 Des | Jumlah |
|---|---:|
| Seluruh panggilan pada riwayat pesan | 313 |
| Tanpa `checks`, `tests` atau `scripts`, sehingga selektor otomatis dapat dipakai | 10 (3%) |
| Hanya `typecheck`, dipilih eksplisit oleh model | 47 (15%) |

Pada 88 run yang mengedit sumber Core dengan tes langsung, ada 203 pasangan unik run–file. Untuk **110 pasangan (54%)**, tidak satu pun tes
yang mengimpor file itu terlihat dijalankan pada run yang sama. Anggap ini perkiraan atas. Relasi memakai isi tes saat ini,
sehingga tes bisa saja dibuat belakangan, dijalankan pada run lanjutan, atau dipanggil dengan perintah yang tidak dikenali penghitung.

### Mutu pencarian tes

Selektor memeriksa maksimal 120 kandidat dari `tests/`, `test/` dan `src/`, mencocokkan nama dasar file dengan path atau teks, lalu mengambil paling banyak enam tes.
[Verifikasi worktree](apps/core/src/worktrees/auto-verify.ts) dan [evaluator](apps/core/src/evolution/local-evaluator.ts) juga memakai jalur ini.
Petunjuk baru memerlukan pencarian yang tepat, sehingga pengukuran awal berikut tetap berlaku. Satu file sumber dianggap berubah per percobaan.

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

- [ ] **VP-01.1** Simpan pengukuran di `scripts/eval/`, mencakup kedua tabel, angka 110 dari 203, waktu seleksi dan versi sumber. Reproduksi angka awal sebelum mengubah kode. Keluarkan agregat saja, tanpa isi percakapan.
- [ ] **VP-01.2** Tambahkan tes yang gagal pada versi lama di `tests/targeted-check.test.mjs` (usulan). Cakup typecheck eksplisit tanpa tes, tes eksplisit yang tidak terkait, tes ke-121, nama sama beda paket, `index.ts`, import `.js` ke TS, path Windows dan file terhapus.
- [ ] **VP-01.3** Dahulukan tes yang ikut diedit dan import langsung, lalu isi sisa kuota dengan heuristik lama. Uji dahulu versi paling sederhana, yaitu tanpa batas 120. Tambahkan pembacaan import hanya bila hasilnya lebih baik. Batasi waktu dan ukuran file, lalu kembali ke cara lama bila pencarian tidak lengkap.
- [ ] **VP-01.4** Pada pemeriksaan eksplisit, tambahkan daftar singkat tes terkait yang belum dijalankan, maksimal enam. Pilihan model tetap dijalankan persis seperti diminta. Petunjuk tidak menjalankan tes, tidak mengubah `ok` atau status run, dan tidak muncul bila tes terkait sudah dijalankan atau suite penuh dipakai.
- [ ] **VP-01.5** Putar ulang riwayat secara offline. Hitung berapa dari 110 pasangan yang mendapat petunjuk benar, jumlah petunjuk keliru, tambahan token dan p95 waktu seleksi.
- [ ] **VP-01.6** Pilot dengan sakelar mati–hidup, lalu ukur apakah model menjalankan tes yang disarankan. Bandingkan bug tertangkap memakai tugas VP-03. Hapus petunjuk bila diabaikan atau membuat model memeriksa terlalu sering di tengah pengeditan.

**Lulus bila** ≥85% relasi langsung ditemukan pada snapshot, ≥80% dari 110 pasangan mendapat petunjuk yang benar, tambahan p95 seleksi hangat ≤100 ms,
dan pasangan tanpa tes turun dari 54% menjadi ≤30% selama pilot. Tidak boleh ada bug yang sebelumnya tertangkap lalu lolos.
Jika sampel berubah, hitung ulang semua angka pada commit yang sama.

## 4. VP-02 · Pengingat model mengikuti cakupan pemeriksaan

**Bug.** [finishVerification](apps/core/src/tools/os/revision-verification.ts#L210) hanya menghapus file yang tercakup, dengan revisi dan SHA-256 yang cocok.
[clearVerified](apps/core/src/runtime/supersede.ts#L44) mengosongkan seluruh daftar untuk setiap `os_project_check` yang sukses.
[smart-context.ts](apps/core/src/runtime/smart-context.ts#L86) memakai fungsi kedua ketika menyusun pengingat ke model.

**Reproduksi.** Edit satu file di `apps/core` dan satu file di `apps/ui`, lalu jalankan typecheck sukses di `apps/core`.
Riwayat model menyisakan nol file, padahal file `apps/ui` belum diperiksa. Ini uji fungsi dengan hasil sintetis, belum melalui MCP.

**Frekuensi.** Pola lintas folder ini muncul pada 7 run dari seluruh riwayat. Dua di antaranya selesai tanpa pemeriksaan ulang yang terlihat,
dan tidak ada kasus sejak 16 Desember. Penghitung membandingkan `cwd` pemeriksaan dengan lokasi file, sehingga cakupan parsial di dalam satu paket belum terhitung.
Karena jarang terjadi, item ini cukup menjadi satu PR kecil.

- [ ] **VP-02.1** Tambahkan tes yang gagal untuk dua paket melalui MCP sampai pengingat model di [revision-verification.test.mjs](apps/core/tests/revision-verification.test.mjs). Jika sudah benar pada jalur penuh, tutup dengan bukti.
- [ ] **VP-02.2** Batasi `clearVerified` pada file di dalam `cwd` pemeriksaan. Samakan bentuk path untuk Windows, path relatif dan worktree. Jika lokasi tidak diketahui, pertahankan perilaku lama agar pengingat tidak menumpuk.
- [ ] **VP-02.3** Uji pemeriksaan dari root, subpaket, perintah shell, kompaksi dan resume. Pastikan pesan lama tidak berubah saat riwayat bertambah, supaya cache prompt tetap terpakai.

**Lulus bila** file di luar `cwd` tetap diingatkan, file yang tercakup tidak diingatkan lagi, dan seluruh tes Core yang ada tetap lulus.
Pembedaan cakupan typecheck, tes perilaku dan pemeriksaan parsial dalam satu paket ditunda. Buka lagi bila muncul kasus nyata yang berulang.

## 5. VP-03 · Pengukuran yang bisa menentukan rilis

**Yang ada.** [benchmark.mjs](apps/core/scripts/eval/benchmark.mjs) membuat fixture baru, mengambil penggunaan model dan menjalankan penilaian di luar sesi.
[benchmark-tasks.mjs](apps/core/scripts/eval/benchmark-tasks.mjs) menyediakan `python`, `ts`, `ts_forced` dan `ts_topic_trap`.
[benchmark-metrics.mjs](apps/core/scripts/eval/benchmark-metrics.mjs) sudah menghitung pembacaan ulang.
Ambil prinsip penilai terpisah dari [Harbor](https://docs.harborframework.com/tasks/overview). Pertahankan runner lokal terlebih dahulu.

**Cakupan awal.** Mulai dengan sekitar 10 tugas dari bug Viper yang pernah terjadi dan sudah diperbaiki. Tambah tugas hanya bila hasilnya belum cukup untuk mengambil keputusan.

- [ ] **VP-03.1** Sebelum VP-01.6, bekukan paket fixture, jawaban benar, revisi awal, perintah build dan tes tersembunyi. Gunakan contoh bug yang sudah diperbaiki atau perubahan terkontrol. Buktikan versi rusak gagal dan versi referensi lulus.
- [ ] **VP-03.2** Tambahkan kasus multi-paket, edit setelah tes, proses terputus, izin ditolak, salah cwd dan cache usang. Beri setiap tugas ID tetap. Pisahkan tugas untuk tuning dari tugas yang hanya dipakai saat keputusan rilis.
- [ ] **VP-03.3** Isolasi workspace, database, memory, akun dan approval untuk fixture tepercaya. Pastikan grader dan kunci jawaban tidak bisa diedit runner. Tinjau kebijakan approval runner sebelum memakai repository eksternal.
- [ ] **VP-03.4** Tambahkan perbandingan A/B per ID ke keluaran yang ada. Simpan commit, hash paket, provider/model persis, effort, anggaran, cache, waktu, exit code, diff, hasil grader, tool, retry dan alasan gagal. Pisahkan timeout dari kegagalan kode.
- [ ] **VP-03.5** Validasi lewat [benchmark-runner.test.mjs](apps/core/tests/benchmark-runner.test.mjs). Uji program tanpa perubahan, patch benar, patch salah, perubahan tes, status partial dan penggunaan token kosong. Publikasikan ringkasan teredaksi yang dapat dihitung ulang.

**Lulus bila** seluruh kontrol positif dan negatif dinilai benar, setiap angka dapat ditelusuri ke trial, dan gangguan provider
tidak dicatat sebagai biaya nol. Bila grader keliru, tahan semua keputusan yang memakai hasil tersebut. Jalankan kembali setelah perbaikan.

## 6. VP-04 · Biaya lebih rendah saat mengerjakan repository yang sama

**Yang ada.** [Pengaturan](apps/core/src/runtime/optimization-settings.ts) memberi nilai awal aktif untuk kompresi shell dan catatan kesalahan,
sedangkan masking nonaktif. Nilai instalasi bisa berbeda. [Deduplikasi](apps/core/src/runtime/observation-dedupe.ts),
[read-loop](apps/core/src/runtime/read-loop.ts), [thrashing guard](apps/core/src/runtime/thrashing-guard.ts) dan
[penjaga tool](apps/core/src/tools/os/registry/loop-guard.ts) sudah menangani beberapa pola pengulangan.
[Learning](apps/core/src/learning/candidates.ts), [prosedur](apps/core/src/procedures/bank.ts) dan
[proactive context](apps/core/src/runtime/proactive-context.ts) menyediakan jalur belajar dan pemanggilan kembali.

- [ ] **VP-04.1** Setelah VP-03, ukur kontribusi baca ulang revisi sama, kompilasi berulang, tool tidak relevan dan pencarian ulang perintah build. Pisahkan cache hit, cache miss dan hasil yang berubah. Tutup bila potensi penghematan terukur <5% biaya.
- [ ] **VP-04.2** Pilih satu penyebab dominan. Uji satu perubahan pada modul pemiliknya. Contoh, gunakan kembali perintah tes yang pernah berhasil pada paket yang sama, hanya bila lockfile dan konfigurasi masih cocok.
- [ ] **VP-04.3** Gunakan pembatas akun, workspace dan proyek yang ada. Simpan sumber dan versi bukti, batalkan saran jika bertentangan atau kedaluwarsa. Saran tidak boleh mengeksekusi perintah atau memperluas izin.
- [ ] **VP-04.4** Bandingkan sesi awal dan sesi berulang di ≥3 repo. Pisahkan memori A dan B. Hitung biaya model tambahan, cache, latency, task lulus serta pengulangan setelah perubahan file. Sertakan kontrol pagination, polling dan error penting di tengah log.
- [ ] **VP-04.5** Rilis per optimisasi dengan sakelar sendiri. Hapus kandidat dan catatan eksperimental bila mengganggu diagnosis, merusak cache atau tidak memenuhi target.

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
| B | VP-01.1–5 | Pengukuran dapat diulang, petunjuk lolos uji putar ulang secara offline |
| C | VP-02 | Bug dua paket diperbaiki atau ditutup dengan bukti pada jalur penuh |
| D | VP-03 versi ringkas, lalu VP-01.6 | Kontrol grader benar, keputusan rilis atau hapus petunjuk |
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
Pada acuan, hasilnya `checks = ["typecheck"]` dan `tests = []`. Setelah perbaikan ketiga tes langsung pada §3 harus terpilih.

```powershell
node --import tsx --input-type=module -e "import { resolveTargetedChecks } from './src/tools/os/targeted-check.ts'; console.log(await resolveTargetedChecks(process.cwd(), ['src/tools/os/recovery-evidence.ts']))"
```

Contoh smoke test live dari `apps/core` setelah memastikan host uji, DB, token, model dan anggaran terisolasi.
Runner memakai folder sementara serta persetujuan otomatis tertentu. Gunakan hanya fixture tepercaya.
Perintah ini menjalankan suite bawaan dan belum mencakup fixture baru VP-01.

```powershell
node --env-file=../../.env scripts/eval/benchmark.mjs --suite ts,ts_forced,ts_topic_trap --runs 1 --label vp03-smoke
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
| 2026-12-30 | VP-03 | Cakupan awal diperkecil menjadi sekitar 10 tugas, eksekusi live dari 180 menjadi 60 | Bekukan fixture sebelum VP-01.6 |
| 2026-12-30 | VP-00.3 A1 | Diagnosis run dan Telegram menampilkan alasan run parsial. Status Engine tidak berubah | Tanda di chat selesai lewat A1b. Telegram tanpa rencana kerja belum diputuskan |
| 2026-12-30 | VP-00.3 (4) | Desain A dan B selesai. Pengenal perintah baca saja ditolak setelah simulasi pada 21 run baru dan 336 run lama | Label menurut alasan, mulai dari A1 |
| 2026-12-30 | VP-00.3 (3) | Penolakan hash skrip dan worktree dapat dipulihkan oleh pekerjaan yang sama. Putar ulang: 4 dari 21 selesai | Desain untuk kelompok A dan B |
| 2026-12-30 | VP-00.3 (2) | Restart menunggu run aktif tepat sebelum Core dimatikan. Diagnosis VP-00.1 dikoreksi: run 17 dimulai setelah restart dijadwalkan | Bukti penolakan untuk kelompok C |
| 2026-12-30 | VP-00.3 (1) | Tool Python tidak lagi terputus di 240 detik, terbukti dengan skrip 330 detik | Pemeriksaan run aktif sebelum `self_restart` |
| 2026-12-30 | VP-00.1 | 16 tuntas tetapi salah status, tiga tidak tuntas, dua tertahan pihak luar. Aturan saat ini memulihkan dua dari 21 | Tes yang gagal untuk tanda aktif tool Python |
| 2026-12-30 | VP-00.3 A2a | Jawaban run parsial diteruskan ke agen berikutnya beserta alasannya. Panel penggunaan token muat di ponsel | Selesai lewat A2b |
| 2026-12-30 | VP-00.3 A2b | Pesan jadwal hanya memuat jawaban sungguhan. Statistik dan label agen menampilkan alasan | Putuskan B1 atau hitung ulang VP-00.4 |
| 2026-12-30 | VP-00.3 A1b | Jawaban run parsial di chat bertanda alasannya, termasuk riwayat lama. Belum terpasang | Pasang Core dan UI, lalu putuskan B1 |
| 2026-12-30 | VP-05 | Status diubah dari Riset menjadi Tunda | Buka bila ada kebutuhan nyata |
| YYYY-MM-DD | VP-xx.n | Pemilik, PR, commit A/B, hasil, lokasi laporan, keputusan | Risiko tersisa, pemicu evaluasi ulang, tanggal tinjau |

Simpan hasil trial rinci di `apps/core/artifacts/evals/` atau artefak CI dengan akses terbatas.
Tautkan ringkasan yang telah disaring dari PR. Jangan masukkan kunci, log pelanggan, isi percakapan atau isi file privat ke tracker.
