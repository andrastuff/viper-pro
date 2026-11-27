# Viper: Gambaran Umum, Kecerdasan Adaptif, dan Evolusi Terkendali

**Viper** adalah asisten sekaligus agen AI otonom yang berjalan langsung di lingkungan kerja Anda sendiri. Ia tidak sekadar menjawab pertanyaan di kolom chat, melainkan mampu membaca dan mengubah berkas, menjalankan perintah kerja, mengolah data, menelusuri web secara visual, hingga melanjutkan pekerjaan di latar belakang—tetap dengan prinsip bahwa kendali dan persetujuan atas aksi berisiko selalu berada di tangan Anda.

---

## 1. Seperti Apa Viper Saat Ini?

Berbeda dari asisten chat biasa yang berhenti setelah satu jawaban, Viper dirancang sebagai **rekan kerja yang memiliki memori, kesadaran konteks, dan kemampuan eksekusi nyata**:

* **Bekerja Langsung di Ruang Kerja Anda:** Viper dapat menelusuri struktur proyek, memahami keterkaitan antarbagian pekerjaan, menyusun rencana bertahap, mengedit berkas, dan memverifikasi hasilnya sendiri.
* **Kendali Penuh & Keamanan Berlapis:** Tindakan sensitif selalu melewati kartu persetujuan (*approval*) yang jelas sebelum dijalankan. Informasi sensitif seperti kunci rahasia atau kata sandi disamarkan secara otomatis agar tidak bocor.
* **Fleksibel Lintas Model AI:** Anda tidak terkunci pada satu penyedia AI saja. Viper memungkinkan Anda berpindah antarpenyedia dan model—mulai dari model cepat untuk tugas ringan hingga model penalaran mendalam, termasuk model lokal maupun jembatan langganan yang sudah Anda miliki—lengkap dengan pemantauan kuota dan batas kapasitas percakapan secara transparan.
* **Tahan Tugas Panjang & Hemat Konteks:** Saat mengerjakan tugas berantai puluhan langkah, Viper secara otomatis memadatkan riwayat langkah lama di dalam sesi yang sama maupun antarsesi, sambil menjaga konsistensi konteks agar percakapan tidak boros dan tetap mampu melanjutkan pekerjaan dari titik terakhir yang tersimpan.
* **Kolaborasi Tim Sub-Agen:** Untuk pekerjaan berskala besar, Viper dapat mendelegasikan sub-tugas kepada peran khusus—seperti pencari informasi (*explorer*), penguji (*tester*), peninjau (*reviewer*), pembuat perubahan (*implementer*), hingga pekerja di ruang terisolasi (*worktree worker*) yang hasilnya diverifikasi secara independen sebelum digabungkan.
* **Bekerja Proaktif & Berkesinambungan:** Viper dapat menjadwalkan tindak lanjut (*follow-up*) bagi dirinya sendiri, memantau proses latar belakang, serta membawa ringkasan konteks penting saat Anda berpindah ke percakapan baru (*context handoff*) agar fokus kerja tidak terputus.

---

## 2. Apa yang Membuat Viper Menarik?

Daya tarik utama Viper terletak pada **perpaduan antara otonomi agen yang kuat dengan disiplin verifikasi dan ingatan jangka panjang**:

1. **Sadar Situasi Sejak Awal (*Workspace Briefing*):** Sebelum mengeksekusi permintaan baru, Viper tidak memulai dari nol. Ia membaca konteks ringkas berisi tugas yang sedang tertunda atau terhambat, catatan penting proyek, prosedur yang pernah terbukti berhasil, hingga catatan bila ada alat yang belakangan sering bermasalah.
2. **Belajar dari Kegagalan Nyata:** Setiap eksekusi meninggalkan jejak (*ledger*). Jika suatu langkah sempat gagal lalu berhasil diperbaiki dalam sesi yang sama, Viper mengenali pola masalah dan solusinya sebagai pelajaran (*pitfall*) agar pada percakapan berikutnya kesalahan serupa tidak diulang.
3. **Berorientasi Bukti:** Agen peninjau dan verifikator di dalam Viper mendorong agar setiap klaim keberhasilan disertai bukti pemeriksaan nyata, bukan sekadar asumsi teks.
4. **Satu Ruang Kerja, Banyak Peran:** Baik untuk riset cepat, debugging mendalam, penulisan dokumen, otomatisasi tugas berulang, maupun koordinasi antaragen di mesin yang sama, semuanya terpusat dalam satu alur percakapan.

---

## 3. Bagaimana Viper Mempelajari *Behavior* (Kebiasaan & Alur Kerja)?

Viper memiliki mekanisme pembelajaran perilaku yang **berbasis bukti berulang dan selalu menghormati persetujuan pengguna**:

### A. Mempelajari Kebiasaan & Preferensi Pengguna (*Auto-Behavior Learner*)
Viper mengamati pesan-pesan Anda (setelah memisahkan catatan sistem internal sehingga murni menganalisis gaya komunikasi Anda). Sebuah kebiasaan hanya dianggap valid jika muncul **berulang kali di beberapa percakapan terpisah**, bukan dari permintaan satu kali:
* **Preferensi Bahasa:** Jika Anda secara konsisten berkomunikasi dalam Bahasa Indonesia (atau Bahasa Inggris) di banyak percakapan, Viper mendeteksi konsistensi tersebut dan mengusulkan agar ia selalu menjawab dalam bahasa pilihan Anda.
* **Gaya Arahan & Eksekusi:** Misalnya, jika Anda terbiasa langsung memberi aba-aba singkat seperti *"lanjut"* atau *"kerjakan"*, Viper memahami bahwa Anda lebih menyukai eksekusi langsung tanpa konfirmasi berulang untuk langkah lanjutan yang aman.
* **Pola Kerja dengan Lampiran atau Format Tertentu:** Kebiasaan cara Anda berinteraksi juga dapat dikenali sebagai kandidat preferensi tetap.

> **Prinsip penting:** Viper **tidak pernah mengubah perilakunya secara diam-diam**. Setiap kebiasaan yang terdeteksi akan ditawarkan melalui kartu saran (*"Simpan sebagai preferensi?"*). Hanya jika Anda menekan **Simpan**, perilaku tersebut benar-benar disimpan dan diterapkan pada percakapan berikutnya.

### B. Mempelajari Alur Kerja Berulang (*Procedure & Skill Discovery*)
Selain kebiasaan komunikasi, Viper juga mengamati rangkaian langkah alat yang ia jalankan sendiri:
* **Menjadi Prosedur & *Skill* Teruji:** Jika rangkaian langkah non-trivial yang sama berhasil menuntaskan pekerjaan di sedikitnya tiga sesi terpisah, Viper menandainya sebagai kandidat alur kerja yang layak dibakukan menjadi *skill* atau prosedur tetap (*procedure bank*) agar di masa depan bisa dijalankan lebih cepat dan konsisten.
* **Mengingat Jebakan (*Pitfall Notes*):** Alat atau urutan langkah yang pernah gagal lalu pulih dicatat sebagai peringatan dini untuk sesi berikutnya.
* **Pemantauan Keandalan:** Jika suatu alat atau integrasi sering gagal dalam periode tertentu, Viper menandainya dan menyertakan pengingat tersebut ke konteks awal agar pendekatan kerja langsung disesuaikan.

---

## 4. Bagaimana Viper Bisa Berevolusi?

Salah satu kemampuan paling menarik dari Viper adalah **kemampuan memperbaiki dan meningkatkan dirinya sendiri (*self-evolution*) secara terukur dan aman**, bukan mengubah diri secara liar:

1. **Mengajukan Usulan Evolusi (*Propose*):** Viper atau operator dapat merumuskan usulan perbaikan sistem lengkap dengan tujuan yang jelas dan daftar kriteria keberhasilan yang dapat diuji.
2. **Bereksperimen di Ruang Terisolasi (*Prepare*):** Usulan tersebut tidak pernah mengutak-atik sistem yang sedang berjalan. Viper menyiapkan salinan ruang kerja terpisah khusus untuk eksperimen tersebut sehingga aktivitas harian Anda tetap aman.
3. **Evaluasi Ketat & Penguncian Bukti (*Evaluate*):** Perubahan kandidat diuji secara otomatis terhadap kriteria keamanan, konsistensi, dan rangkaian pengujian. Viper bahkan memeriksa ulang kondisi kandidat sebelum dan sesudah pengujian—jika ada perubahan di tengah evaluasi atau ada kegagalan batas keamanan, kandidat tidak dapat dinyatakan lulus.
4. **Keputusan Akhir di Tangan Operator (*Review & Approval*):** Kandidat yang lolos evaluasi hanya menghasilkan rujukan rilis (*release candidate*) yang tidak berubah-ubah. Perubahan tidak pernah otomatis aktif atau menimpa sistem produksi begitu saja; operator tetap meninjau hasilnya terlebih dahulu sebelum menyetujui atau menolaknya.

Dengan pendekatan ini, Viper bisa terus berkembang menjadi agen yang makin cerdas, hemat konteks, sesuai gaya kerja Anda, sekaligus tetap stabil dan berada di bawah kendali penuh pemiliknya.
