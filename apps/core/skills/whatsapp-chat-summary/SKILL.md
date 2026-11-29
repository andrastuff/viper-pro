---
name: whatsapp-chat-summary
description: "Rangkum grup atau chat WhatsApp mana pun (satu atau banyak, periode bebas): poin utama, keputusan, tugas per orang, pertanyaan yang belum terjawab, dan draft balasan. Baca-saja; mengirim hanya setelah disetujui."
version: 2.1.0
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

## Contoh keluaran
```
Ringkasan lintas chat (hari ini, 3 grup aktif)
1. Grup Ops: pengiriman PT Maju tertahan (butuh keputusan Anda: kirim parsial atau tunggu)
2. Grup Sales: 2 deal selesai (total Rp 85.000.000), 1 hot prospect baru
3. Grup Finance: 3 bukti transfer; 1 belum ada pasangan di email bank

Grup Ops (47 pesan)
Inti: ...  | Keputusan: ... | Tugas: Budi kirim DO (Jumat) | Perlu tindak lanjut: pertanyaan Bu Ani belum dijawab
```

## Memilih format sesuai permintaan
- "Singkat saja": 3-5 poin lintas chat, tanpa rincian per chat.
- "Lengkap": rincian per chat dengan semua bagian, dan lampiran dokumen.
- "Hanya yang butuh saya": hanya butir yang menunggu pengguna (lihat `whatsapp-escalation-radar`).
- "Laporan tim": mode laporan dengan total per kategori; tanpa daftar anggota, jangan menyatakan siapa yang belum lapor.

## Kasus tepi
- Grup sangat ramai: kelompokkan per topik/utas; jangan merangkum pesan satu per satu.
- Nama grup mirip: tampilkan kandidat dan tanya sebelum merangkum yang salah.
- Rentang waktu panjang (>7 hari): rangkum per hari lalu gabungkan, dan sebut jika sebagian pesan lebih lama tidak tersedia di cache.
- Pesan campur bahasa/singkatan internal: pertahankan istilah aslinya dan jelaskan hanya bila pengguna meminta.
