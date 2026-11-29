---
name: whatsapp-chat-summary
description: "Rangkum grup atau chat WhatsApp mana pun (satu atau banyak, periode bebas): poin utama, keputusan, tugas per orang, pertanyaan yang belum terjawab, dan draft balasan. Baca-saja; mengirim hanya setelah disetujui."
version: 2.0.0
tags: ["whatsapp", "summary", "chat", "group"]
---

# whatsapp-chat-summary SOP

Tujuan: merangkum percakapan WhatsApp apa pun yang diminta pengguna: satu grup, beberapa grup, chat pribadi, atau semuanya, untuk periode yang disebut (hari ini, kemarin, 7 hari terakhir, tanggal tertentu). Bukan untuk satu jenis grup saja.

## Alur
1. **Tentukan cakupan** dari permintaan pengguna, dan tanyakan hanya bila benar-benar tidak jelas:
   - chat mana: nama/ID grup atau kontak, beberapa sekaligus, atau "semua yang aktif";
   - periode: default hari ini (WIB);
   - fokus: ringkasan umum, atau topik tertentu (keuangan, tugas, keputusan, kendala, dll).
2. **Ambil data** dari bridge WhatsApp aktif atau cache `all-chats-<YYYY-MM-DD>.json` (lihat `whatsapp-daily-recap` untuk cara membacanya). Cocokkan nama/ID chat secara dinamis; jangan mengasumsikan grup tertentu. Pastikan sesi terhubung, dan jangan login ulang tanpa persetujuan.
3. **Saring** chat yang punya pesan pada periode itu. Untuk banyak chat, mulai dari yang paling aktif atau paling banyak butuh tindakan.
4. **Rangkum per chat** dengan format tetap:
   - **Inti:** 2-4 kalimat tentang apa yang dibahas.
   - **Keputusan:** apa yang disepakati dan siapa yang memutuskan.
   - **Tugas:** tugas | PIC | tenggat, hanya yang benar-benar disebut.
   - **Perlu tindak lanjut:** pertanyaan atau permintaan yang belum dijawab, dan dari siapa.
   - **Angka penting:** nominal, target, jumlah, tanggal, lengkap dengan konteksnya.
5. **Mode laporan (opsional):** bila grup dipakai untuk laporan rutin (sales, operasional, absensi, setoran), ringkas per orang/tim sesuai struktur laporan yang muncul di pesan, jumlahkan angka yang sejenis, dan beri tahu siapa dari daftar anggota wajib lapor yang belum mengirim, **hanya bila pengguna memberikan daftarnya**.
6. **Susun hasil akhir:** ringkasan lintas chat paling atas (3-5 poin terpenting), lalu rincian per chat. Publikasikan sebagai dokumen lewat `artifact_publish` bila panjang atau diminta.
7. **Tawarkan langkah berikutnya:** draft balasan, draft pengingat/tag untuk yang belum merespons, atau tugas ke pengingat.

## Aturan
- Hanya merangkum apa yang tertulis. Jangan menebak PIC, tenggat, atau isi gambar/dokumen; sebut jumlahnya saja ("3 gambar, 1 dokumen").
- Jangan tampilkan nomor rekening, NIK, atau nomor telepon lengkap.
- Bila batas pesan per chat tercapai (`atLimit`), nyatakan bahwa ringkasan mungkin tidak lengkap.
- Jangan mengirim pesan, men-tag orang, atau membalas **sebelum pengguna menyetujui isi dan tujuannya**. Setelah disetujui, kirim lewat skill `whatsapp-send-approved` (pastikan listener `LocalAuth` tidak bentrok).
- Pesan pribadi orang lain: rangkum seperlunya untuk permintaan pengguna, jangan mengutip panjang.
