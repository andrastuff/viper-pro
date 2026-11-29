---
name: auto-edit-code-and-verify
description: "Ubah kode lalu periksa hasilnya (alur otomatis dari 45 run berhasil: os_file_read -> os_file_edit -> os_project_check)."
status: draft
---

# Ubah kode lalu periksa hasilnya

> Draf otomatis dari **45** run yang berhasil. Tinjau sebelum dipakai sebagai SOP.

## Workflow Steps
1. `os_file_read`
2. `os_file_edit`
3. `os_project_check`

## Known Pitfalls & Recovery
- `os_project_check`: recovered after failure in 22 run(s) — verify inputs before retrying.
- `os_file_edit`: recovered after failure in 22 run(s) — verify inputs before retrying.
- `os_file_read`: recovered after failure in 7 run(s) — verify inputs before retrying.

## Verification
- Confirm final outputs match user expectations before reporting completion.
