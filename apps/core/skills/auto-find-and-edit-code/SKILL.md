---
name: auto-find-and-edit-code
description: "Cari lalu ubah kode (alur otomatis dari 46 run berhasil: os_grep -> os_file_read -> os_file_edit)."
status: draft
---

# Cari lalu ubah kode

> Draf otomatis dari **46** run yang berhasil. Tinjau sebelum dipakai sebagai SOP.

## Workflow Steps
1. `os_grep`
2. `os_file_read`
3. `os_file_edit`

## Known Pitfalls & Recovery
- `os_file_edit`: recovered after failure in 22 run(s) — verify inputs before retrying.
- `os_file_read`: recovered after failure in 7 run(s) — verify inputs before retrying.
- `os_grep`: recovered after failure in 6 run(s) — verify inputs before retrying.

## Verification
- Confirm final outputs match user expectations before reporting completion.
