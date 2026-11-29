import { baseToolName as base, normalizedPath, type ToolStepRecord } from "./thrashing-guard.js";

/**
 * Read loops. The thrashing guard only sees identical arguments in a 10-step window; a model that lost track of a file re-reads it
 * with other line ranges, interleaved with other files (real run 2026-11-29: email/store.ts read 43x in 67 argument variants, 0 edits),
 * which that window never catches. This counts, per file, the reads since that file was last written, over the whole history.
 * A note is attached to the step that crossed a threshold, so it depends only on the history up to that step (prompt-cache safe).
 */
export const READ_LOOP_THRESHOLD = 3;
const READ_TOOLS = new Set(["os_file_read", "os_code_outline"]);
const WRITE_TOOLS = new Set(["os_file_write", "os_file_edit"]);

export function readLoopNotes(steps: readonly ToolStepRecord[]): Map<number, string> {
  const reads = new Map<string, number>();
  const notes = new Map<number, string>();
  steps.forEach((step, index) => {
    const file = normalizedPath((step.call.arguments as Record<string, unknown>).path);
    const name = base(step.call.name);
    if (!file || !step.logicalOk) return;
    if (WRITE_TOOLS.has(name)) { reads.delete(file); return; }
    if (!READ_TOOLS.has(name)) return;
    const count = (reads.get(file) ?? 0) + 1;
    reads.set(file, count);
    if (count >= READ_LOOP_THRESHOLD && count % READ_LOOP_THRESHOLD === 0) {
      notes.set(index, `[READ LOOP] ${file} sudah dibaca ${count}x tanpa diubah; isinya sudah ada di konteks di atas. `
        + "Berhenti membaca ulang: putuskan perubahannya lalu edit atau jalankan, atau tanyakan ke pengguna jika informasinya kurang.");
    }
  });
  return notes;
}
