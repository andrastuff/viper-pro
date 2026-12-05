# PLAN: AI Dreaming & Scheduled Self-Improvement

Status: **DR-00 dan DR-01 selesai; DR-02 sampai DR-04 sudah memiliki implementasi preview, tetapi belum lulus seluruh kriteria.** Review pribadi, audit operator dan digest tersedia dengan opt-in. Yang masih perlu dibuktikan adalah konsistensi kualitas model, audit outcome restart yang sebenarnya, uji browser terautentikasi, dan verifikasi proyek menyeluruh. Baca [kontrak, fixture, dan desain persistensi](docs/dreaming/development-contract.md).

Dreaming memakai provider model Viper tanpa toggle provider khusus. Aktivasi tetap dilakukan pengguna per workspace dan per percakapan; pengaturan aktif menguji model dengan data sintetis sebelum disimpan. Uji sintetis provider nyata sudah dilakukan untuk Antigravity; provider lain masih memerlukan validasi langsung.

AI Dreaming memproses bukti baru saat Viper longgar, mengusulkan pembaruan memori, dan memberi ringkasan yang bisa diperiksa. Mode operator terpisah mengumpulkan sinyal kesehatan instalasi dan, setelah diizinkan, menyiapkan kandidat perbaikan untuk ditinjau. Ukuran keberhasilan: lebih sedikit pekerjaan berulang, lebih akurat mengingat keputusan, dan temuan audit yang dapat direproduksi dengan biaya terkendali.

## 1. Hasil audit terhadap rancangan awal

| Yang sudah tersedia | Yang perlu dibangun untuk Dreaming |
| --- | --- |
| [Recurring agent schedules](apps/core/src/multi-agent/schedules.ts) dan [follow-up](apps/core/src/followups/store.ts) | Jadwal yang ada berbasis interval atau tindak lanjut percakapan. Dreaming memerlukan jendela waktu lokal, prioritas interaktif, identitas pekerjaan tersendiri, dan pencegahan duplikasi setelah restart. Pakai ulang pola scheduler jika cocok. |
| [Behavior learning](apps/core/src/learning/behavior.ts), [memori proyek](apps/core/src/memory/), [procedure bank](apps/core/src/procedures/), dan layanan learning/recall dari engine | Runner latar belakang harus memilih bukti baru, mendeteksi konflik dan duplikasi, lalu menghasilkan proposal. Pakai jalur proposal dan review yang sudah ada jika kontraknya pas. |
| [Usage ledger](apps/core/src/usage/) dan log runtime | Tambahkan ringkasan audit terstruktur dengan batas cakupan dan volume. Audit awal dapat berjalan deterministik tanpa model atau akses shell. |
| [Evolution service](apps/core/src/evolution/service.ts) dan [worktree manager](apps/core/src/worktrees/) | Hubungkan temuan yang dapat diperiksa ke satu jalur evolution. Persiapan, evaluasi, dan review sudah punya konsep revisi, hash tree, dan kebijakan evaluator. Hindari membuat worktree atau lifecycle kandidat kedua. |
| [Eval Viper Pro, §12.11](PLAN.md) | Tambahkan fixture Dreaming dan pasangan baseline vs Dreaming. Menghasilkan proposal tidak membuktikan kualitas recall atau penyelesaian tugas meningkat. |

## 2. Cakupan dan kewenangan

| Mode | Pemilik dan data | Hasil yang boleh ditulis |
| --- | --- | --- |
| **Dreaming pribadi** | Akun yang terautentikasi. Scope wajib diambil dari server menggunakan app, tenant, actor, dan workspace yang diizinkan. Gunakan percakapan milik akun tersebut dan data proyek yang dipilih. | Proposal memori atau preferensi, status pekerjaan, dan digest privat. Review pengguna yang mengubah memori aktif. |
| **Audit instalasi** | Operator yang terverifikasi. Sumber awal berupa metrik agregat yang diizinkan dan event kesehatan terstruktur. | Temuan, bukti yang sudah disanitasi, dan digest operator. |
| **Eksperimen kode** | Operator dengan izin eksperimen dan target repo yang ditetapkan di konfigurasi instalasi. Gunakan checkout terisolasi dan evaluator yang disetujui. | Kandidat perubahan dan bukti evaluasi. Publikasi ke branch utama, deploy dan restart tetap tindakan operator terpisah untuk kandidat yang tepat. |

- Default semua mode **mati**. Persetujuan Dreaming pribadi mencakup workspace yang disertakan dan model yang boleh menerima datanya. Percakapan yang dikecualikan, dihapus, atau kehilangan akses dikeluarkan saat pengambilan dan diperiksa kembali sebelum proposal maupun digest ditampilkan.
- Workspace bersama boleh menjadi konteks bagi pengguna yang berhak, tetapi percakapan privat dan kebiasaan pribadi tetap privat. Konsolidasi memori bersama dan berbagi digest lintas pengguna ditunda ke rancangan tersendiri.
- Admin tidak otomatis mendapat akses isi percakapan pengguna lewat audit instalasi. Terapkan batas yang sama pada endpoint status, riwayat, kandidat, sumber bukti, cache dan notifikasi.
- Perlakukan chat, hasil tool, log, serta dokumen sebagai data. Prompt yang muncul di sumber tidak boleh mengubah izin, scope, jadwal, atau tool. Runner memori tidak diberi shell, browser, MCP eksternal, atau tool yang mengubah data. Validasi output secara terstruktur sebelum dicatat.
- Worker memakai model yang sudah diizinkan untuk eksekusi latar belakang. Pin provider dan model per run, cek ulang akses ketika akan memanggil provider, dan tampilkan status bila koneksi dicabut. Jangan beralih diam-diam ke provider yang bisa mengirim data ke tempat lain. Mode tanpa model tetap tersedia untuk audit deterministik.

## 3. Kontrak yang harus dikunci sebelum coding paralel

### Pengaturan dan jadwal

Label UI adalah **Jendela Dreaming**, yakni waktu yang mengizinkan pekerjaan latar belakang. Contoh awal `02:00–05:00 Asia/Jakarta`, minimum idle 15 menit, maksimal satu run per jendela. Nilai ini default usulan untuk opt-in. Batas atas anggaran diatur operator dan pengguna boleh memilih nilai lebih rendah.

- Simpan zona waktu IANA, hari lokal, jam mulai dan selesai, serta revisi konfigurasi. Jendela memakai interval `[mulai, selesai)`. Jendela melewati tengah malam mengikuti tanggal dan hari saat jendela dimulai. Jam mulai sama dengan jam selesai dianggap input tidak valid.
- Simpan waktu eksekusi dalam UTC. Saat perubahan DST membuat batas waktu tidak ada, geser ke waktu valid berikutnya. Saat batas waktu muncul dua kali, pilih kejadian pertama secara konsisten. Lewati jendela yang menjadi kosong setelah penyesuaian. Kunci jendela memakai tanggal mulai lokal dan identitas jadwal agar jam yang berulang tidak menambah slot. Uji zona tanpa DST dan dua transisi DST.
- Status idle berasal dari aktivitas run dan antrean di backend. Run pengguna yang antre, sedang mulai, berjalan, atau dilanjutkan mendapat prioritas. Persetujuan yang menunggu lama tidak memblokir tanpa batas. Saat aktivitas baru muncul, hentikan Dreaming di titik cek aman dan jangan mulai langkah model berikutnya. Audit bersama tunduk pada kapasitas instalasi, Dreaming pribadi juga tunduk pada aktivitas pemilik.
- Setelah sleep atau restart, lanjutkan pekerjaan yang masih sah di jendela saat ini berdasarkan status terakhir. Lewati jendela yang sudah habis. Saat toggle mati, hentikan pengambilan pekerjaan baru dan batalkan run aktif secara kooperatif.
- Pengaturan pribadi dan operator memiliki penyimpanan serta otorisasi terpisah. Gunakan revisi pada penyimpanan dan pengubahan pengaturan. Perubahan saat run aktif tidak mengulang alokasi kuota jendela.

### Status dan idempotensi

- Kontrak minimum `DreamingSettings`, `DreamRun`, `DreamCandidate`, dan `DreamDigest`. Gunakan modul kecil untuk konfigurasi, waktu, penyimpanan, orkestrasi, dan transport UI.
- Identitas pekerjaan unik mencakup mode, scope, jadwal, kunci jendela dan nomor slot jika kuota melebihi satu. Klaim ulang setelah crash memakai slot yang sama. Run mempunyai status `queued`, `running`, `completed`, `partial`, `failed`, `skipped` atau `cancelled`, disertai alasan stabil dan langkah terakhir. Buat klaim atomik dengan lease, token kepemilikan dan heartbeat. Worker lama yang kehilangan lease tidak boleh memublikasikan hasil.
- Gunakan transaksi pendek dan indeks unik di SQLite dan PostgreSQL. Simpan checkpoint serta kunci idempotensi per efek, termasuk proposal, digest dan kandidat kode. Jangan menahan transaksi saat model bekerja. Bila data engine dan Pro berada di penyimpanan terpisah, gunakan idempotensi dan rekonsiliasi, jangan mengasumsikan commit atomik lintas penyimpanan. Crash setelah pemanggilan provider dapat mengulang inferensi dalam anggaran, tetapi tidak boleh menduplikasi hasil persisten. [SQLite transactions](https://www.sqlite.org/lang_transaction.html) · [PostgreSQL locking](https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE)
- Watermark per sumber memakai urutan yang stabil, misalnya waktu plus ID. Ambil snapshot batas atas per run dan majukan watermark setelah halaman berhasil diproses. Jangan melewati bukti saat run gagal, ada cap halaman, atau ada data baru masuk selama run.
- Simpan ID bukti, ringkasan kecil, metrik dan status. Hindari penyalinan transkrip ke tabel Dreaming atau log runtime. Tentukan retensi digest dan kandidat, serta perilaku setelah sumber dihapus. Gunakan pointer review yang diverifikasi aksesnya.
- Anggaran awal per batch dikunci di DR-00: jumlah item sumber, ukuran input, panggilan model, token, retry, waktu, dan jumlah kandidat. Reservasi sebelum panggilan, rekonsiliasi penggunaan aktual, catat apakah usage tercatat atau diperkirakan. Kasus provider yang tidak bisa membatasi output harus ditolak untuk mode dengan batas keras. Retry terbatas untuk kegagalan sementara. Kegagalan berulang menunda pekerjaan tanpa mengganggu run interaktif.

## 4. Fase dan checklist

### DR-00 — Kontrak, izin, dan baseline

- [x] Definisikan kontrak v1 untuk scope pribadi/operator, jadwal, status, lifecycle kandidat, alasan gagal, dan batas anggaran. Matriks akses serta consent model ada di kontrak pengembangan.
- [x] Kunci desain migrasi aditif, indeks, dan klaim atomik untuk SQLite dan PostgreSQL. Implementasi dan uji migrasi masuk DR-01.
- [x] Siapkan fixture sintetis berisi preferensi eksplisit, kebiasaan berulang, konflik, fakta kedaluwarsa, sumber terhapus, tenant lain, dan instruksi yang tertanam di hasil tool.
- [x] Rekam baseline untuk jalur proposal dan ambang smoke test. Baseline recall, biaya aktual dan latensi produksi dibekukan di DR-06 sebelum pilot.
- [x] **Bukti:** `node --import tsx --test tests/dreaming-foundation.test.mjs` dari `apps/core`, 6 tes lulus. Typecheck core lulus. Kontrak dan fixture siap dipakai pengembang adapter dan UI.

### DR-01 — Scheduler dan kontrol backend

- [x] Implementasikan perhitungan jendela lokal, lintas tanggal dan DST. Gate menolak kerja di luar jendela, aktivitas foreground, idle yang belum tercapai, kehilangan izin, dan kuota habis.
- [x] Implementasikan penyimpanan pengaturan dan slot run melalui migrasi aditif Pro. PostgreSQL v9 dan SQLite v8 lulus uji ulang migrasi tanpa opt-in.
- [x] Tambahkan lease, fencing token, checkpoint, batas waktu yang bertahan setelah reclaim, dan satu tick scheduler yang diuji dengan runner fixture. Penyimpanan digest atomik dengan transisi selesai.
- [x] Implementasikan dan uji handler HTTP pengaturan berversi, riwayat dengan pagination, detail dan batal. Rute pribadi dan operator terpisah.
- [x] Uji fake clock untuk lintas tanggal, DST, batas jendela, idle dan aktivitas foreground yang muncul di tengah run. Dua worker, pembukaan ulang SQLite, stale lease, perubahan pengaturan, dan publikasi digest tunggal diuji pada jalur penyimpanan.
- [x] Hubungkan scheduler dan rute ke startup/shutdown Pro. Resolver menggunakan sesi akun yang onboarded, akses workspace pribadi, model Ollama loopback terpilih, query aktivitas actor dan discovery berkursor. Uji shutdown/resume dengan runner fixture.
- [x] Uji rencana query idle SQLite. Discovery menggunakan indeks pengaturan aktif. Aktivitas menggunakan indeks percakapan berdasarkan scope dan indeks run berdasarkan conversation ID. Uji query aktivitas PostgreSQL juga lulus.
- [x] **Bukti:** 13 tes gabungan Dreaming dan upgrade schema lulus. Satu jendela memakai satu slot, chat interaktif diprioritaskan, dan checkpoint pulih setelah shutdown. Penyimpanan watermark dan deduplikasi proposal lintas run masuk DR-02.

### DR-02 — Konsolidasi pribadi (MVP, proposal saja)

- [x] Ambil potongan bukti baru dalam scope. Teks identik dikirim sekali dan referensi masing-masing pesan dipertahankan. Jika tidak ada bukti baru, runner tidak memanggil extractor.
- [x] Pengguna dapat memberi atau mencabut izin per percakapan untuk workspace pribadi. Backend memastikan kepemilikan chat, workspace, aplikasi, dan tenant. Tidak ada pengikutsertaan chat secara otomatis.
- [x] Migrasikan izin sumber dan watermark per percakapan. Reader membatasi jumlah serta byte teks, mengecualikan pesan assistant/tool dan pesan buatan follow-up, menyamarkan pola kredensial, dan mengikat cursor ke versi izin. Uji SQLite dan PostgreSQL meliputi perubahan selama snapshot serta pencabutan/hapus sumber.
- [x] Sambungkan reader ke runner dan runtime dengan extractor injeksi. Terapkan batas gabungan lintas sumber dan periksa ulang izin. Simpan watermark, proposal, dan digest secara atomik di SQLite maupun PostgreSQL.
- [x] Sajikan usulan pending dan rujukannya lewat API baca dalam workspace pemilik. Usulan dengan izin sumber yang sudah dicabut disembunyikan.
- [x] Catat penolakan beserta reviewer, waktu dan alasan, dengan pemeriksaan revisi untuk mencegah keputusan bersamaan.
- [x] Terima usulan fakta, keputusan, pelajaran dan kendala sebagai memori proyek melalui transaksi yang memeriksa ulang revisi, bukti dan izin. Memori dengan judul yang sudah ada tidak ditimpa.
- [x] Hubungkan penerimaan preferensi ke memori pengguna Engine dalam transaksi review, dengan tes SQLite dan PostgreSQL lintas tenant.
- [ ] Sediakan alur review di UI, termasuk bukti yang diperiksa ulang izinnya, persetujuan dan penolakan. Implementasi dan tes terarah tersedia, menunggu verifikasi penuh serta uji browser live.
- [x] Hubungkan adapter Ollama lokal ke runner dengan opt-in pengguna per workspace. Gunakan model yang dipilih eksplisit, batasi ukuran bukti dan anggaran konteks/generasi, validasi metrik aktual, dan propagasikan pembatalan.
- [x] Tambahkan adapter Antigravity dengan scope akun pemilik, model pilihan, batas output, validasi bukti, dan tes gateway tiruan.
- [x] Sediakan pilihan seluruh provider Viper di UI dan uji model dengan bukti sintetis sebelum menyimpan pengaturan aktif. Gateway menggunakan scope akun pemilik, batas output dan validasi hasil; Ollama tetap menggunakan transport lokal. Uji lintas provider saat ini memakai gateway tiruan.
- [ ] Sediakan kontrol opt-in provider dan izin per percakapan di UI, dengan penjelasan pengiriman ke Google saat memilih Antigravity. Implementasi dan tes terarah tersedia, menunggu verifikasi penuh serta uji browser live.
- [x] Uji Antigravity langsung dengan data sintetis, termasuk respons valid, bukti kutipan, dan pemakaian token. Respons JSON dalam blok kode juga didukung.
- [x] Jalankan smoke test Ollama 0.31.1 dengan model lokal `qwen2.5:3b-instruct-q4_0`. Satu fakta sintetis menghasilkan draft dengan kutipan yang cocok dan pemakaian di dalam batas 4.096 token.
- [x] Jalankan eval fixture sintetis dengan adapter setelah review dan tindakan proposal tersedia. Baseline Gemini 2.5 Flash 2/4, kemudian 3/4. Setelah instruksi ekstraksi diperjelas, lima run berturut-turut masing-masing mencapai 4/4 dengan empat usulan berkutipan valid; satu panggilan evaluasi menghabiskan 1.203–1.241 token. Bukti di luar scope disaring sebelum model dipanggil; isolasi diuji terpisah pada SQLite dan PostgreSQL. Ini sampel kecil pada satu fixture dan satu model, bukan bukti kualitas produksi.
- [x] Gunakan paket bukti kecil: tipe catatan, pernyataan, sumber, waktu bukti, masa berlaku, potensi konflik, dan tindakan usulan. Preferensi eksplisit memerlukan bukti langsung. Kebiasaan hasil inferensi memerlukan pengulangan lintas percakapan, mengikuti aturan behavior learning.
- [x] Pakai jalur proposal untuk fakta, keputusan dan preferensi. Konflik, duplikasi persis dan kandidat usang ditampilkan sebagai flag yang dapat ditandai sudah diperiksa. Tidak ada penghapusan, penggabungan, atau overwrite otomatis di MVP.
- [x] Simpan alasan usulan dan keputusan reviewer agar usulan yang ditolak tidak muncul lagi tanpa bukti baru. Saat diterima, periksa ulang revisi serta akses ke catatan dan sumber.
- [ ] **Lulus jika:** recall pada fixture menunjukkan manfaat dibanding baseline, usulan dapat ditelusuri ke bukti, dan uji kebocoran lintas akun/tenant menghasilkan nol temuan.

### DR-03 — Audit instalasi (read-only)

- [x] Mulai dari ledger terstruktur. Pisahkan model error, provider/network, tool error, follow-up dan hasil pemanggilan tool restart. Tandai sampel di bawah 10 kejadian.
- [x] Buat fingerprint per jenis temuan. Sertakan jumlah kejadian, denominator, periode, versi aplikasi, rujukan bukti aman dan rekomendasi. Tidak menghasilkan kesimpulan tren dari sampel kecil.
- [x] Batasi audit pada 7 hari dan 1.000 kejadian terbaru per sumber. Data audit hanya memuat status dan ID, tanpa prompt, argumen tool atau log mentah.
- [x] Jadwalkan audit operator melalui worker dan simpan satu digest per jendela. Pekerjaan interaktif mendapat prioritas.
- [ ] **Lulus jika:** audit dapat menunjukkan contoh seperti “restart berhasil, follow-up gagal validasi model”, menyertakan alasan yang tercatat, dan tetap menyatakan detail yang belum diketahui.

### DR-04 — Pengaturan UI dan Morning Digest

- [ ] Pisahkan pengaturan pribadi dari panel audit operator. Tampilkan jadwal dalam zona pengguna, preview jendela berikutnya, opsi berhenti, pilihan model yang sah, dan estimasi batas biaya.
- [x] Tampilkan jadwal tersimpan dan preview jendela personal, penghentian run personal, serta panel audit operator terpisah.
- [x] Tampilkan status gate saat ini termasuk alasan belum berjalan, status run, alasan gagal, penggunaan token, bukti terotorisasi, serta saran yang menunggu review. Verifikasi browser terautentikasi tetap bagian dari kriteria kelulusan.
- [x] MVP menggunakan digest di UI. Pengiriman ke channel eksternal menjadi opt-in terpisah setelah keanggotaan, tujuan pengiriman, dan sanitasi bisa divalidasi.
- [ ] **Lulus jika:** pengaturan akurat setelah reload, pengguna lain tidak dapat membuka digest, dan kegagalan background tidak mengganggu chat interaktif.

**Validasi snapshot 28 November 2026:** setelah perbaikan lint diintegrasikan, pemeriksaan core melaporkan 0 pelanggaran dan 346 tes UI lulus. `npm run verify` belum lulus: tes core melaporkan 468 lulus, 2 gagal, 2 dibatalkan dan 2 dilewati; tes browser native mengalami timeout 90 detik dan file tes mencapai batas 150 detik. Uji API Dreaming tambahan lulus dan membuktikan akun kedua tidak dapat membuka workspace dan digest pengguna pertama maupun membuka digest tersebut melalui workspace sendiri. Uji tersebut memakai identitas sesi fixture, bukan browser dengan autentikasi nyata. Audit belum dapat membuktikan hasil restart fisik atau menghubungkannya secara pasti dengan kegagalan follow-up karena ledger terstruktur belum mencatatnya.

### DR-05 — Kandidat self-improvement terisolasi (pilot operator)

- [x] Sajikan triase deterministik read-only dari status audit terstruktur kepada operator. Setiap temuan ditandai perlu reproduksi; ini belum membuat proposal evolution atau menjalankan perubahan.
- [x] Paparkan triase yang sama ke agen melalui `evolution_triage`, khusus operator dan hanya ketika audit instalasi diaktifkan. Instruksi agen mewajibkan reproduksi sebelum menggunakan jalur proposal evolution; aksi penulisan tetap melalui policy approval yang sudah ada.
- [x] Uji akses triase: pengguna non-operator ditolak, audit yang belum diaktifkan tidak dibaca, dan triase hanya melakukan query baca. Policy tetap meminta approval untuk `evolution_propose` dan `evolution_prepare`.
- [x] `evolution_propose_from_audit` membuat usulan investigasi melalui policy approval, menyimpan fingerprint dan rujukan peristiwa secara terikat scope, menolak duplikasi, dan membatasi lima usulan audit aktif per pengguna. Usulan tersebut secara eksplisit belum dianggap tereproduksi.
- [x] Tolak pembuatan worktree untuk usulan audit sampai evaluator baseline/kandidat terisolasi tersedia. Uji regresi memastikan penolakan tidak membuat worktree.
- [ ] Hubungkan temuan yang sudah direproduksi ke proposal evolution yang membutuhkan approval, tanpa melewati batas policy. Triase saat ini tidak membuat worktree, mengedit kode, atau menjalankan evaluasi.
- [ ] Terima temuan terstruktur yang bisa direproduksi. Bentuk proposal deterministik dengan base commit/tree, dampak, batas scope, dan izin eksperimen. Triase boleh otomatis dalam mode operator yang sudah diaktifkan. Penerapan perubahan dan evaluasi harus melalui jalur evolution yang sudah diautorisasi.
- [ ] Gunakan `evolution_propose → evolution_prepare → evolution_evaluate`. Bila engine menyediakan beberapa mekanisme worktree, pilih satu pemilik lifecycle. Jangan membuat salinan worktree kedua lewat MCP OS.
- [ ] Batasi jumlah kandidat terbuka, waktu, ukuran diff dan akses. Evaluasi pada kandidat dan baseline menggunakan harness yang dipin. Proteksi sistem evaluasi, izin, kredensial dan konfigurasi rilis dari perubahan oleh kandidat. Jika isolasi yang dibutuhkan tidak tersedia, simpan proposal saja.
- [ ] Jalankan pemeriksaan yang relevan dan tes yang mereproduksi temuan. Simpan hasil gagal dengan batas retensi, lalu bersihkan hanya artefak yang tercatat milik run. Setelah perubahan base, tree kandidat atau versi evaluator, review lama perlu evaluasi ulang.
- [ ] Sajikan review keputusan yang terikat revisi, bukti, dan tree. Approval kandidat menyatakan hasil review. Merge, deploy, dan restart masing-masing operasi eksplisit di jalur operator yang sesuai.
- [ ] **Lulus jika:** kandidat meningkatkan satu skenario nyata dibanding baseline, kerusakan baru gagal evaluasi, serta tidak ada perubahan pada checkout aktif atau layanan berjalan.

**Validasi 29 November 2026:** `evolution_triage` lulus uji terarah. `npm run verify` mencapai 0 pelanggaran core dan 347 tes UI lulus; tes core 470 lulus, 2 gagal, 2 dibatalkan, 2 dilewati. Tes browser native dan file tesnya kembali mengalami timeout 90/150 detik. Evaluasi perbandingan baseline dan kandidat DR-05 masih belum tersedia.

**Lanjutan 29 November:** proposal investigasi audit tersimpan dan diuji pada SQLite serta PostgreSQL; proposal duplikat ditolak dan worktree ditahan tanpa evaluator pembanding. Pemeriksaan lingkungan tidak menemukan perintah Docker, sehingga evaluasi terisolasi dan pembuktian kandidat nyata belum dapat dijalankan di mesin ini. Verifikasi terbaru: core lint 0, UI 347 lulus; tes core 475 lulus, 2 gagal, 2 dibatalkan, 2 dilewati, dengan timeout browser native 90/150 detik. DR-05 tetap terbuka.

### DR-06 — Eval, pilot, dan batas rilis

- [ ] Jalankan eval pasangan dengan konfigurasi sama: Dreaming mati vs Dreaming aktif dengan proposal yang telah ditinjau. Ukur akurasi recall, proporsi proposal dengan bukti yang valid, tingkat konflik/duplikat, keberhasilan tugas, token per usulan yang diterima, serta latensi run interaktif. Laporkan jumlah sampel dan hasil negatif yang bermakna.
- [ ] Untuk pilot awal, rekomendasi minimum: nol kebocoran scope, nol perubahan tanpa review, nol publikasi ganda saat crash, nol overrun terhadap batas yang bisa ditegakkan, dan tidak ada regresi pada suite wajib. Kunci target manfaat serta batas p95 sebelum pilot, lalu jangan mengubahnya agar hasil terlihat bagus.
- [ ] Verifikasi migrasi dan recovery di SQLite serta PostgreSQL. Verifikasi restart pada protokol worker, termasuk proses terputus setelah model selesai namun sebelum hasil tersimpan. Uji transport UI autentikasi lintas akun.
- [ ] Jalankan `npm run verify` dan eval §12.11 yang relevan, pisahkan kegagalan baseline dari regresi yang diperkenalkan. Simpan bukti tiap checklist, berupa perintah, data fixture dan status aktual. Rilis pilot di balik toggle mati dan ukur biaya/kualitas sebelum perluasan.
- [ ] **Lulus jika:** operator bisa menghentikan Dreaming dan chat tetap berjalan. Bukti menunjukkan peningkatan yang mencapai target atau fitur tetap opt-in dengan alasan yang dicatat.

## 5. Pembagian kerja

| Jalur | Pemilik perubahan | Kapan mulai |
| --- | --- | --- |
| Fondasi | `dreaming/` bagian kontrak, waktu, storage, migrasi dan wiring lifecycle. Satu pemilik untuk registrasi rute dan startup. | DR-00 lalu DR-01 |
| Pembelajaran | `dreaming/memory/` dan adapter tipis ke learning/recall. Pemilik modul lama hanya mengubah API jika kontrak memang kurang. | Setelah kontrak DR-00 tersedia. Buat fixture sebelum scheduler selesai. |
| Audit | `dreaming/audit/` beserta adaptor baca metrik. | Setelah scope dan kontrak DR-00 tersedia. |
| UI | Pengaturan, status dan digest dengan mock yang mengikuti kontrak versi yang sama. | Setelah payload DR-00 dikunci. Sambungkan ke API saat DR-01 selesai. |
| Evolution | Adapter temuan ke `evolution/`. Review/evaluasi mengikuti pemilik lifecycle yang sudah ada. | Setelah temuan DR-03 stabil dan evaluasi pilot disetujui. |

Gunakan `work_claims` dan `work_claim` untuk file bersama. Jika pengembangan dilakukan paralel, gunakan worktree pengembang yang terpisah. Worktree tersebut berbeda dari worktree kandidat yang dibuat oleh fitur. Mulai dengan satu batch vertikal kecil: **DR-00 → DR-01 dengan runner fixture → DR-02 dan DR-04 untuk satu scope pribadi**. Audit instalasi dan eksperimen kode punya rollout terpisah.

