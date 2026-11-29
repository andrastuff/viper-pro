---
name: auto-edit-code-and-run
description: "Ubah kode lalu jalankan (alur otomatis dari 29 run berhasil: os_file_read -> os_file_edit -> os_shell_exec)."
status: draft
---

# Ubah kode lalu jalankan

> Draf otomatis dari **29** run yang berhasil. Tinjau sebelum dipakai sebagai SOP.

## Workflow Steps
1. `os_file_read`
2. `os_file_edit`
3. `os_shell_exec`

## Known Pitfalls & Recovery
- `os_shell_exec`: recovered after failure in 49 run(s) — verify inputs before retrying.
- `os_file_edit`: recovered after failure in 22 run(s) — verify inputs before retrying.
- `os_file_read`: recovered after failure in 7 run(s) — verify inputs before retrying.

## Verification
- Confirm final outputs match user expectations before reporting completion.
