import fs from "node:fs/promises";
import path from "node:path";

export const INPUT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const INPUT_MAX_FILES = 100;
export const INPUT_MAX_TOTAL_BYTES = 500 * 1024 * 1024;

/**
 * Keeps the workspace `input/` folder bounded by file age (7 days), file count (100), and total size (500 MB),
 * skipping the freshly saved attachment so uploads never race with cleanup.
 */
export async function pruneInputDirectory(
  inputDir: string,
  nowMs = Date.now(),
  keepFileName?: string,
  limits = { maxAgeMs: INPUT_MAX_AGE_MS, maxFiles: INPUT_MAX_FILES, maxBytes: INPUT_MAX_TOTAL_BYTES },
): Promise<number> {
  const entries = await fs.readdir(inputDir, { withFileTypes: true }).catch(() => []);
  const stats = await Promise.all(
    entries.filter((e) => e.isFile() && e.name !== keepFileName).map(async (e) => {
      const fullPath = path.join(inputDir, e.name);
      const st = await fs.stat(fullPath).catch(() => null);
      return st ? { fullPath, size: st.size, mtimeMs: st.mtimeMs } : null;
    }),
  );
  const files = stats.filter((s): s is NonNullable<typeof s> => s !== null).sort((a, b) => a.mtimeMs - b.mtimeMs);
  let totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  let remaining = files.length;
  let removed = 0;

  for (const file of files) {
    const expired = nowMs - file.mtimeMs > limits.maxAgeMs;
    const overQuota = remaining > limits.maxFiles || totalBytes > limits.maxBytes;
    if (!expired && !overQuota) continue;
    await fs.unlink(file.fullPath).catch(() => undefined);
    totalBytes -= file.size;
    remaining -= 1;
    removed += 1;
  }
  return removed;
}
