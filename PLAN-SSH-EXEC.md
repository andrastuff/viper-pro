# PLAN-SSH-EXEC: tool SSH bawaan Viper

Status: **rencana** (2026-12-02). Menggantikan skill `ssh-remote-exec` (paramiko) sebagai jalur utama; skill itu tetap
sebagai cadangan.

## Masalah

Viper mengakses server pengguna lewat `os_shell_exec` + `ssh.exe`, atau lewat skrip Python (paramiko). Akibatnya:

- `ssh.exe` di Windows bisa gagal tanpa pesan (exit 255, tanpa TTY/stdin, prompt known_hosts yang tak terjawab).
- Tidak ada daftar server yang boleh diakses. Host, user, dan kunci ditebak dari percakapan atau `~/.ssh`.
- Approval hanya melihat "perintah shell lokal", bukan "perintah apa di server mana".
- Tidak ada catatan audit siapa menjalankan apa di server mana.
- Bergantung pada paket Python per proyek dan kebiasaan model.

## Tujuan

1. Server didaftarkan sekali oleh pemilik: host, port, user, kunci, dan **fingerprint host key yang dipin**.
2. Satu tool `ssh_exec` yang memakai daftar itu. Perintah baca-saja langsung jalan; perintah lain minta approval yang
   menampilkan **server + perintah**.
3. Mode skrip: kirim skrip (mis. skrip audit dari skill) lewat stdin tanpa scp, dengan pengaman beban.
4. Catatan audit per eksekusi; kunci privat tidak pernah terlihat oleh model.

## Desain

### Daftar server (core)

- Disimpan per akun di `viper_pro.settings`, disegel dengan SecretBox (seperti token MCP OAuth dan SMTP):
  `{ id, name, host, port, user, auth: { kind: "key", privateKey (sealed), passphrase? (sealed) }, hostKey: { algo, sha256 } }`.
- **Host key dipin saat menambahkan server**: core terhubung sekali, menampilkan fingerprint SHA-256 di UI, pemilik
  mengonfirmasi. Koneksi berikutnya menolak fingerprint yang berbeda (tanpa opsi "abaikan").
- Opsi kunci: tempel kunci privat (disegel, tidak pernah dikirim balik), atau path kunci di mesin Viper
  (`~/.ssh/id_ed25519`, dibaca saat dipakai). Password login tidak didukung di P0.
- Route owner-only + sesi browser (pola Google/MCP): list, tambah (probe fingerprint), konfirmasi, tes koneksi, hapus.

### Tool (namespace OS, ikut kebijakan approval yang ada)

| Tool | Read-only | Isi |
| --- | --- | --- |
| `ssh_hosts` | ya | Daftar server terdaftar (id, nama, host, user, fingerprint). Tanpa rahasia. |
| `ssh_exec` | tergantung | `{ host, command }` atau `{ host, script, args }`. Hasil: stdout, stderr, exit, durasi, `truncated`. |

Keputusan approval untuk `ssh_exec`:

- **Langsung jalan** bila perintah lolos pengklasifikasi baca-saja yang konservatif. Program awal harus ada di daftar
  (`uptime`, `df`, `free`, `ps`, `ss`, `cat`, `ls`, `stat`, `head`, `tail`, `grep`, `journalctl`, `systemctl status`,
  `docker ps|inspect|logs`, `nginx -T`, dan sejenisnya). Hanya pipa ke filter baca-saja yang diizinkan. Ditolak:
  redirect `>`, `;`, `&&`, `$(...)`, backtick, `sudo`, dan sejenisnya. **Ragu = minta approval.**
- **Skrip dari skill bawaan** (mis. `audit-linux-light.sh`) dikenali dari SHA-256 isinya, yang sudah ditinjau di repo.
  Skrip itu jalan tanpa approval dengan argumen yang divalidasi. Skrip lain selalu minta approval.
- Selain itu **approval**, dengan kartu yang menampilkan nama server, host, dan perintah lengkap (atau ringkasan
  skrip: baris pertama, ukuran, hash).
- Mode "Selalu Izinkan" di UI tetap berlaku seperti untuk tool lain.

### Eksekusi

- Pustaka `ssh2` (JS murni, MIT): tidak bergantung pada `ssh.exe`, Python, atau TTY.
- Perintah dibungkus `nice -n 19 ionice -c3 timeout N` (bisa dimatikan per panggilan untuk perintah perbaikan
  yang disetujui). Batas waktu default 120 s, maksimal 900 s; kontrol batal (Stop di UI) menutup channel.
- Mode skrip: gerbang beban seperti skill (load1/CPU ≥ 0.8 → ditolak dengan pesan jelas). Perintah biasa tidak
  dicegat, agar server yang sibuk tetap bisa didiagnosis.
- Output dibatasi (mis. 64 KB ke model). Output penuh disimpan ke file di workspace, dan hasil tool memberi path-nya
  untuk dibaca per rentang.
- Satu koneksi per server pada satu waktu (antrian), timeout koneksi 10 s. Tanpa agent forwarding, port forwarding,
  atau X11.
- Output ditandai **data tak tepercaya** (`untrustedOutput`), sama seperti MCP eksternal.

### Audit dan rahasia

- Tabel `viper_pro.ssh_audit`: waktu, akun, run, server, hash perintah/skrip, ringkasan perintah (dipotong 300
  karakter), exit code, durasi, keputusan (otomatis/approved). **Output tidak disimpan** di tabel ini.
- Kunci privat dan passphrase hanya dibuka di dalam core saat koneksi; tidak pernah masuk prompt, hasil tool, atau log.
- Halaman Pengaturan menampilkan 50 eksekusi terakhir per server.

### UI

- Plugin → grup "Server": kartu per server (`PluginCard`), tombol Tes koneksi, Riwayat, Hapus.
- Dialog tambah server (form kit): Nama, Host, Port, User, Kunci (tempel, atau path), lalu langkah **konfirmasi
  fingerprint** sebelum disimpan.

### Skill

- `server-security-audit`: memakai `ssh_exec` mode skrip sebagai jalur utama; `ssh-remote-exec` jadi cadangan bila
  tool tidak tersedia.
- `ssh-remote-exec`: diberi catatan "cadangan" dan tidak dihapus.

## Tahapan

| Tahap | Isi | Selesai bila |
| --- | --- | --- |
| P0 | Daftar server (core + route), pin host key, `ssh_hosts`, `ssh_exec` (perintah + skrip), wrapper nice/timeout, batas output, approval selalu untuk non-skill | Tes integrasi dengan server SSH `ssh2` di loopback: eksekusi, host key salah ditolak, timeout, batal, batas output, kunci tidak bocor |
| P1 | UI daftar server + konfirmasi fingerprint, riwayat audit | Tes komponen; tambah dan hapus server dari UI |
| P2 | Pengklasifikasi baca-saja + skrip skill ber-hash tanpa approval; skill audit beralih ke `ssh_exec` | Tes pengklasifikasi (daftar positif/negatif, termasuk bypass umum) |
| P3 | Opsional: jump host/bastion, izin per peran (owner/user), batas eksekusi per jam | Sesuai kebutuhan |

## Risiko

| Risiko | Mitigasi |
| --- | --- |
| Pengklasifikasi baca-saja tertipu (perintah tampak baca padahal menulis) | Daftar program eksplisit, metakarakter ditolak, ragu = approval; tes bypass; P0 tanpa pengklasifikasi |
| Model menjalankan perintah merusak | Approval dengan server + perintah lengkap; audit log; skill menekankan read-only |
| Kunci privat bocor | Disegel, hanya dibuka di core, tidak pernah di hasil tool; tes memastikan tidak muncul di output/log |
| Server sibuk makin berat | Prioritas terendah, timeout, gerbang beban untuk skrip, satu koneksi per server |
| MITM | Fingerprint dipin saat tambah server; berbeda = ditolak tanpa jalan pintas |
