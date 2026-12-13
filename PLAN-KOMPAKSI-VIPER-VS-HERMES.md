# Plan kompaksi Viper vs Hermes

**Draf diskusi · 13 Desember 2026**

## 1. Keputusan yang diusulkan

Targetnya Viper mengungguli **Hermes Agent** pada tugas panjang yang memerlukan fakta dari konteks lama. Ukur jawaban benar, bukti bahwa sumbernya dipakai, dan biaya sampai tugas selesai. Jumlah token yang tersisa setelah kompaksi adalah metrik pendukung.

Mulai dari **mengunci benchmark dan menemukan titik fakta hilang**, lalu perbaiki ekstraksi fakta dan perlindungan catatan model secara terpisah. Setelah itu uji pemulihan dengan pembaca arsip yang sudah ada. Tambahkan tool atau state baru hanya bila hasil uji menunjukkan jalur yang lebih sederhana masih gagal.

| Urutan | Pekerjaan | Pertanyaan yang harus terjawab |
| --- | --- | --- |
| 0 | Kunci grader dan tangkap baseline | Pada putaran mana fakta hilang, dan apakah hilangnya fakta mengubah jawaban? |
| 1A | Perbaiki ekstraksi fakta dari hasil tool | Apakah nilai kecil, ID, dan penunjuk file bertahan dalam jatah yang sama? |
| 1B | Lindungi catatan model secara terbatas | Apakah menyimpan catatan yang benar mengurangi kesalahan dan baca ulang? |
| 2 | Pulihkan bukti dengan rujukan langsung | Apakah model bisa menemukan satu bagian yang diperlukan tanpa menjalankan ulang tool? |
| 3 | Uji catatan kerja yang dapat diverifikasi | Setelah dua siklus kompaksi, apakah tugas berulang masih perlu menghitung atau membaca ulang? |
| 4 | Bandingkan dengan Hermes | Apakah Viper lebih akurat pada tugas dan anggaran yang setara? |

## 2. Yang sudah diketahui

- **Viper sudah mendahulukan output tool.** Tahap pertama memadatkan hasil tool biasa. Tahap berikutnya bisa mengganti teks assistant dengan `[Assistant text compacted]` sekaligus memadatkan argumen tool. Pada tekanan lebih tinggi, ringkasan hasil tool bisa turun lagi menjadi header. Kandidat perubahan ada pada **kapan catatan assistant kehilangan isi** dan **fakta mana yang bertahan**, termasuk saat ringkasan turun menjadi header.
- **Angka kecil punya tiga jalur untuk hilang.** Ekstraktor memakai 240 karakter awal, lalu memilih sampai enam baris dengan prioritas locator, status/error, dan angka. Pola angka mencocokkan bilangan bulat tiga digit ke atas atau alamat IPv4. Baris seperti `value: 84` di luar cuplikan bisa terlewat. Hasil kecil juga bisa langsung menjadi header karena ekstraksi baru dicoba di atas 2.000 byte konten terukur. Kompaksi antargiliran mempunyai jalur terpisah yang mengambil sampel awal dan akhir riwayat.
- **Viper sudah punya dua mekanisme recall.** Engine bisa menyisipkan ulang field JSON yang cocok dengan tugas. Pro punya `conversation_read(conversationId, messageId, offset)` untuk mengambil teks atau JSON pesan tool yang tersimpan, dengan paging dan redaksi. Pencarian kata kunci yang mengantar model ke arsip terbatas pada teks user dan assistant. Untuk run aktif, celah yang perlu diuji adalah **menemukan ID pesan yang tepat, memilih halaman, dan memakai bukti itu**. Arsip bisa berisi preview bila output sudah dipotong sebelum masuk engine.
- **Tiga mekanisme Hermes perlu dibedakan.** Pre-pass memangkas hasil tool lama sambil melindungi hasil yang belum dijawab. Mode `lean` merangkum bagian lama, mempertahankan identitas penting, dan memberi penunjuk `session_search`. Pada scorecard 19 September 2026, angka **+32 poin** berasal dari eksperimen Jev yang menyimpan teks user dan assistant secara verbatim. Recall Jev **75,5% dengan 115 ribu token tersisa**, dibanding **43,3% dengan 55 ribu** pada Hermes dengan pencarian dimatikan. Hermes dengan satu kesempatan recovery mencapai **78,9% dengan 55 ribu token** pada scorecard yang sama. Ini alasan menguji retensi catatan dengan jatah dan memakai Hermes dengan recovery sebagai pembanding utama. [Kompaksi Hermes](https://hermesagent.com/docs/developer-guide/context-compression-and-caching) · [Scorecard kompaksi Hermes](https://github.com/NousResearch/hermes-agent/blob/main/evals/compaction/results/SCORECARD-2026-09-19-jev.md)

Titik awal audit lokal adalah Pro `a4b5e31`, source engine `74b1e1b`, dan paket engine di Pro ber-SHA awalan `a5fd35ef4d91bab9`. Rekam ketiganya terpisah dari build DG. [Tahapan kompaksi](../viper-engine/src/agent/context/intra-turn.ts) · [Ekstraktor fakta](../viper-engine/src/agent/context/key-facts.ts) · [Metadata paket engine](apps/core/vendor/engine.json) · [Pembaca arsip Pro](apps/core/src/conversations/reader.ts) · [Batas output sebelum masuk engine](apps/core/src/server/mcp-output.ts)

Cek lokal pada satu teks sintetis menemukan bahwa `value: 84` di luar cuplikan hilang saat diekstrak, sedangkan `value: 184` tetap terlihat. Pembaca arsip bisa merender `value: 84` dari blok teks yang tersimpan. Ini membuktikan dua perilaku kode pada contoh tersebut. Untuk menjelaskan hasil Haiku, kita masih perlu melacak fakta pada ledger run DG.

Pelajaran dari V3 ikut dibawa. Penurunan target kompaksi pernah membuat probe retensi turun **5/5 → 0/5**. Pada uji dua tugas dokumen, pilot preview 4 KiB menaikkan panggilan yang tercatat dari **5 ke 6** dengan **+16% token input**. Pisahkan perubahan retensi dari perubahan target token supaya penyebabnya bisa diukur. [Status dan hasil uji V3](PLAN-PENINGKATAN-VIPER-V3.md)

## 3. Tahap 0 — Buktikan penyebab dan kunci baseline

**DG** mengumpulkan konfigurasi, SHA paket, ID run, status, dan catatan usage untuk enam percobaan Haiku yang disebut **1/6**. Cocokkan juga prompt, model, effort, status Native Tool Search, batas langkah, dan definisi lulus. Percobaan yang bukti kanoniknya belum tersedia diberi status **belum terverifikasi**.

**Lokal** memakai grader berbasis `runId` yang sudah masuk repo. Lulus 55-hop mensyaratkan status `completed`, nilai `total/code/hops` tepat, serta bukti berhasil membaca START dan 55 modul mengikuti rantai. Nomor yang benar dari jawaban `partial` dicatat terpisah. Runner repo saat ini menjalankan DeepSeek. Tambahkan profil Haiku dan Sonnet dengan fixture, grader, dan aturan pembacaan yang sama. Audit runner lama DG dengan aturan itu. Simpan keputusan tiap run dan alasan gagal, termasuk batas langkah, tool gagal, penolakan fixture, data sudah hilang sebelum kompaksi, dan jawaban salah meski bukti terlihat. [Runner 55-hop](apps/core/scripts/eval/dg-ledger-benchmark.mjs) · [Grader kanonik](apps/core/scripts/eval/ledger-grade.mjs)

Untuk setiap kegagalan, bandingkan lima titik berikut pada contoh tersanitasi yang sama.

| Titik | Bukti yang diperiksa |
| --- | --- |
| 1. Hasil tool pertama | Nilai dan penunjuk ke modul berikutnya benar-benar dikembalikan. |
| 2. Pesan kanonik di database | Field tersimpan utuh atau sudah menjadi preview/pointer. |
| 3. Payload model sebelum dan sesudah kompaksi | Field terlihat, berada di ringkasan, hanya punya rujukan, atau hilang. Catat tahap, byte, dan ID sumber. |
| 4. Panggilan pemulihan | Model memakai rujukan yang valid dan menerima potongan yang memuat field. |
| 5. Jawaban | Pisahkan kegagalan retensi, kegagalan mengambil bukti, dan kesalahan hitung atau sintesis. |

Replay offline di tiga kondisi. Pertama, riwayat utuh sebagai kontrol batas kemampuan model. Kedua, proyeksi kompaksi berjalan. Ketiga, kandidat dengan satu perubahan per arm. Paksa minimal dua batas kompaksi di fixture diagnostik dan pastikan event benar-benar terjadi. Jalankan juga 55-hop dengan budget normal untuk menguji alur produksi.

## 4. Desain kandidat

### 1A — Simpan fakta yang murah dan bisa dicek

- Uji prioritas baris berstruktur, ID, path, angka bertanda dan desimal, serta locator revisi yang dipilih dari isi asli. `value: 84`, `next: …`, dan `kode_akhir: …` adalah contoh fixture. Pakai format struktur yang mengenali label Unicode dan nilai literal agar pola bahasa tugas tidak menentukan apakah fakta bisa tersimpan. Locator pemulihan, status, dan error penting tetap punya prioritas.
- Uji **6 dan 12 baris** dengan batas byte tetap sebagai ablation. Mulai dari **maksimal 1,5 KiB UTF-8 per ringkasan** dan tetap harus lebih kecil dari konten asal. Ukur juga batas agregat per prompt. Pakai kutipan persis dan asal pesan untuk angka, path, hash, dan ID. Nilai dipotong hanya bila ada penanda pemotongan serta jalur untuk melihat sumbernya.
- Uji tiga tempat yang berbeda. Hasil di bawah ambang ekstraksi, ringkasan intra-turn saat turun menjadi header, dan cuplikan antargiliran saat fakta berada di tengah prefix. Perbaiki jalur yang terbukti menghilangkan fakta bernilai. Pisahkan data yang hilang sebelum ingestion sebagai temuan W2-B1.

**Gate:** target **100% kecocokan** untuk fakta yang ditandai wajib dan masih muat di fixture deterministik, dengan provenance jelas. Untuk fakta di luar jatah, yang diuji adalah keterbacaan rujukan. Sertakan data Indonesia, Inggris, label non-Latin, angka 1–2 digit, penulisan desimal berbeda, serta log/status yang bising. Cek tugas pendek sebagai kontrol pertumbuhan token.

### 1B — Pertahankan catatan model dengan jatah

- Cari dulu catatan assistant yang benar-benar pernah dikirim sebelum kompaksi dan cocok dengan bukti tool. Jika model tidak menulis catatan, pindahkan fokus kasus itu ke 1A dan pemulihan. Pisahkan kompaksi argumen tool dari penghapusan teks assistant di kandidat. Eksperimen awal melindungi pesan assistant biasa **hingga 1 KiB per catatan dan 4 KiB total per run aktif**. Pilih dengan aturan deterministik dan usahakan fakta terbaru yang punya kaitan dengan hasil tool tetap terlihat. Angka ini jatah uji.
- Pertahankan hasil tool terakhir yang belum ditanggapi selama muat. Saat jatah ketat, kecilkan hasil lama yang bisa dipulihkan dan catatan yang berulang. Jaga bukti error, revisi, status belum pasti, serta pasangan tool use/result. Catatan model adalah ringkasan kerja yang perlu rujukan bila dipakai untuk keputusan penting.
- Ukur jumlah rewrite prefix dan bandingkan byte proyeksi setelah restart. Jika format render berubah, versioning harus menjaga checkpoint lama bisa diputar ulang dengan aturan semula. Periksa Anthropic Native Tool Search pada perjalanan panjang dan recovery setelah restart untuk menjaga pairing wire.

**Gate:** jatah berhenti tumbuh setelah batas dicapai, tail penting masih terlihat, dan hasil uji multi-kompaksi melewati target kualitas. Kandidat `1A` dan `1B` boleh dipakai sendiri bila kombinasi menambah biaya tanpa menaikkan kualitas.

### 2 — Beri rujukan yang langsung bisa dibaca

1. Eksperimen pertama menambahkan satu rujukan stabil untuk hasil tool penting yang diringkas atau diubah ke header. Sambungkan ke `conversation_read` dan uji apakah model berhasil menggunakan `messageId` dan paging dalam satu baca terarah. Uji juga posisi rujukan agar tetap bisa ditemukan setelah kompaksi berikutnya.
2. Bila model masih perlu terlalu banyak putaran, pertimbangkan `context_recall(ref)` dengan kontrak kecil. `ref` menunjuk pesan atau potongan kanonik, dan scope datang dari runtime. Batasi versi awal ke actor, app, tenant, percakapan aktif, dan run yang berhak dibaca. Kembalikan asal data, potongan teks/JSON, status pemotongan, dan penunjuk halaman. Mulai dari **4 KiB per respons**. Target satu operasi recall untuk satu fakta yang memang terindeks.
3. Baca arsip tanpa mengulang tool atau menjalankan path dari isi pesan. Bila yang tersimpan hanya preview, nyatakan bagian mana yang tersedia. Hubungkan overflow hanya melalui mekanisme penyimpanan yang memang membuktikan hak akses dan integritas. Terapkan redaksi sebelum paging, deduplikasi pembacaan dalam run, dan batas respons serta jumlah panggilan. Konten lama masuk sebagai data historis dengan asal yang jelas.
4. Uji pencarian kata bila pengguna tidak tahu ID atau rujukan sudah keluar dari konteks. Mulai dari run atau percakapan yang sama. Pertimbangkan indeks teks baru setelah recall langsung gagal memenuhi suite pencarian. `session_search` Hermes menjadi pembanding untuk jalur penemuan ini. [Penyimpanan dan pencarian sesi Hermes](https://hermesagent.com/docs/user-guide/sessions)

**Gate:** pembaca mengembalikan **100% potongan yang benar** untuk rujukan valid dengan data tersimpan pada suite deterministik. Model mencapai **≥95% exact recall** pada suite end-to-end yang dibekukan. Uji SQLite dan PostgreSQL, pemulihan setelah restart, ID salah, cross-actor/app/tenant/run, percakapan terhapus, redaksi lintas halaman, dan teks arsip yang mencoba memberi instruksi. Target **0 akses lintas scope, 0 re-eksekusi, dan 0 perubahan approval**. Laporkan hit rate penemuan dan kecocokan nilai secara terpisah.

### 3 — Catatan kerja hanya untuk data yang bisa ditelusuri

Tahap ini bersyarat. Mulai bila `1–2` masih memunculkan baca ulang atau salah akumulasi pada tugas rekonsiliasi. Uji state kecil berisi item yang sudah ditangani, revisi sumber, nilai terkonfirmasi, dan yang masih tertunda. Total dihitung dari item dengan sumber yang dapat diperiksa. Untuk tugas umum, gunakan catatan kerja dengan budget dan rujukan sebagai hipotesis, keputusan, atau pekerjaan tersisa.

Jika state perlu disimpan, kaitkan ke jurnal run dan verifikasi update idempoten, restart, retry, rollback, serta dua hasil dari revisi yang berbeda. Jangan memberi perlakuan istimewa pada kata `hop`, nama fixture, atau nilai oracle. Bandingkan dengan cara sederhana memakai tool hitung atau laporan deterministik ketika inputnya sudah terstruktur.

## 5. Bukti angka dan aturan menang

| Tingkat | Pembanding | Keluaran |
| --- | --- | --- |
| Diagnostik offline | Riwayat utuh, Viper saat ini, lalu 1A / 1B / 1A+1B / recall. Fixture dan budget sama. | Fakta terlihat atau dapat dipulihkan setelah ≥2 kompaksi, stabilitas cache dan checkpoint, serta token estimasi. |
| Screening live Viper | Haiku, Sonnet, DeepSeek × 3 run × baseline/kandidat = **18 run per skenario**. | Sinyal dampak dan alasan gagal. Pakai tugas 55-hop serta minimal satu replay tugas nyata. |
| Konfirmasi Viper | **6 pasangan per model** pada fixture 55-hop yang sama. Jalankan pembanding dan kandidat dengan state baru setiap run. | Haiku **≥5/6**. Sonnet dan DeepSeek **6/6** masing-masing. Jika baseline model lain di bawah 6/6, tetap laporkan hasil dan target ini terpisah. |
| Head-to-head Hermes | Versi Hermes dipin. Mulai dari ≥30 **kasus independen** yang dibekukan pada keluarga retensi/recovery dengan ≥3 run per kasus stokastik. | Estimasi selisih berpasangan dan interval 95% dengan resampling pasangan pada tingkat tugas. Ulang satu fixture mengukur variasi model tanpa menambah jumlah kasus independen. |

Ragam holdout mencakup 55-hop atau rantai sejenis, keputusan yang dikoreksi setelah beberapa giliran, error dan revisi tepat, log/CSV/teks panjang, data lama yang bertentangan dengan data terbaru, restart/resume, dan kontrol tanpa kompaksi. Ukur pencarian detail dari percakapan sebelumnya milik pengguna pada jalur cakupan terpisah. Laporkan fitur yang belum terukur atau belum didukung pada masing-masing sistem. Izin dan aksi eksternal disimulasikan pada fixture yang terisolasi. Uji jawaban membutuhkan bukti yang relevan, dan penilai mengambil jawaban dari catatan kanonik. Seluruh set dibekukan sebelum memilih kandidat.

Jalankan dua jenis perbandingan Hermes. **Konfigurasi rilis** memakai kebijakan asli masing-masing untuk mengukur pengalaman pengguna. **Tekanan setara** menyamakan model/provider, effort sebisa mungkin, fixture dan tool baca, serta batas input/output, langkah, dan waktu. Pastikan kedua sisi mengalami kompaksi pada tes retensi. Acak urutan di dalam pasangan dan reset workspace. Catat beda routing model, tool yang tidak bisa disetarakan, summarizer tambahan, urutan eksekusi, dan cold/warm berdasarkan usage provider. Di uji recall terkontrol beri kedua sisi **maksimal satu kesempatan pemulihan**. Di uji natural pakai batas run yang sama dan hitung setiap pemulihan. Bekukan aturan untuk gangguan provider sebelum mulai dan simpan seluruh percobaan ulang.

**Anggaran Viper dibanding baseline.** Median token input + output per tugas **maksimal +10%**, dihitung bersama permintaan tambahan untuk ringkasan, recall yang memicu model, dan retry. Laporkan juga fresh input, cache read/write, biaya per tugas yang lulus, langkah model, serta p50/p95 durasi. Laporkan penggunaan yang kosong sebagai tidak terukur. Tugas gagal tetap masuk biaya total. Bila akurasi setara, pilihan diprioritaskan berdasarkan biaya dan putaran yang lebih rendah.

**Syarat klaim unggul.** Di suite konteks yang didefinisikan, capai **≥90% completion** dan interval 95% untuk selisih berpasangan seluruhnya di atas nol. Target praktis **+10 poin persentase** bila Hermes ≤90% atau **≥20% penurunan relatif tingkat gagal** bila Hermes >90%. Pada kualitas setara, target **p95 ≤1,10×** dan **biaya per tugas lulus ≤1,15×** terhadap Hermes. Jika sampel belum cukup atau model setara belum tersedia, hasil berstatus **belum konklusif**. Klaim di luar retensi/recovery mengikuti evaluasi engine lengkap dengan target **120 tugas unik dan 30 holdout**. [Kontrak evaluasi engine R2](../viper-engine/docs/evaluation-plan.md) · [Protokol capture dan pembanding](../viper-engine/evals/comparison/README.md)

## 6. Pengerjaan, rilis, dan bahan diskusi

- **Viper DG** mengumpulkan bukti lama dan menjalankan runner yang memakai grader kanonik bila versi paket dan kapabilitas model sudah dipastikan. **Engine lokal** mengerjakan proyeksi, ekstraksi, dan checkpoint di `src/agent/context`. **Pro lokal** menguji rujukan dengan pembaca arsip yang ada dan mengukur dampak pada katalog tool. Jalankan evaluasi Hermes di lingkungan terpisah dengan fixture tersanitasi.
- Ablation dijalankan lewat runner atau konfigurasi tes. Kandidat rilis dipilih setelah gerbang kualitas, isolasi, durabilitas, dan biaya lulus. Kemas engine, pin SHA di Pro, lalu uji paket yang benar-benar akan dijalankan. Rollout dan pengembalian versi dilakukan pada level build dengan checkpoint lama tetap terbaca. Gunakan canary implementasi hanya bila manfaatnya menuntut pengukuran lanjutan di lalu lintas nyata.
- Simpan manifest, hash fixture/oracle, raw metrics per run, alasan gagal, dan metode interval di `artifacts/evals`. Isi arsip nyata perlu disanitasi. Tambahkan penghitung compaction, fakta dan rujukan, recall hit/miss/loop, serta usage per fase tanpa mencatat isi sensitif ke log.

**Untuk disepakati saat diskusi**

1. Jadikan `0 → 1A → 1B` sebagai pekerjaan pertama. Putuskan `context_recall` setelah mengukur `conversation_read` dengan rujukan.
2. Gunakan **55-hop + rekonsiliasi/log nyata yang tersanitasi + tugas dengan koreksi fakta** sebagai set awal. Pilih model/provider yang betul-betul tersedia di kedua sistem sebelum mengunci benchmark Hermes.
3. Setujui **+10% plafon token**, syarat lulus per model, dan gerbang klaim terhadap Hermes sebelum tuning. Bila akurasi naik tetapi biaya melampaui batas, bawa tradeoff ke diskusi terpisah.

---

## 7. Review Gemini & Masukan Teknis Hasil Verifikasi Kode (Untuk Penilaian Final Claude)

**Reviewer:** Gemini · **Tanggal:** 13 Desember 2026 · **Status Penilaian:** **Mayoritas Setuju (~90%)**, dengan **5 koreksi/tambahan tingkat kode** yang wajib diputuskan Claude sebelum mengunci Tahap `0 → 1A → 1B → 2`.

### A. Poin yang Sudah Tepat dan Disetujui Penuh

1. **Urutan kausal & disiplin anti-bloat (`0 → 1A → 1B → 2 → 3 → 4`):** Mengunci grader + melacak 5 titik kehilangan fakta terlebih dulu, menguji `1A` dan `1B` secara terpisah (ablation satu variabel per arm), serta memaksimalkan `conversation_read` sebelum menambah tool baru `context_recall(ref)` maupun state Tahap `3` sudah sangat tepat.
2. **Pembanding Hermes yang jujur:** Memakai Hermes *dengan 1 kesempatan recovery* (`78,9% @ 55k token`) sebagai baseline target utama — bukan Hermes tanpa search (`43,3%`) — mencegah klaim kemenangan semu.
3. **Isolasi perubahan retensi vs target kompaksi:** Memisahkan perbaikan ekstraksi/retensi dari pergeseran `compactAtTokens` selaras dengan temuan regresi V3 (`5/5 → 0/5`).

### B. Lima Temuan Verifikasi Kode yang Perlu Diputuskan Claude

#### 1. [KRITIS — Confound Tahap 0 & 2] Runner 55-hop saat ini mematikan & memblokir `conversation_read`
Pada [`apps/core/scripts/eval/dg-ledger-benchmark.mjs`](apps/core/scripts/eval/dg-ledger-benchmark.mjs):
- Baris `79` menyetel `VIPER_CONVERSATION_HISTORY_ENABLED: "false"`, sehingga tool `conversation_read` tidak terdaftar sama sekali saat benchmark berjalan.
- Baris `96–114` (`observeModel`) membatasi tool hanya ke `statusTools` + `{"os__os_file_read", "os__os_grep"}` dan langsung menggagalkan panggilan model (`code: "unsupported"`, `retryable: false`) bila model memanggil tool lain (termasuk `os__conversation_read`).
- **Usul keputusan untuk Claude:** Pisahkan eksplisit dua mode pada runner 55-hop: **(a) Pure Retention Arm** (history tetap `false`, murni menguji `1A`/`1B`) dan **(b) Retention + Archive Recovery Arm** (`VIPER_CONVERSATION_HISTORY_ENABLED: "true"` + izinkan `os__conversation_read` di `observeModel`, sambil tetap melarang baca ulang file modul di luar urutan rantai). Tanpa pemisahan ini, Tahap 2 tidak dapat diuji pada fixture 55-hop.

#### 2. [KRITIS — Celah `1A`] Dua jalur di `intra-turn.ts` dan `prepare.ts` yang membuat perbaikan `key-facts.ts` tetap terhapus pada 55-hop
Verifikasi pada [`../viper-engine/src/agent/context/intra-turn.ts`](../viper-engine/src/agent/context/intra-turn.ts) dan [`../viper-engine/src/agent/context/prepare.ts`](../viper-engine/src/agent/context/prepare.ts) menunjukkan:
- **Ambang bawah `MIN_SUMMARY_OMITTED_BYTES = 2000` (`intra-turn.ts:11, 28`):** Prompt 55-hop memerintahkan `os_grep` per file untuk `value:`, `next:`, dan `kode_akhir:`. Hasil `os_grep` satu modul umumnya berukuran **< 2.000 byte**, sehingga pada Stage 1 `compactedToolMessage` **melewati `extractKeyFacts()` sepenuhnya** dan langsung menjatuhkan hasil ke bare header `[Tool output compacted (N bytes omitted)]`. Memperbaiki `NUMERIC_RE` (`\b\d{3,}\b` di `key-facts.ts:19`) saja **tidak akan menyelamatkan `value: 84` pada hasil tool < 2 KiB** kecuali `MIN_SUMMARY_OMITTED_BYTES` diturunkan (mis. ke `256–400 B`, tetap dijaga oleh syarat `jsonBytes(candidate.content) < omitted` di baris `31`).
- **Agresivitas `PROACTIVE_HEADROOM = 0.72` (`prepare.ts:52, 130`) + `headerOnlyStage` di jalur `keepSkills` (`intra-turn.ts:278–280`):** Begitu konteks menyentuh `compactAtTokens`, kompaksi proaktif menekan target ke **28%** jatah (`1 - 0.72`) dan mengizinkan `headerOnlyStage` menghapus seluruh ringkasan `Key facts:` lama menjadi bare header `~50 B`.
- **Usul keputusan untuk Claude:** Di `1A`, turunkan `MIN_SUMMARY_OMITTED_BYTES` agar output `os_grep` kecil tetap mendapat ekstraksi fakta selama ukurannya menyusut, dan putuskan apakah `headerOnlyStage` pada jalur proaktif harus menyisakan *micro-stub* 1 baris (mis. pasangan `key: value` skalar pendek + ID pesan) sebelum benar-benar jatuh ke header kosong.

#### 3. [PENTING — Stabilitas Cache & Bug Deteksi di `1B`] Interaksi kuota catatan assistant `4 KiB` dengan Prompt Cache, Anthropic Thinking Replay, dan `smart-gateway.ts`
- **Risiko `viper_prompt_prefix_break` akibat sliding quota `4 KiB`:** Bila kuota `4 KiB` catatan assistant diimplementasikan sebagai jendela geser (setiap giliran baru meng-evict 1 catatan lama), maka prefix pesan awal akan berubah setiap beberapa langkah dan menghancurkan cache read provider (serta menggugurkan kecocokan `assistantKey` pada `AssistantReplayCache` Anthropic ketika sebuah `AssistantMessage` dimutasi belakangan).
  - **Solusi yang direkomendasikan:** Terapkan pembulatan bucket yang sama dengan `bucketedCount` (`BUCKET_SHARE` di `intra-turn.ts:173–191`) dan kunci status per-`messageId` di `ContextCheckpoint.intraTurn` (tambahkan mode terpisah mis. `'args_only'` vs `'summary'` agar pemisahan kompaksi `toolCalls[].arguments` dari teks assistant tetap deterministik lintas restart tanpa memutus replay checkpoint `version: 2`).
- **Bug kecil deteksi argumen terkompaksi di [`apps/core/src/runtime/smart-gateway.ts`](apps/core/src/runtime/smart-gateway.ts) baris `30–33`:** `compactedOutput()` saat ini mengecek `call.arguments._compacted === true && Object.keys(call.arguments).length === 1`. Karena `compactedArgs` (`intra-turn.ts:34–43`) kini mempertahankan locator (`path`, `startLine`, `endLine`, `offset`, `limit`), `Object.keys(...).length` menjadi `> 1`. Jika `1B` mempertahankan teks assistant dan hanya memadatkan argumen tool, `compactedOutput()` akan keliru mengembalikan `false` dan tidak menyuntikkan petunjuk `Arsip messageId=...`. Syarat `length === 1` perlu dihapus di Tahap `1B`/`2`.

#### 4. [PENTING — Friksi Nyata Tahap 2] Tiga hambatan `conversation_read` yang bisa dibereskan murah tanpa tool baru
Sebelum membuat `context_recall(ref)`, ada tiga celah di jalur `conversation_read` saat ini yang kemungkinan besar menjadi penyebab utama kegagalan recovery 1-langkah:
1. **Kebutaan indeks tool pada `includeToolIndex: true` ([`apps/core/src/conversations/reader.ts`](apps/core/src/conversations/reader.ts) baris `100–106, 153–168`):** Pesan `assistant` yang hanya berisi `tool_calls` tanpa teks prose menghasilkan `extractText(row.content) === ""` sehingga dilewati oleh `collectMessages`, sedangkan baris `tool` berikutnya hanya dirender sebagai `[os_grep: success]` tanpa argumen/path (`viper_engine.tool_calls` hanya menyimpan `arguments_digest`, sementara argumen asli berada di kolom `m.tool_calls` milik pesan `assistant` sebelumnya). Pada 55-hop, model hanya melihat puluhan baris `[os_grep: success]` identik. Mengambil `m.tool_calls` dan `m.tool_call_id` pada query `read()` untuk menampilkan locator singkat yang sudah diredaksi (mis. `[os_grep path=ledger-app/modules/m17-…: success]`) akan langsung membuat indeks arsip bisa dipilih dalam 1 langkah tanpa migrasi skema.
2. **Ketergantungan `withRecallHint` pada daftar tool aktif (`smart-gateway.ts:38–50`):** Petunjuk `Arsip messageId=...` hanya disuntikkan jika `conversation_read` kebetulan hadir di `request.tools` pada langkah itu. Menyematkan `id=<messageId>` langsung pada header kompaksi atau memastikan `conversation_read` selalu pinned saat histori aktif menjaga rujukan tidak pernah hilang ketika kompaksi berikutnya berjalan.
3. **Jangan mengandalkan `.viper/tmp/mcp-output-*.txt` untuk run > 30 langkah ([`apps/core/src/server/mcp-output.ts`](apps/core/src/server/mcp-output.ts) baris `13, 26–33`):** `MAX_OVERFLOW_FILES = 30` menghapus file overflow paling lama secara FIFO, sehingga pointer `Full output: .viper/tmp/...` di `headerOnlyToolMessage` (`intra-turn.ts:21–22`) bisa menjadi dangling (`ENOENT`) pada rantai panjang. Rujukan Tahap 2 harus berpusat pada pesan kanonik DB, bukan file `.viper/tmp/`.
*(Catatan tambahan: `toolRecallProjection` di `../viper-engine/src/agent/context/tool-recall.ts:58–62` hanya mencocokkan query dari pesan `user` terakhir, sehingga memang tidak aktif untuk fakta perantara yang baru ditemukan di tengah run 55-hop satu giliran.)*

#### 5. [METODOLOGI — Tahap 5] Tambahkan `effectiveInputTokens` mendampingi plafon `+10%` raw token
Plafon `median token input + output ≤ +10%` perlu didampingi metrik **input efektif berbobot biaya cache** (`uncached + 0.1 × cache_read + 1.25 × cache_write`, selaras dengan `apps/core/src/runtime/self-check/detectors.ts`). Kandidat yang menjaga stabilitas prefix (`1B` dengan bucketed eviction) bisa tampak memakai sedikit lebih banyak *raw* `input_tokens`, tetapi jauh lebih hemat biaya nyata dan latensi TTFT dibanding kandidat yang agresif memangkas token namun memicu `cache_write` berulang.

### C. Ringkasan Rekomendasi Keputusan untuk Claude

1. **Setujui struktur utama rencana GPT** (`0 → 1A → 1B → 2`, tunda `context_recall` & Tahap `3` sampai data `conversation_read` keluar).
2. **Sebelum eksekusi Tahap 0 & 1A:** tambahkan arm `--allow-recall` pada `dg-ledger-benchmark.mjs` dan masukkan penurunan `MIN_SUMMARY_OMITTED_BYTES` + evaluasi `headerOnlyStage` proaktif ke cakupan wajib `1A`.
3. **Pada Tahap 1B & 2:** wajibkan *bucketed/monotonic checkpoint state* untuk kuota catatan assistant (demi keamanan cache & thinking replay), perbaiki filter `compactedOutput` di `smart-gateway.ts`, dan perkaya `includeToolIndex` di `reader.ts` dengan locator `m.tool_calls` sebelum memutuskan perlu/tidaknya `context_recall(ref)`.

---

## 8. Rencana Final — Penilaian Claude

**Penilai:** Claude · **Tanggal:** 13 Desember 2026 · **Status:** keputusan final untuk dieksekusi. Setiap klaim di bawah dicek ulang ke kode (Pro `a4b5e31`, source engine `74b1e1b`), ke artefak run di `artifacts/evals`, dan ke scorecard Hermes.

### 8.1 Putusan

**Kerangka GPT dipakai.** Isinya: ukur dulu, satu perubahan per arm, Hermes dengan recovery sebagai pembanding, plafon biaya, dan menunda tool atau state baru. **Lima temuan kode Gemini terbukti benar** dan masuk rencana. Tiga di antaranya diterima dengan syarat atau revisi, dan satu (#3b) diturunkan prioritasnya (lihat 8.2).

Namun kedua rencana menaruh pusat beratnya di tempat yang kurang tepat. Empat fakta berikut, semuanya sudah diverifikasi, mengubah prioritas.

1. **Pada budget produksi, 55-hop tidak memicu kompaksi.** Puncak konteks run lokal adalah 33,6–55,7 ribu token untuk Haiku (4 run) dan 32,4–41,3 ribu untuk DeepSeek (6 run). Ambang `compactAtTokens` default ≈ **102 ribu** (120.000 × 0,85, [context-window.ts:50-53](apps/core/src/models/context-window.ts)). Kesepuluh run itu lulus exact. Artinya, pada budget normal 55-hop menguji akumulasi 56 langkah dan disiplin tool, bukan kompaksi. Angka "Haiku 1/6" dari DG belum boleh dianggap kegagalan kompaksi sampai Tahap 0 menunjukkan ada event kompaksi di run tersebut.
2. **Angka Hermes 78,9% diukur pada jenis tugas yang lain.** Scorecard memakai 3 transkrip nyata berukuran 500 ribu token. Setiap transkrip punya 15 pertanyaan recall (45 per arm) yang diambil dari wilayah yang diringkas, lalu dinilai oleh model judge. Di Viper, wilayah itu ditangani **kompaksi antargiliran** (`summarizedPrefix`, [summary.ts](../viper-engine/src/agent/context/summary.ts)), bukan kompaksi intra-turn.
   - **Viper:** ringkasan antargiliran hanya berupa sampel 4–6 KiB berisi pesan user pertama, 3 pesan user terakhir, dan 3 pesan terakhir. Pesan di tengah hilang tanpa key facts.
   - **Hermes `lean`:** membawa log sesi buatan LLM, anchor index regex (nomor PR, SHA, path, string error) yang tidak diparafrase, semua pesan user secara verbatim, dan pointer `session_search`.

   GPT dan Gemini hampir seluruhnya membahas kompaksi intra-turn, sehingga jalur antargiliran belum punya tahap.
3. **`conversation_search` tidak bisa mencari di percakapan yang sedang berjalan.** Pencarian dan `recent` mengecualikan percakapan yang punya run aktif (`notActive`, [reader.ts:41-43, 86](apps/core/src/conversations/reader.ts)). Padahal lompatan Hermes dari 43,3% ke 78,9% datang dari pencarian di sesi yang sama. Di Viper, model hanya bisa memakai `conversation_read` per posisi atau `messageId`, dan indeks tool-nya buta (Gemini #4.1).
4. **Ekstraktor saat ini tidak bisa menyimpan satu pun nilai fixture 55-hop.**
   - Dari 55 `value:`, 47 berupa angka 1–2 digit dan 8 sisanya instruksi hitung CSV. `NUMERIC_RE` hanya menangkap angka ≥3 digit atau IPv4.
   - Baris `value:` ada di sekitar byte 2.830 dari file ±5,8 KB, jauh di luar excerpt 240 karakter.
   - Jadi saat kompaksi terjadi, semua nilai hilang, baik lewat `os_file_read` (ekstraktor) maupun `os_grep` (hasil < 2.000 B langsung menjadi header).

   Ini menguatkan 1A dari GPT dan temuan #2 Gemini, tetapi baru relevan bila budget dipaksa turun.

Ada dua hal lain yang belum dipakai kedua rencana.

- **`progress_update` / `progress_read` sudah ada.** Datanya otoritatif di DB, punya revisi dan `evidence[]`, dan sudah diizinkan oleh runner 55-hop (`statusTools`). Tahap 3 menguji tool ini dulu sebelum membuat state baru.
- **Scorecard Hermes berisi dua pelajaran.**
  - Ringkasan Hermes butuh satu panggilan LLM per kompaksi, sekitar **$0,06 dan 25–49 detik**. Kompaksi Viper deterministik, tanpa panggilan LLM.
  - Retensi verbatim tanpa batas (Jev) menjadi *one-way ratchet*: lantai teks naik di setiap siklus, dan satu run 160 ribu token **macet setelah 11 siklus**. Karena itu, catatan assistant di 1B wajib punya batas keras. Scorecard tidak memuat data multi-siklus untuk kompresor Hermes sendiri, jadi stabilitas Hermes harus kita ukur, bukan diasumsikan.

**Strategi menang:**

- **(a) Recall.** Samai atau lewati recall Hermes pada transkrip dan pertanyaan yang sama, memakai jalur deterministik ditambah satu langkah recall. Scorecard menunjukkan ringkasan LLM Hermes saja hanya mencapai 43,3%, dan lompatannya datang dari `session_search`. Jadi Viper tidak perlu summarizer LLM. Yang perlu adalah anchor index dan pencarian di sesi aktif.
- **(b) Biaya dan latensi.** Menang telak pada biaya dan latensi per kompaksi.
- **(c) Stabilitas.** Tetap stabil setelah ≥10 siklus kompaksi.

Recall selalu dilaporkan pada **retained tokens setara**. Scorecard Hermes sendiri menunjukkan recall bisa naik hanya karena menyimpan lebih banyak token (jev_t15: 90,0% @ 396 ribu).

### 8.2 Penilaian per usulan

| Usulan | Asal | Putusan | Catatan |
| --- | --- | --- | --- |
| Urutan 0 → 1A → 1B → 2 → 3 → 4, ablation satu variabel | GPT | Diterima | Ditambah 1C (antargiliran) dan 2.3 (pencarian di percakapan aktif). |
| Hermes + 1 recovery (78,9%) sebagai pembanding utama | GPT | Diterima | Angka scorecard hanya rujukan. Perbandingan yang sah dijalankan pada suite yang sama (Fase 4). |
| 55-hop sebagai bukti utama kompaksi | GPT | Diubah | Pada budget produksi, 55-hop menjadi uji regresi akumulasi. Sebagai uji kompaksi, 55-hop dijalankan dengan budget dipaksa yang sama untuk baseline dan kandidat. |
| Gate Haiku ≥5/6, Sonnet dan DeepSeek 6/6 | GPT | Diterima | Dipakai sebagai gate non-regresi. |
| Plafon median token +10% | GPT | Diterima dengan revisi | Lihat Gemini #5. |
| Syarat klaim unggul (≥30 kasus, CI 95% > 0, +10 pp atau −20% gagal relatif) | GPT | Diterima | Ditambah syarat retained tokens setara. |
| #1 arm Pure vs Recovery di runner | Gemini | Diterima | Ditambah sumbu ketiga: budget produksi vs budget dipaksa. |
| #2 turunkan `MIN_SUMMARY_OMITTED_BYTES` dan pakai micro-stub sebelum header kosong | Gemini | Diterima dengan syarat | Untuk hasil kecil, excerpt membuat ringkasan lebih besar dari aslinya sehingga jatuh ke header. Pakai bentuk *facts-only* tanpa excerpt. Micro-stub wajib punya batas agregat per prompt, karena stub yang menumpuk adalah alasan `headerOnlyStage` ada di jalur proaktif (lantai 123 ribu token, 11 Des). |
| #3a kuota catatan assistant memakai bucket, state per `messageId` di checkpoint | Gemini | Diterima | Keputusan proteksi harus monoton dan prefix-stable, seperti `protectedSkillIndices`. |
| #3b syarat `length === 1` di `compactedOutput` | Gemini | Diterima, prioritas rendah | Bugnya nyata. Namun rujukan pada pesan tool tetap terpasang lewat `isCompactedToolText`, sehingga dampaknya hanya hint pada pesan assistant. |
| #4.1 locator di indeks tool `conversation_read` | Gemini | Diterima, prioritas tinggi | Murah dan tanpa migrasi. |
| #4.2 `messageId` di header kompaksi | Gemini | Diterima | Ditanam di engine agar tidak bergantung pada daftar tool per langkah. Format render baru butuh versi checkpoint baru. |
| #4.3 jangan bergantung pada `.viper/tmp` | Gemini | Diterima | Rujukan berbasis pesan kanonik di DB. |
| #5 `effectiveInputTokens` | Gemini | Diterima dengan revisi | Bobot 0,1/1,25 di `detectors.ts` mengikuti harga Anthropic. Gate memakai biaya $ nyata per provider per tugas lulus, dan `effectiveInput` hanya cadangan. Token mentah tetap dilaporkan. |
| `context_recall(ref)` | GPT | Ditunda | Dibuat hanya bila Gate 2 gagal setelah 2.1–2.3. |
| State kerja baru (Tahap 3) | GPT | Diganti | Uji `progress_update` lebih dulu. |

### 8.3 Aturan kerja paralel

- **Tiga lajur**, masing-masing memegang file sendiri agar tidak saling menimpa. Pemilik di bawah hanya usulan dan bisa ditukar.
  - **Lajur A — Engine intra-turn (GPT/Codex):** `key-facts.ts`, `intra-turn.ts`, dan file baru untuk retensi assistant.
  - **Lajur B — Pro recall (Gemini):** `conversations/reader.ts`, `conversations/mcp.ts`, `runtime/smart-gateway.ts`.
  - **Lajur C — Eval, Hermes, dan antargiliran (Claude):** `scripts/eval/*`, suite bentuk Hermes, lingkungan Hermes, serta `summary.ts`/`prepare.ts` di engine.
- **Flag per kandidat.** Setiap kandidat dipasang di belakang flag (opsi budget atau env) dengan **default OFF**. Dengan begitu satu pack engine memuat semua arm, dan ablation tidak perlu repack per arm.
- **Klaim sebelum aksi bersama:** `npm run claims -- claim <agent> engine-repack|pro-restart|env|<path> --ttl <min>`. Hanya satu lajur yang boleh me-repack engine pada satu waktu.
- **Batas ukuran file.** `intra-turn.ts` sudah 287 baris, sedangkan batas repo 300 baris. Logika baru 1A/1B masuk ke file terpisah.
- **Definisi selesai.** `npm run verify` lulus dengan baris hasil dikutip, ditambah uji perilaku dengan input nyata termasuk edge case (AGENTS.md).
- **Penyimpanan hasil.** Hasil run disimpan di `artifacts/evals/kompaksi-<fase>-<lajur>-<tanggal>.json`, lengkap dengan manifest, hash fixture/oracle, SHA Pro, SHA source engine, dan SHA pack.

### 8.4 Checklist per fase

Label **[A]**, **[B]**, dan **[C]** menunjukkan lajur. Item tanpa tanda ketergantungan (→) bisa dikerjakan bersamaan.

#### Fase 0 — Harness dan baseline (semua lajur mulai bersamaan)

- [ ] **[C]** Kumpulkan bukti 6 run Haiku "1/6" dari DG: config, SHA pack, runId, hash prompt, status Native Tool Search, batas langkah, **puncak konteks**, dan **jumlah event kompaksi**. Run tanpa bukti kanonik berstatus *belum terverifikasi*. Klasifikasikan penyebabnya: batas langkah, tool ditolak, data hilang sebelum ingestion, kompaksi, atau salah hitung meski bukti terlihat.
- [ ] **[C]** Tambahkan opsi ke runner `dg-ledger-benchmark.mjs`:
  - `--model haiku|sonnet|deepseek`.
  - `--arm pure|recall`. Arm recall menyetel `VIPER_CONVERSATION_HISTORY_ENABLED=true` dan mengizinkan `os__conversation_read` di `observeModel`, sambil tetap menolak pembacaan modul di luar rantai.
  - `--compact-at <tokens>` untuk budget dipaksa.

  Laporan runner menambahkan: event kompaksi per tahap, puncak konteks, retained tokens setelah setiap kompaksi, recall hit/miss, dan biaya $.
- [ ] **[C]** Tentukan nilai budget dipaksa yang menghasilkan **≥2 kompaksi** pada baseline 55-hop. Buktikan dari event, bukan asumsi. Nilai ini dibekukan dan dipakai sama di semua arm.
- [ ] **[C]** Bangun **suite bentuk Hermes**:
  - 3–5 transkrip Viper nyata yang sudah disanitasi, masing-masing ≥300 ribu token.
  - 15 pertanyaan per transkrip, diambil dari wilayah yang terpotong oleh kompaksi antargiliran.
  - Minimal sepertiga pertanyaan menanyakan ID, SHA, path, atau angka kecil yang hanya ada di teks assistant. Jenis inilah yang paling sering terlewat oleh Hermes.
  - Penilaian memakai oracle exact ditambah judge yang dipin.
  - Bekukan dan hash suite sebelum kandidat dipilih.
- [ ] **[C]** Siapkan Hermes dengan versi dipin di lingkungan terpisah. Pastikan transkrip suite bisa diimpor sebagai sesi Hermes, dan pilih model/provider yang tersedia di kedua sistem.
- [ ] **[A]** Buat harness replay offline tanpa model. Riwayat tersimpan diputar ulang lewat `prepareContext`, lalu dicatat status setiap pesan (utuh, summary, header, atau hilang) beserta tahap, byte, dan ID sumbernya (tabel 5 titik dari GPT). Jalankan tiga kondisi: riwayat utuh, baseline, dan kandidat.
- [x] **[B]** Ukur jalur recall saat ini pada riwayat 55-hop dengan budget dipaksa. Catat berapa panggilan `conversation_read` yang dibutuhkan model untuk menemukan satu nilai lama, dan apakah hint `Arsip messageId=` muncul. (`artifacts/evals/kompaksi-fase0-b-2026-12-13.json`)
- [ ] **[A]** Catat SHA Pro, SHA source engine, dan SHA pack. Buktikan pack dibangun dari source yang dicatat.

**Gate 0:**
- Penyebab setiap kegagalan Haiku sudah terklasifikasi, atau berstatus belum terverifikasi.
- Pada mode dipaksa, baseline punya ≥2 kompaksi yang terverifikasi.
- Suite Hermes sudah dibekukan dan di-hash.
- Pada suite itu, skor baseline sudah tercatat untuk Viper (closed-book dan dengan recall) dan Hermes (closed-book dan dengan 1 recovery).

#### Fase 1 — Retensi (Lajur A dan C paralel; Lajur B mengerjakan Fase 2 bersamaan)

- [ ] **[A] 1A** Ekstraktor memprioritaskan baris berstruktur `label: nilai` (label Unicode, angka 1–2 digit, bertanda, desimal), ID, path, dan hash, dengan kutipan persis dan asal pesan. Ablation: 6 vs 12 baris, maksimal 1,5 KiB per ringkasan, dan ringkasan wajib lebih kecil dari asalnya.
- [ ] **[A] 1A** Untuk hasil kecil (< `MIN_SUMMARY_OMITTED_BYTES`), pakai bentuk *facts-only* tanpa excerpt, dan turunkan ambangnya (uji 256 dan 400 B).
- [ ] **[A] 1A** Di jalur proaktif, `headerOnlyStage` menyisakan micro-stub satu baris (pasangan skalar + `messageId`) dengan **batas agregat per prompt**. Bila batas terlewati, stub tertua turun menjadi header.
- [ ] **[A] 1B** Pisahkan kompaksi argumen tool dari penghapusan teks assistant. Lindungi catatan assistant maksimal 1 KiB per catatan dan 4 KiB total. Keputusan per `messageId` direkam di `ContextCheckpoint.intraTurn` dengan mode baru (mis. `args_only`), bersifat monoton, dan berbasis bucket. Batas keras ini wajib (pelajaran dari ratchet Jev).
- [ ] **[A] 1B** Dengan mode baru, uji Anthropic thinking replay dan pairing Native Tool Search setelah restart. Checkpoint lama tetap diputar dengan aturan lama.
- [ ] **[C] 1C** Buat ringkasan antargiliran v3 tanpa LLM, berisi tiga bagian:
  - anchor index deterministik dari wilayah yang dipotong (ID, SHA, path, nomor, string error, nilai `label: nilai`) beserta `messageId` asalnya;
  - pesan user verbatim, mulai dari yang terbaru, dalam jatah;
  - pointer recall ke percakapan ini.

  Arm pertama memakai jatah total yang sama, 4–6 KiB. Arm kedua menguji jatah yang lebih besar dan melaporkan retained tokens.
- [ ] **[C] 1C** Buat versi checkpoint v3. Checkpoint v1/v2 tetap diputar dengan aturan lama.
- [ ] **[A][C]** Uji semua arm di harness offline: 1A, 1B, 1C, 1A+1B, dan 1A+1B+1C.

**Gate 1:**
- Pada fixture deterministik, **100%** fakta wajib yang masih muat tetap terlihat setelah ≥2 kompaksi. Fixture mencakup data Indonesia dan Inggris, label non-Latin, angka 1–2 digit, desimal, dan log bising.
- Jatah berhenti tumbuh setelah mencapai batas, dan tidak ada rewrite prefix tambahan di luar batas bucket (cek `viper_prompt_prefix_break`).
- 1C, closed-book pada suite Hermes: Viper **≥ skor closed-book Hermes** pada retained tokens setara, dan **≥ +10 pp** di atas baseline Viper.
- Tugas pendek tanpa kompaksi: jumlah token tidak berubah di luar noise antar-run.

#### Fase 2 — Recovery (Lajur B; berjalan bersamaan dengan Fase 1)

- [x] **[B] 2.1** Perbaiki indeks tool `conversation_read`: ambil `m.tool_calls` dari pesan assistant dan `m.tool_call_id`, lalu render locator yang sudah diredaksi (`[os_grep path=…: success]`). Baris assistant tanpa teks tidak lagi dilewati.
- [x] **[A]→[B] 2.2** Engine menanam `messageId` di header atau stub kompaksi. Item ini bergantung pada format stub dari 1A. Setelah itu `withRecallHint` bukan lagi satu-satunya sumber rujukan. Selama history aktif, `conversation_read` selalu tersedia.
- [x] **[B] 2.3** Izinkan `conversation_search` pada percakapan aktif dengan batasan berikut:
  - scope hanya percakapan ini;
  - hanya pesan sebelum titik potong kompaksi terbaru;
  - peran user/assistant, ditambah opsi tool yang sudah diredaksi.

  Pengecualian percakapan aktif tetap berlaku untuk pencarian lintas percakapan.
- [x] **[B] 2.4** Hapus syarat `Object.keys(...).length === 1` di `compactedOutput` ([smart-gateway.ts:31-32](apps/core/src/runtime/smart-gateway.ts)).
- [x] **[B] 2.5** Uji keamanan: SQLite dan PostgreSQL, ID salah, akses lintas actor/app/tenant/run, percakapan terhapus, redaksi lintas halaman, teks arsip yang mencoba memberi instruksi, dan restart.
- [x] **[B]** Rujukan hanya menunjuk pesan kanonik di DB, bukan `.viper/tmp/mcp-output-*`.
- [x] **[B]** Putusan `context_recall(ref)`: dibuat hanya bila Gate 2 gagal setelah 2.1–2.3 selesai. _(Ditunda: 2.1–2.3 mencapai 100% discovery & exact value match dalam median ≤2 panggilan di fixture 55-hop; tinggal verifikasi silang pada suite Hermes di Fase 4 [C].)_

**Gate 2:**
- Pembaca mengembalikan potongan yang benar untuk 100% rujukan valid.
- **≥95% exact recall** pada suite end-to-end yang dibekukan.
- Satu fakta terindeks ditemukan dalam median **≤2 panggilan** (search + read), atau 1 panggilan bila rujukannya masih ada di konteks.
- **0** akses lintas scope, **0** re-eksekusi tool, **0** perubahan approval.
- Pada suite Hermes, Viper dengan recall **≥ Hermes + 1 recovery** pada retained tokens setara.
- Hit rate penemuan dan kecocokan nilai dilaporkan terpisah.

#### Fase 3 — Catatan kerja (bersyarat)

Fase ini dimulai hanya bila, setelah Fase 1–2, masih ada baca ulang atau salah akumulasi pada 55-hop dengan budget dipaksa atau pada tugas rekonsiliasi.

- [ ] **[A]** Uji `progress_update`/`progress_read` sebagai catatan kerja: nilai terkonfirmasi beserta sumbernya disimpan di `evidence[]`, dan total dihitung dari item yang punya sumber. Tidak ada perlakuan khusus untuk kata `hop`, nama fixture, atau nilai oracle.
- [ ] **[A]** Bandingkan tiga kondisi: dengan catatan, tanpa catatan, dan dengan tool hitung deterministik.
- [ ] **[A]** Buat state baru di jurnal run hanya bila `progress_update` gagal. State itu harus lulus uji idempoten, restart, retry, dan rollback.

**Gate 3:** baca ulang dan salah akumulasi turun tanpa melewati plafon biaya.

#### Fase 4 — Head-to-head Hermes (Lajur C)

Persiapan dimulai setelah Gate 0, dan run final dijalankan setelah kandidat dipilih.

- [ ] **[C]** Bekukan kandidat (kombinasi flag) dan seluruh suite sebelum run final.
- [ ] **[C]** Konfirmasi non-regresi Viper pada 55-hop dengan budget produksi: 6 pasangan per model, Haiku ≥5/6, Sonnet dan DeepSeek masing-masing 6/6.
- [ ] **[C]** Jalankan head-to-head dalam dua konfigurasi:
  - **rilis:** kebijakan asli masing-masing sistem;
  - **tekanan setara:** model/provider, effort, fixture, tool baca, serta batas input/output/langkah/waktu disamakan, dan kedua sisi mengalami kompaksi.
- [ ] **[C]** Kumpulkan ≥30 kasus independen dari suite bentuk Hermes, 55-hop dengan budget dipaksa, rekonsiliasi atau log nyata yang tersanitasi, koreksi fakta, data lama vs baru, restart/resume, dan kontrol tanpa kompaksi. Jalankan ≥3 run per kasus stokastik, acak urutannya, dan reset workspace.
- [ ] **[C]** Uji multi-siklus untuk kedua sistem: ≥10 siklus kompaksi pada transkrip panjang. Laporkan ruang yang dibebaskan per siklus dan apakah run macet.
- [ ] **[C]** Untuk setiap kompaksi, catat panggilan LLM tambahan, biaya $, dan durasi. Untuk setiap tugas, catat fresh input, cache read/write, biaya $ per tugas lulus, langkah model, serta durasi p50/p95.
- [ ] **[C]** Hitung selisih berpasangan dan CI 95% dengan resampling pasangan pada tingkat tugas.

**Syarat klaim "Viper mengungguli Hermes"** (semua wajib terpenuhi):
1. Completion ≥90% di suite konteks, dan CI 95% untuk selisih berpasangan seluruhnya di atas nol. Selisihnya +10 pp bila Hermes ≤90%, atau tingkat gagal relatif turun ≥20% bila Hermes >90%.
2. Recall dibandingkan pada retained tokens setara (±10%).
3. Biaya per tugas lulus ≤1,15× dan p95 ≤1,10× dibanding Hermes. Median token Viper ≤ +10% dari baseline Viper.
4. Tidak ada run yang macet dalam ≥10 siklus kompaksi.

Bila sampel belum cukup atau model setara tidak tersedia, statusnya **belum konklusif**.

#### Fase 5 — Rilis

- [ ] **[A]** Pack engine (klaim `engine-repack`), pin SHA-nya di Pro, lalu jalankan `npm --prefix apps/core ci`.
- [ ] **[A][B]** Pastikan `npm run verify` lulus dan kutip baris hasilnya.
- [ ] **[C]** Jalankan ulang suite pada paket yang benar-benar akan dirilis.
- [ ] **[A]** Ubah default flag kandidat yang lulus menjadi ON. Rollback dilakukan lewat build sebelumnya, dan checkpoint v1/v2 tetap terbaca.
- [ ] **[B]** Tambahkan telemetri tanpa isi sensitif: event kompaksi per tahap, jumlah fakta/stub/rujukan, recall hit/miss/loop, dan usage per fase.

### 8.5 Urutan ketergantungan

```text
Fase 0  [C] bukti DG · runner · suite Hermes · env Hermes
        [A] replay offline · SHA
        [B] ukur recall saat ini
          │
          ├─ Fase 1 [A] 1A ──┬── 1B
          │                  └──► 2.2 (butuh format stub 1A)
          ├─ Fase 1 [C] 1C
          └─ Fase 2 [B] 2.1 · 2.3 · 2.4 · 2.5   (bisa mulai segera)
                     │
             Gate 1 + Gate 2 ──► Fase 3 (bila perlu) ──► Fase 4 [C] ──► Fase 5
```


### 8.6 Status Lajur C — 13 Desember 2026

**Selesai (belum di-commit):**

- [x] Runner 55-hop: `--model deepseek|haiku|sonnet`, `--arm pure|recall`, `--compact-at <tokens>`, `--keep-db <file>`. Laporan menambah peak input, `effectiveInput`, cache read/write, `reReads`, recall call/hit, budget yang benar-benar dipin engine (`pinnedBudget`), laporan checkpoint terakhir, jumlah event kompaksi, dan deret per panggilan `[modul dibaca, nilai masih terlihat, tool terkompaksi, assistant terkompaksi, summary]`. File: `apps/core/scripts/eval/dg-ledger-benchmark.mjs`, `dg-ledger-observe.mjs`, `dg-ledger-usage.mjs`.
- [x] Knob diagnostik `VIPER_EVAL_COMPACT_AT_TOKENS` (8k–1M; kosong atau tidak valid = tidak berubah) di `apps/core/src/models/context-window.ts`, dengan tes.
- [x] Diagnosis read-only untuk DG: `node apps/core/scripts/eval/dg-ledger-diagnose.mjs <engine.db> --model haiku`. Hanya hitungan dan ID: status, langkah, outcome model call, tool call per status/nama, alasan berhenti, peak, budget yang dipin, mode intra-turn, dan `answerExact`. Sudah dicoba pada ledger lokal.
- [x] **1C** di engine, di belakang flag `historySummaryAnchors` (default OFF): ringkasan v3 = `[users]` verbatim + `[anchors]` berperingkat (user/assistant sebelum tool, filter rahasia) + `[recent]`. Checkpoint versi 3; checkpoint v1/v2 tetap tervalidasi dan naik ke v3 saat flag ON. File: `src/agent/context/summary-anchors.ts`, `summary-text.ts`, `summary.ts`, `prepare.ts`, ditambah satu baris masing-masing di `contracts/context/{checkpoint,parse-checkpoint,budget}.ts`.

**Temuan Fase 0 (DeepSeek, arm pure, 1 run per nilai):**

| `--compact-at` | Event kompaksi | Nilai tersembunyi maks | Model calls | Baca ulang | Effective input | Hasil |
| --- | --- | --- | --- | --- | --- | --- |
| tanpa (produksi 102k) | 0 | 0 | 65–72 | – | ±248k | lulus (run lama) |
| 24.000 | **0** | 0 | 74 | 3 | 248k | lulus |
| 28.000 | 8 | 14/14 | 101 | 30 | 284k (+15%) | lulus |
| 32.000 | 11 | 26/26 | 143 | 66 | 433k (+75%) | lulus |

1. **Target di bawah lantai = tidak ada kompaksi sama sekali.** Pada 24k, engine memin target 24.000 dan estimasinya 24,5k, tapi `intraTurn` kosong. Lantai yang tak bisa dikurangi (skema tool ≈10k token + system + cadangan output + framing) sudah di atas target, sehingga ketiga tingkat kompaksi proaktif gagal, lalu engine mengirim riwayat utuh ke jendela keras. Ini bukan masalah di produksi (102k), tapi menjadi bug laten untuk jendela kecil atau katalog tool besar. **Untuk Lajur A:** pertimbangkan kompaksi parsial terbaik saat target tidak tercapai.
2. **Begitu kompaksi terjadi, semua nilai yang sudah dibaca hilang** (14/14 dan 26/26 tersembunyi). Ini mengonfirmasi Gemini #2: hasil `os_grep` (< 2.000 B) langsung menjadi header.
3. **DeepSeek tetap menjawab exact dengan membaca ulang modul.** Biaya pemulihan ini adalah metrik utama untuk 1A: +36–93% model call dan +15–75% effective input. Gate 1A sekarang punya angka: kandidat harus menurunkan `reReads` dan `effectiveInput` pada target yang sama.
4. **Nilai budget paksa dibekukan: 28.000** untuk DeepSeek (≥2 kompaksi terverifikasi, 8 event). Haiku dan Sonnet perlu diverifikasi terpisah karena lantainya bisa berbeda.

**Terblokir atau menunggu keputusan:**

- [ ] Bukti 6 run Haiku "1/6": butuh akses `/etc/viper/data/.viper/db/engine.db` di DG. Operator DG cukup menjalankan `dg-ledger-diagnose.mjs` di sana dan mengirim JSON-nya.
- [ ] Suite bentuk Hermes: ledger lokal punya 20 percakapan ≥300k token. Pemakaian transkrip pribadi dan pengirimannya ke Hermes/judge butuh persetujuan pemilik data.
- [ ] Lingkungan Hermes: butuh izin memasang perangkat lunak pihak ketiga dan pilihan provider.
- [ ] Ulangi baseline 28k: ≥3 run DeepSeek, lalu Haiku dan Sonnet, sebelum membandingkan kandidat 1A/1B/1C.

### 8.7 Lajur A diambil alih Claude + code review 1A/1B — 13 Desember 2026

Codex berhenti di tengah. Pekerjaannya (1A, 1B, harness replay offline `examples/intra-turn-retention-replay.ts`, validasi checkpoint, tes Native Tool Search) diteruskan dan di-review. Engine sekarang: typecheck bersih, lint/arsitektur/docs 0 pelanggaran, unit 567/567, contract 189/189.

**Temuan review:**

| # | Tingkat | Temuan | Status |
| --- | --- | --- | --- |
| 1 | Penting | Pada pass proaktif terakhir (target penuh), `compactIntraTurn(..., aggressive=false)` tetap memakai `keepBoundedFacts` saat `intraTurnToolFacts` aktif. Bila target hanya tercapai dengan header polos, fungsi mengembalikan `undefined`, sehingga `prepareContext` jatuh ke jendela keras **tanpa kompaksi baru**. Dalam kondisi itu konteks tumbuh sampai batas jendela. | **Diperbaiki**: parameter `softProbe`; hanya dua probe headroom yang mempertahankan fakta. Tes regresi `tests/unit/context/intra-turn-final-pass.test.ts`. |
| 2 | Penting (koreksi data) | Hasil replay Codex "grep: 55/55 nilai" sebagian berasal dari bug #1: puncak 5.002 token melewati target 3.500. Setelah perbaikan, grep 1A = **9/55** (baseline 2/55). File dan notes tetap 55/55. | Dicatat di `artifacts/evals/kompaksi-1a-1b-review-2026-12-13.json`. Pemakaian 1A untuk hasil grep kecil harus dibuktikan live. |
| 3 | Penting (desain) | Kuota catatan 1B diisi dari catatan **tertua** (append-only demi stabilitas cache). Setelah 4 KiB penuh, catatan terbaru (mis. running total) yang dikompaksi. Ini kebalikan dari tujuan "fakta terbaru tetap terlihat". | Belum diubah. Usulan: eviksi catatan tertua per bucket (rewrite prefix hanya saat batas bucket). Putuskan setelah run live 1B. |
| 4 | Sedang | `header_v1` menambah `Source messageId: …` (~50 B) per hasil terkompaksi dibanding header lama. Ratusan hasil berarti lantai naik beberapa ribu token, dan ID ini menduplikasi hint `Arsip messageId=` dari Pro. | Lajur B: cukup satu sumber rujukan. |
| 5 | Nit | `hasSensitiveAssignment` membuang **semua** fakta satu blok teks bila ada label yang mirip kredensial. Label seperti `max token:` atau `input token:` ikut kena, sehingga log usage kehilangan seluruh faktanya. | Konservatif dan aman; persempit pola bila log usage penting. |
| 6 | Nit | Filter rahasia 1A hanya berbasis label; nilai beraroma rahasia dengan label biasa tetap tersimpan. 1C sudah punya filter nilai. | Bisa disatukan. |

**Integrasi untuk uji live (belum di-commit):**

- Pro: `VIPER_CONTEXT_TOOL_FACTS=<profil>` (1A), `VIPER_CONTEXT_ASSISTANT_NOTES` (1B), `VIPER_CONTEXT_SUMMARY_ANCHORS` (1C), semuanya OFF bila kosong (`apps/core/src/models/context-window.ts`, dengan tes).
- Runner: `--features 1a,1a-12,1b,1c`.
- [x] **Repack engine dan pin di Pro** (disetujui): `ae648beff5ce38db` (LOCATOR), lalu `5e26badbaa9e46d3` (best-effort, temuan #8). Engine sekarang: unit 574/574, contract 189/189, typecheck bersih, lint/arsitektur/docs 0.
- [x] Screening 28k, 3 run per arm: base, 1a, dan 1b masing-masing 3/3 lulus, 1a+1b 2/3. **1A tidak menurunkan nilai tersembunyi** karena pada 28k hampir semua hasil langsung menjadi `header_v1`. Karena 28k tidak membedakan arm, screening dipindah ke 34k (di bawah).

**Temuan dari uji live (lanjutan tabel di atas):**

| # | Tingkat | Temuan | Status |
| --- | --- | --- | --- |
| 7 | Penting | Path drive Windows (`C:\…`) dan URL terbaca sebagai fakta `label: value` (label `C`, `https`). Akibatnya micro-stub menyimpan path, bukan nilai. | **Diperbaiki**: regex `LOCATOR` di `key-facts-retention.ts` dan tes `key-facts-locator.test.ts`. |
| 8 | Penting | **Fail-open saat target tak tercapai.** Pada turn tunggal yang panjang, lantai stub (header + argumen call ≈140 token/langkah) melewati target sekitar langkah 100–114. Ketiga pass proaktif gagal, engine memakai ulang rencana lama, dan **setiap hasil yang dibaca setelah fit terakhir dikirim mentah**. Pada 34k: base memuncak 37–42k, 1a 42–45k (1a lebih tinggi karena `Source messageId` di header, temuan #4). Ini juga menjelaskan "1A runtuh ke header": micro untuk 77 header hanya menambah ±465 token, jadi batas micro 2 KiB maupun pembulatan bucket bukan penyebabnya. | **Dicoba lalu DICABUT** (lihat 8.9). Dua varian best-effort (padatkan semua; padatkan di luar working set 15%) menegakkan puncak, tapi run gagal dan biaya naik dibanding fail-open. Engine kembali ke fail-open; repack byte-identik `ae648beff5ce38db`. Diagnosisnya tetap berlaku: yang mengikat adalah lantai per langkah. |
| 9 | Sedang | Profil fakta untuk hasil `os_grep` berisi metadata tak berguna (`line: 32`, `line: 33`, `totalMatches: 2`) dan path absolut panjang. Satu stub fakta ±330 B, sedangkan yang berguna hanya `value:` dan `next:`. | Belum diubah. Turunkan prioritas metadata JSON numerik bila 1A dipertahankan. |
| 10 | Catatan proses | `git stash` untuk A/B di checkout engine sempat mem-pop stash orang lain (`wip-mcp-credential-rotation`). Stash dipulihkan utuh (4 file, `git stash store`) dan working tree dikembalikan. | Aturan: A/B dengan salinan file, **jangan** dengan `git stash`. |

**Screening 34k, DeepSeek, arm pure, 3 run per arm:**

| Arm | Engine | Selesai / exact | Puncak input | Panggilan > 34k | Event kompaksi | Baca ulang | Effective input |
| --- | --- | --- | --- | --- | --- | --- | --- |
| base | `ae648bef` (fail-open) | 0/3 (step_limit 150) | 37,0–41,7k | 12–27 | 9–14 | 85–88 | 474–527k |
| 1a | `ae648bef` (fail-open) | 2/3 selesai, 1 exact | 42,0–45,5k | 30–42 | 7–13 | 68–130 | 508–584k |
| base | `5e26badb` (best-effort) | 0/3 (step_limit) | 31,6–35,2k | 0–5 | 64–69 | 95–145 | 502–573k |
| 1a | `5e26badb` (best-effort) | 0/3 (step_limit) | 35,6–37,8k | 3–18 | 73–83 | 88–135 | 536–565k |

**Kesimpulan 34k:**

1. Perbaikan #8 **menegakkan target**: puncak turun 6–8k token dan panggilan di atas target turun dari 12–42 menjadi 0–18. Biayanya: run yang dulu selesai berkat konteks mentah yang bocor kini kehabisan 150 langkah (2/6 → 0/6). _(Koreksi 8.9: before/after 28k menunjukkan effective input justru naik, +36% dan +185%; #8 dicabut.)_
2. **Pada 34k, 1A tidak lebih baik dari base.** Target tak tercapai, jadi fakta tetap turun ke header. 1A justru menaikkan lantai lewat `Source messageId` (#4).
3. **Pengikat sebenarnya adalah lantai per langkah**, bukan isi stub. Turn tunggal 150 langkah butuh ±21k token hanya untuk header dan call. Hermes tidak punya lantai ini karena ia meringkas segmen tengah menjadi satu teks. Langkah Lajur A berikutnya yang paling berdampak: **lipat pasangan call/hasil lama di turn aktif menjadi satu digest berjalan** (setara `summarizedPrefix`, tetapi intra-turn, deterministik, dengan anchor `value/next` + `messageId`). Recall V2 Lajur B (discovery 100%) menjadi jalan pulang untuk detail yang terlipat.
4. ~~Rekomendasi: pertahankan #8.~~ **Dicabut berdasarkan data before/after (8.9).** Fail-open lebih murah dan lebih sering berhasil di rezim target-tak-tercapai. Pemadatan paksa per langkah merusak working set atau cache. Batas biaya di rezim ini diserahkan ke digest intra-turn dengan batas segmen yang stabil.
5. Gate 1B (eviksi catatan tertua, #3) belum diputuskan. Di 28k, 1b 3/3; di 34k belum diuji.

### 8.8 Status Lajur B (Gemini) — 13 Desember 2026

**Selesai (di belakang flag `VIPER_RECALL_V2=1`, default OFF; belum di-commit):**

- **2.1 Indeks tool berlocator & pagination-safe:** `apps/core/src/conversations/recall-v2.ts` dan `apps/core/src/conversations/reader.ts` (`loadToolCallLocators` + lookback 8 assistant sebelumnya saat `fromPosition` mulai di tengah batch) merender `[os_grep path=…: success]` dengan redaksi argumen sensitif (`[REDACTED]`), dan tidak lagi melewati baris `assistant` yang hanya berisi `tool_calls`.
- **2.2 Deduplikasi `Source messageId:` & pin recall tools:** `apps/core/src/runtime/smart-gateway.ts` (`hasEmbeddedMessageId`) mendeteksi `Source messageId: <id>` dari engine (`ae648beff5ce38db` / `5e26badbaa9e46d3`) agar `withRecallHint` tidak menggandakan `Arsip messageId=`, serta memperbarui panduan recall ketika `os__conversation_search` tersedia. `apps/core/src/config/core-tools.ts` menjaga `conversation_read` tetap ter-pin dalam katalog default selama histori aktif (dan menambah `conversation_search` ketika `VIPER_RECALL_V2=1`), sementara `VIPER_TOOL_PINNED` kustom tetap dihormati utuh.
- **2.3 Pencarian arsip percakapan aktif (pra-kompaksi):** `apps/core/src/conversations/recall-v2.ts`, `reader.ts`, dan `mcp.ts` membuka `conversation_search` untuk satu `conversationId` eksplisit + opsi `includeTools: true` / `role: "tool"`, strictly dibatasi ke pesan sebelum titik potong (`coveredMessages` + `historyWindowFirst` / fallback `VIPER_MAX_CHAT_BUBBLES` saat `undefined`) atau yang masuk `contextCheckpoint.intraTurn` milik run aktif terikat (via single-param `json_each` / `ANY($k::text[])` tanpa batas 500 ID), mencakup status `'waiting_for_agents'`, tanpa mewarisi checkpoint run lama bila run aktif belum ber-checkpoint. Pencarian lintas percakapan tetap mengecualikan seluruh percakapan aktif (`notActive`).
- **2.4 Deteksi `compactedOutput`:** `apps/core/src/runtime/smart-gateway.ts` menghapus syarat `Object.keys(call.arguments).length === 1` sehingga pesan assistant mode `1B` (`args_only_v1` dengan locator tersisa + `_compacted: true`) ikut terdeteksi; `toParsedCall` juga mendukung bentuk argumen string JSON / bersarang OpenAI (`function.arguments`).
- **2.5 Keamanan, lintas model & durabilitas SQLite + PostgreSQL:** `apps/core/src/conversations/archive.ts` melakukan redaksi rahasia + defusal marker (`<viper_run_context>`, `[Viper]`) sebelum pemotongan halaman 2.000 karakter (menjaga rahasia lintas batas halaman), sedangkan `rankRow` menjalankan skor setelah sanitasi (mencegah oracle pencarian rahasia). `apps/core/tests/conversation-recall-phase2.test.mjs` menguji semua batasan di atas, `1.100` `intraTurnIds`, `'waiting_for_agents'`, bubble cutoff, lintas actor/app/tenant/run, percakapan terhapus, ID salah, restart DB, transpor MCP HTTP nyata (`<= 2` panggilan), dan kompatibilitas skema adaptor (`Anthropic`, `Antigravity/Gemini`, `ChatGPT/OpenAI`) di **SQLite dan PostgreSQL (`initdb`/`pg_ctl`)**. Rujukan murni memakai ID pesan kanonik DB (tanpa ketergantungan `.viper/tmp/mcp-output-*`).

**Hasil ukur Fase 0 vs Fase 2 (55-hop forced compaction `@ 28.000` token):**
Artefak lengkap tersimpan di `artifacts/evals/kompaksi-fase0-b-2026-12-13.json` dan `artifacts/evals/kompaksi-fase2-b-2026-12-13.json` (fixture SHA `f2b1f14b…27fc131`, Pro `a4b5e313`, Engine source `74b1e1b3`, vendor pack `viper-engine-0.1.0-5e26badbaa9e46d3.tgz`).

| Jalur pemulihan (`@ 28k`, `os_grep` / `os_file_read`) | Fase 0 (Baseline OFF) | Fase 2 (`VIPER_RECALL_V2=1`) |
| --- | --- | --- |
| Hint `Arsip messageId=` langsung di konteks (intra-turn) | Ada `54/54` · `1` (`os_grep`) / `2` (`os_file_read`) panggilan · `100%` hit | Ada `54/54` · `1` / `2` panggilan · `100%` hit (tanpa duplikasi `Source messageId`) |
| Hint setelah cut antargiliran (Turn 2) | `0/55` hint tersisa di konteks | `0/55` hint tersisa di konteks |
| `conversation_search` tanpa ID (intra-turn & cut antargiliran) | `0%` discovery · `0%` value match (diblokir `notActive`) | **`100%` discovery · `100%` value match · median `2` panggilan** (`os_grep`) / `3` panggilan (`os_file_read`) · `0` kebocoran live |
| `conversation_read(includeToolIndex)` tanpa ID | **`28,5`–`29` blind probes** · `34,5`–`35` panggilan (`os_grep`) / `92,5`–`94` (`os_file_read`) | **`0` blind probes** · `4` panggilan (`os_grep`) / `5` (`os_file_read`) · `100%` match |

**Verifikasi penuh (`npm run verify` di `D:\Development\App\viper-pro`):**
- `check:distribution`: `Distribution lock verified: file:vendor/viper-engine-0.1.0-5e26badbaa9e46d3.tgz`
- `check:core` lint: `Source checks: 0 violations`
- `check:ui` (Vitest): `Test Files 96 passed (96)` · `Tests 485 passed (485)`
- `apps/core` (`node --test`): `# tests 854` · `# pass 841` · `# fail 0` · `# skipped 13` (termasuk SQLite & PostgreSQL nyata pada `conversation-recall-phase2.test.mjs`)
- `scripts/service.test.mjs`: `# tests 16` · `# pass 15` · `# fail 0` · `# skipped 1` (Unix-only `ps` skip di Windows)

**Untuk Lajur C (Fase 4 / ablasi live):** aktifkan `VIPER_RECALL_V2=1` pada arm recall untuk menguji gabungan `1A/1B/1C + Recall V2` secara live; `context_recall(ref)` tetap ditunda selama Gate 2 terpenuhi di suite Hermes nanti.

### 8.9 Benchmark before/after + review Lajur B — 13 Desember 2026

Keputusan user: **Hermes tidak dipasang**. Benchmark memakai model murah (DeepSeek v4.1 flash, Haiku), **1 run per sel**, dan before/after didahulukan.

- **Before:** worktree `artifacts/kompaksi-before` = Pro `a4b5e31` + engine yang dipin di commit (`a5fd35ef`), ditambah runner eval dan knob `VIPER_EVAL_COMPACT_AT_TOKENS`.
- **After:** checkout utama. Flag kandidat OFF, arm pure, fixture `f2b1f14b…`.

| Sel | Sisi (engine) | Hasil | Calls | Baca ulang | Kompaksi | Puncak | Effective input |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DeepSeek, produksi (102k) | before `a5fd35ef` | selesai, **tidak exact** (56 modul terbaca, salah hitung) | 66 | 1 | 0 | 31,8k | 186k |
| DeepSeek, produksi (102k) | after `5e26badb` | **exact** | 67 | 2 | 0 | 35,4k | 195k |
| DeepSeek, 28k | before `a5fd35ef` | **exact** | 103 | 31 | 6 | 46,8k | **337k** |
| DeepSeek, 28k | after #8 v1 `5e26badb` | gagal (step_limit 150) | 150 | 140 | 123 | 32,4k | 459k |
| DeepSeek, 28k | after #8 v2 `2a8c0202` (working set 15%) | gagal (step_limit 150) | 150 | 84 | 85 | 31,6k | 962k |
| DeepSeek, 28k | after tanpa #8 `ae648bef` (final) | **exact** | 102 | 31 | 5 | 48,5k | 362k (+7%, dalam noise) |
| Haiku, 28k | before `a5fd35ef` | **exact** (87 grep) | 95 | 33 | 9 | 57,3k | 451k |
| Haiku, 28k | after `ae648bef` | **exact** (200 grep paralel) | 78 | 139 | 3 | 84,0k | 505k |

**Kesimpulan:**

1. **Non-regresi terkonfirmasi.** Di budget produksi tidak ada kompaksi, jadi before dan after setara. Di 28k, after final (`ae648bef`, flag OFF) sama dengan before: exact, 102 vs 103 calls, baca ulang 31 vs 31. Perubahan 1A/1B/1C/Recall V2 aman selama flag OFF.
2. #8 v1 membuat nilai yang baru dibaca hanya terlihat satu langkah, sehingga model membaca ulang 140 modul. v2 menurunkan baca ulang menjadi 84, tapi batas working set yang bergeser tiap langkah menulis ulang cache provider (effective input ~3×). **Kedua varian kalah dari fail-open, dan #8 dicabut.**
3. Pelajarannya untuk desain digest intra-turn: (a) jangan sentuh working set terbaru, (b) batas segmen harus berbasis bucket dan monoton seperti `bucketedCount`, bukan bergeser per langkah, (c) gate wajib memuat effective input, bukan hanya puncak.

4. **Haiku:** request pertama sudah 22k token (skema tool 40 KB + system), jadi target 28k hampir menempel lantai dan kompaksi gagal mencapai target di kedua sisi. **28k bukan budget paksa yang valid untuk Haiku**; perlu nilai sendiri (≥40k). Selisih before/after berasal dari perilaku model (grep paralel 87 vs 200), karena engine dengan flag OFF setara.

**Recall V2 live (DeepSeek 28k, arm recall, 1 run per sel):**

Catatan harness: run recall pertama gagal dengan `unsupported` karena **bug runner**, bukan bug produk. Di `observeModel`, parameter `options` milik `generate()` menutupi opsi runner, sehingga `options.arm` selalu kosong dan setiap panggilan recall ditolak. Sudah diperbaiki (`arm` diteruskan eksplisit). Ditemukan lewat trace SSE: provider membalas 200 dengan tool call yang valid.

| Arm | Hasil | Calls | Baca ulang | Recall (hit) | Kompaksi | Puncak | Effective input |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pure (after `ae648bef`) | exact | 102 | 31 | – | 5 | 48,5k | 362k |
| recall, V2 OFF | exact | 91 | 21 | 0 | 3 | 38,4k | 291k |
| **recall + V2** (`--features recall2`) | **exact** | **73** | **1** | 16 `conversation_read` (12 hit) | 2 | 38,5k | **275k** |

5. ~~Recall V2 adalah kandidat pertama dengan sinyal positif yang jelas.~~ **Dikoreksi oleh konfirmasi n=3 di bawah.**

**Konfirmasi n=3 (DeepSeek 28k, arm recall):**

| Arm | Lulus exact | Calls | Baca ulang | `conversation_read` (hit) | `conversation_search` | Effective input |
| --- | --- | --- | --- | --- | --- | --- |
| recall, V2 OFF (= **default produksi**, `VIPER_CONVERSATION_HISTORY_ENABLED` default ON) | 3/3 | 91 / 77 / 68 (rata-rata 79) | 21 / 3 / 1 | 0 / 19 (15) / 12 (10) | 0 | 291 / 252 / 229k (rata-rata **257k**) |
| recall + V2 | 3/3 | 73 / 72 / 81 (rata-rata 75) | 1 / 4 / 0 | 16 (12) / 12 (10) / 16 (12) | **0** | 275 / 235 / 258k (rata-rata **256k**) |

6. **Recall V2 tidak memberi selisih di 55-hop.** Rata-rata effective input 256k vs 257k, dan `conversation_search` tidak pernah dipakai. Keuntungan besar dibanding arm pure (±340–360k) datang dari **recall yang sudah ada di produksi** (`conversation_read` + hint `Arsip messageId=`), bukan dari V2. V2 sedikit menurunkan variansi (tidak ada run dengan 21 baca ulang), tapi n terlalu kecil untuk diklaim.
7. **Arm pure bukan baseline produksi.** Produksi menyalakan conversation history secara default, jadi baseline yang adil untuk kandidat berikutnya adalah arm recall.
8. Nilai V2 (pencarian setelah ID keluar dari konteks) hanya bisa muncul pada **skenario multi-turn / setelah cut antargiliran**, sama seperti 1C. 55-hop adalah satu turn dan hint ID masih ada di konteks, jadi `conversation_read` sudah cukup. Uji yang menentukan untuk V2 dan 1C adalah suite multi-turn.

**Review Lajur B (Claude):** scope cutoff, isolasi pemilik, defusal marker, dan dedup `Source messageId` sudah benar. Satu temuan diperbaiki:

| # | Tingkat | Temuan | Status |
| --- | --- | --- | --- |
| B1 | Penting (keamanan) | **Oracle rahasia lewat `scanned`.** SQL `LIKE` mencocokkan konten mentah sebelum redaksi. `results` difilter setelah sanitasi, tapi respons tetap mengembalikan `scanned: result.rows.length`. Model yang terkena prompt injection bisa menebak rahasia per karakter (`scanned > 0` = prefiks cocok). Celah ini sudah ada untuk teks user/assistant, lalu diperluas Recall V2 ke output tool dan argumen call. | **Diperbaiki**: `scanned` = jumlah baris yang masih cocok setelah sanitasi (`reader.ts`). Asersi `scanned === 0` di `conversation-recall-phase2.test.mjs` **gagal tanpa perbaikan di SQLite dan PostgreSQL** dan lulus dengan perbaikan. Tes percakapan 13/13, lint 0, typecheck bersih. |
| B2 | Nit | Baris yang cocok hanya karena rahasia tetap memakan jatah kandidat (`LIMIT 300`), sehingga hit sah bisa tergeser. | Dibiarkan; dampak kecil. |

**Verifikasi akhir** (`npm run verify`, engine `ae648beff5ce38db` + perbaikan B1): distribution lock OK, source checks 0, UI 485/485, core 841 pass / 0 fail / 13 skip, service 15/15 (1 skip). Engine: unit 571/571, contract 189/189, lint/arsitektur/docs 0. Log: `artifacts/evals/verify-ae648bef-oracle-2026-12-13.log`.

### 8.10 Commit — 14 Desember 2026

Keputusan user: commit dulu, lalu suite multi-turn. Branch terpisah dari `main` di kedua repo (belum di-push).

| Repo | Branch | Commit | Isi |
| --- | --- | --- | --- |
| viper-engine | `kompaksi/retensi-fase1` | `e1a0118` | 1A/1B (Codex + perbaikan Claude), 1C summary v3, checkpoint v3, replay offline; semua default OFF |
| viper-engine | `kompaksi/retensi-fase1` | `95e6ed6` | **1A dibuang** (tanpa manfaat terukur; menaikkan lantai). Implementasi lengkap tetap ada di riwayat `e1a0118`. |
| viper-pro | `kompaksi/fase1-2` | `692cf67` | Lajur B: Recall V2 (`VIPER_RECALL_V2`, default OFF) + perbaikan oracle `scanned` |
| viper-pro | `kompaksi/fase1-2` | `1483c0f` | Runner 55-hop (arm, budget paksa, fitur, perbaikan shadowing `arm`), diagnose, knob kandidat, pin engine `e1a0118`, rencana ini |
| viper-pro | `kompaksi/fase1-2` | `09a9b26` | Pin engine `95e6ed6` (artifact `0eaf849f952954de`), buang `VIPER_CONTEXT_TOOL_FACTS` dan fitur runner `1a` |

Kandidat yang tersisa, semuanya OFF: **1B** (`VIPER_CONTEXT_ASSISTANT_NOTES`), **1C** (`VIPER_CONTEXT_SUMMARY_ANCHORS`), **Recall V2** (`VIPER_RECALL_V2`). Penentunya adalah suite multi-turn (cut antargiliran), karena 55-hop hanya satu turn.

### 8.11 Suite multi-turn — 14 Desember 2026

Setup: DeepSeek flash, budget paksa 28k, arm `recall`, 1 run per sel. T1 = audit 55-hop, lalu 6 tugas CSV pengisi, lalu file modul dihapus dan giliran akhir menanyakan fakta T1. `conversation history` ON seperti di produksi.

**Desain pertama gugur.** Pertanyaan berupa nilai `value:` modul ke-10/25/40. Keempat arm 5/5, tetapi jawaban T1 sendiri sudah mendaftar semua nilai (`m10=27 … m40=93`), sehingga fakta bocor lewat ringkasan dan konteks terbaru. Suite itu tidak bisa membedakan arm.

**Desain kedua (dipakai).** Pertanyaan berupa nama file lengkap yang ditunjuk `next:` di modul ke-10/25/40 (`m11-668.txt` dst.). Sufiks acaknya hanya ada di tool output dan argumen T1. Bukti tidak bocor:
- jawaban T1 hanya menyebut m01 dan m55;
- `runtime_checkpoints` (ringkasan) tidak memuatnya;
- di giliran akhir, nama itu baru muncul di hasil tool recall, tepat sebelum jawaban.

Total dan code tetap dipakai sebagai kontrol. Penilaian per fakta memakai pencocokan substring tanpa membedakan huruf besar-kecil.

| Arm | T1 | effIn T1 | Akhir | Recall (call/ok/hit) | effIn giliran akhir | Peak akhir | effIn percakapan |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| base (history ON) | exact | 249k | 5/5 | 21/21/16 | 75,7k | 36,5k | 383k |
| 1C | exact | 251k | 5/5 | 28/28/23 | 78,0k | 40,5k | 410k |
| Recall V2 | exact | 291k | 5/5 | 6/6/6 | **13,1k** | 23,2k | 399k |
| 1C + Recall V2 | exact | 229k | 5/5 | 6/6/6 | 25,9k | 25,9k | 308k |

Kesimpulan (n=1, perlu konfirmasi):
- Semua arm benar. Pembedanya biaya recall: V2 butuh 6 call, bukan 21–28, dan effIn giliran akhir turun sekitar 3–6×. Ini bukti pertama V2 lebih baik dari jalur default. Di single-turn hasilnya hanya setara (§8.9).
- 1C tidak membantu: anchor di ringkasan tidak memuat fakta sedalam ini, dan recall-nya malah lebih banyak.
- effIn percakapan didominasi varians T1 (229–291k), jadi metrik yang bersih adalah effIn giliran akhir.
- Rekomendasi: konfirmasi base vs Recall V2 dengan n=3, baru pertimbangkan V2 default ON. 1C tetap OFF. → dikonfirmasi di bawah.

Artefak: `artifacts/evals/kompaksi-multi2-deepseek-28k-{base,1c,recall2,1c-recall2}-r1-2026-12-14.{json,db,log}`.

**Konfirmasi n=3, base vs Recall V2** (r1 dari tabel di atas, ditambah r2 dan r3; setup sama):

| Arm | Run | Akhir | Recall (call/ok/hit) | effIn giliran akhir | Peak akhir | Output akhir | effIn percakapan |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| base | r1 | 5/5 | 21/21/16 | 75,7k | 36,5k | 7,3k | 383k |
| base | r2 | 5/5 | 89/89/37 | 200,4k | 62,6k | 18,9k | 736k |
| base | r3 | 5/5 | 35/34/21 | 93,9k | 42,5k | 9,9k | 411k |
| Recall V2 | r1 | 5/5 | 6/6/6 | 13,1k | 23,2k | 1,2k | 399k |
| Recall V2 | r2 | 5/5 | 8/8/7 | 22,3k | 25,8k | 1,5k | 395k |
| Recall V2 | r3 | 5/5 | 8/8/7 | 21,5k | 25,0k | 1,5k | 320k |

Ringkasan:
- Akurasi: 15/15 di kedua arm.
- effIn giliran akhir: median 93,9k (base) vs 21,5k (V2), sekitar **4,4× lebih hemat**; rata-rata 123k vs 19k (6,5×).
- Panggilan recall: 21–89 (base) vs 6–8 (V2).
- Peak giliran akhir: base 36–63k, melewati budget 28k (fail-open); V2 23–26k.
- Varians: base sangat lebar (75–200k), V2 rapat (13–22k), jadi V2 juga lebih bisa diprediksi.
- effIn percakapan (median 411k vs 395k) tetap didominasi varians T1 dan bukan pembeda.

Keputusan yang diusulkan: **Recall V2 layak default ON**. Batasan bukti: satu model (DeepSeek flash), satu fixture, dan budget paksa 28k. Sebelum flip default, sebaiknya ada satu run cek di Haiku dengan budget ≥40k. Flip-nya cukup mengubah default `VIPER_RECALL_V2` di viper-pro; tidak ada perubahan engine.

**Cek Haiku, budget 40k** (`claude-haiku-5-5`, suite multi-turn yang sama):

| Arm | Run | T1 | effIn T1 | Akhir | Recall (call/ok/hit) | effIn giliran akhir | Catatan |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| base | r1 | **gagal** | 276k | 0/5 | 0/0/0 | 3,3k | T1 ditolak guard runner (`os_grep` sebagai jalan pintas di hop 36). Tidak sah sebagai pembanding. |
| base | r2 | exact | 298k | **2/5** | **0/0/0** | 3,8k | Hanya total dan code. Model menulis "tidak punya nilai `next:` … saya isi null" tanpa mencoba recall. |
| Recall V2 | r1 | exact | 894k | **5/5** | 5/5/5 | 23,4k | `conversation_search`, lalu 3× `conversation_read`, lalu jawaban. |

Mekanismenya (kode, bukan dugaan):
- Tanpa V2, `withCorePinned` hanya mem-pin `conversation_read` ([core-tools.ts:65](apps/core/src/config/core-tools.ts)) dan petunjuk recall meminta model menelusuri `messageId`/`includeToolIndex` ([smart-gateway.ts](apps/core/src/runtime/smart-gateway.ts) `buildRecallGuidance`). DeepSeek menempuh jalur ini dengan mahal (21–89 call), sedangkan Haiku menyerah.
- V2 mem-pin `conversation_search` dan petunjuknya menyebutnya, jadi model mencari dulu lalu membaca.

Kesimpulan Haiku: V2 bukan hanya lebih hemat, tetapi **membuat recall lintas giliran berfungsi di Haiku** (2/5 → 5/5). Bersama hasil DeepSeek n=3, ini cukup untuk menyalakan `VIPER_RECALL_V2` sebagai default.

Catatan terpisah, bukan karena V2: T1 Haiku di arm V2 mahal (120 call, 126 baca ulang, peak 96k) karena kompaksi intra-turn menyembunyikan nilai lalu Haiku membaca ulang. T1 tidak memanggil recall sama sekali (0 call), jadi ini masalah lantai intra-turn Haiku yang sudah tercatat dan menjadi kandidat desain *digest* intra-turn.

**Keputusan user (14 Desember 2026): Recall V2 selalu aktif, tanpa env.** Flag `VIPER_RECALL_V2` dihapus agar pengaturan env tidak bertambah:
- `conversation_search` masuk `CORE_PINNED_TOOLS` (54 dari maksimum 64).
- Skema dan deskripsi pencarian selalu memakai versi V2 (`conversationId`, `includeTools`, role `tool`).
- `conversation_read` + `includeToolIndex` selalu memakai locator argumen.
- Petunjuk recall di smart-gateway menyebut `conversation_search` setiap kali tool itu tersedia.
- Jalur lama (pencarian tanpa tool, indeks `[tool: success]`) dihapus beserta tesnya.
- Arm `recall2` di runner dihapus.

Kandidat yang masih OFF tinggal **1B** dan **1C**. Saklar mati yang tersisa adalah `VIPER_CONVERSATION_HISTORY_ENABLED=false`, yang mematikan seluruh tool riwayat.

