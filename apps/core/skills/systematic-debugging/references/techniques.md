# Teknik Pendukung Systematic Debugging

Diserap dari [obra/superpowers](https://github.com/obra/superpowers) `systematic-debugging` (MIT), diadaptasi untuk Viper Pro di Windows/PowerShell.

---

## 1. Root Cause Tracing — telusuri mundur sampai pemicu asli

**Prinsip:** bug sering muncul jauh di dalam call stack. Memperbaiki di titik error = memperbaiki gejala.

### Proses

1. **Catat gejala persis.** Contoh nyata: `yt-dlp` dianggap "tersedia" padahal tidak ada.
2. **Cari penyebab langsung.** Yang benar-benar gagal: `Get-Command yt-dlp` → tidak ditemukan.
3. **Tanya: siapa yang memanggil ini?** Siapa yang mengklaim alat itu ada? → `SKILL.md` baris 15.
4. **Terus naik.** Kenapa baris itu menulis path itu? → skill ditulis di macOS dengan `/opt/homebrew/bin/yt-dlp`.
5. **Temukan pemicu asli.** Skill tidak pernah divalidasi terhadap host tempat ia dijalankan.
6. **Perbaiki di sumber.** Pasang alat **dan** betulkan skill-nya. Memasang alat saja = gejala.

### Saat tidak bisa menelusuri manual — tambahkan instrumentasi

```powershell
# PowerShell: cetak stack + konteks SEBELUM operasi berbahaya
Write-Host "DEBUG about to run:" -ForegroundColor Yellow
Write-Host "  arg  = $target"
Write-Host "  cwd  = $PWD"
Write-Host "  PATH = $env:Path"
Write-Host "  stack=", (Get-PSCallStack | Select-Object -Skip 1 -First 6 | Out-String)
```

Catat **sebelum** operasi, bukan sesudah gagal. Untuk proses native, simpan exit code segera: `$LASTEXITCODE`.

### Mencari test/kode mana yang mencemari

Upstream memakai `find-polluter.sh` (bash). Di host ini, pendekatan yang sama dengan PowerShell: jalankan kandidat satu per satu, hentikan pada kegagalan pertama.

```powershell
$targets = @('test-a.mjs','test-b.mjs','test-c.mjs')
foreach ($t in $targets) {
  node $t *> $null
  if ($LASTEXITCODE -ne 0) { "POLUTER: $t"; break }
}
```

**Aturan:** jangan pernah berhenti di tempat error muncul. Naik sampai pemicu asli, lalu perbaiki di sana.

---

## 2. Defense-in-Depth — buat bug secara struktural mustahil

Satu validasi = "bug sudah diperbaiki". Empat lapis = "bug dibuat mustahil".

| Lapis | Tujuan | Contoh di konteks Viper |
|---|---|---|
| 1. Entry point | Tolak input yang jelas salah | Sebelum menulis file: cek path absolut, cek `Test-Path` induk, tolak path kosong (`''` resolve ke cwd — sumber bug klasik) |
| 2. Business logic | Pastikan data masuk akal untuk operasi ini | Sebelum publish: pastikan file ada di `output/` dan ukurannya > 0 |
| 3. Environment guard | Cegah operasi berbahaya di konteks tertentu | Tolak `git init`/`Remove-Item -Recurse` di luar workspace saat mode uji |
| 4. Instrumentasi | Simpan konteks untuk forensik | `Write-Host` args, cwd, PATH, timestamp sebelum operasi destruktif |

### Menerapkan

1. Telusuri alur data: dari mana nilai buruk berasal, di mana dipakai.
2. Petakan semua checkpoint yang dilalui data.
3. Tambah validasi di tiap lapis.
4. **Uji tiap lapis**: coba lewati lapis 1, pastikan lapis 2 menangkapnya.

### Pelajaran nyata dari mesin ini

Path kosong pada `cwd` resolve ke direktori kerja saat ini. Itulah mekanisme di balik banyak "file terbuat di tempat salah". Validasi `-not [string]::IsNullOrWhiteSpace($dir)` di lapis 1 lebih murah daripada membersihkan artefak nyasar di lapis 4.

---

## 3. Condition-Based Waiting — tunggu kondisi, bukan tebakan waktu

**Prinsip:** tunggu kondisi yang benar-benar Anda pedulikan, bukan dugaan berapa lama ia butuh.

Gejala yang menandakan ini dibutuhkan:
- ada `Start-Sleep` / `setTimeout` arbitrer di skrip uji,
- uji flaky: lulus saat mesin cepat, gagal saat sibuk,
- job latar diperiksa dengan `Start-Sleep` lalu langsung disimpulkan.

### Pola

```powershell
# ❌ TEBakan: berharap 2 detik cukup
Start-Sleep -Seconds 2
if (Test-Path $out) { "selesai" }

# ✅ TUNGGU KONDISI: poll dengan timeout eksplisit
function Wait-Until {
  param([scriptblock]$Condition, [string]$Description, [int]$TimeoutMs = 120000)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($true) {
    $r = & $Condition
    if ($r) { return $r }
    if ($sw.ElapsedMilliseconds -gt $TimeoutMs) {
      throw "Timeout menunggu $Description setelah $TimeoutMs ms"
    }
    Start-Sleep -Milliseconds 250
  }
}
Wait-Until { Test-Path $out } "file output muncul"
```

### Di lingkungan Viper

Untuk proses panjang, **jangan** poll dengan `Start-Sleep`. Pakai `job_status` dengan `waitMs` — itu bentuk condition-based waiting yang sudah benar, dan ia mengembalikan exit code serta log tail sekaligus.

| Kebutuhan | Cara yang benar |
|---|---|
| Tunggu job selesai | `job_status { jobId, waitMs: 300000 }` |
| Tunggu file muncul | `Wait-Until { Test-Path $p }` |
| Tunggu port siap | poll `Test-NetConnection` / `Invoke-WebRequest` sampai sukses |
| Tunggu proses mati | `os_process_list` berulang dengan batas |

### Kesalahan umum

- **Poll terlalu cepat** (`-Milliseconds 1`) → buang CPU. Pakai 250–500 ms.
- **Tanpa timeout** → loop selamanya. Selalu batasi dengan pesan error jelas.
- **Data basi** → simpan state di luar loop, lalu dibaca terus. Panggil getter **di dalam** loop.

### Kapan timeout arbitrer BENAR

Bila memang menguji perilaku waktu (debounce, throttle, interval): tunggu kondisi pemicu dulu, baru tunggu durasi yang **diketahui dari spesifikasi**, dan tulis komentar alasannya.

```powershell
Wait-Until { $mgr.State -eq 'running' } "job mulai"
Start-Sleep -Milliseconds 200   # 2 tick x 100ms — sesuai interval yang didokumentasikan
```
