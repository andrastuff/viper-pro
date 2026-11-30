---
name: auto-run-read-run
description: "Jalankan, lalu baca, lalu jalankan (alur otomatis dari 3 run berhasil: os_shell_exec -> os_file_read -> os_shell_exec)."
status: draft
---

# Jalankan, lalu baca, lalu jalankan

> Draf otomatis dari **3** run yang berhasil. Tinjau sebelum dipakai sebagai SOP.

## Workflow Steps
1. `os_shell_exec`
2. `os_file_read`
3. `os_shell_exec`

## Known Pitfalls & Recovery
- `os_shell_exec`: recovered after failure in 5 run(s) — verify inputs before retrying.

## Verification
- Confirm final outputs match user expectations before reporting completion.
