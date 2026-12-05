import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
const EXCLUDED = new Set(["node_modules", "__pycache__", ".git", ".venv", "output"]);
export interface PackageFile { readonly relative: string; readonly absolute: string; readonly digest: string; readonly bytes: Buffer }
/** Fingerprint the complete runnable package, including assets and dependency manifests. */
export async function packageFiles(root: string) {
  if (!(await fs.lstat(root)).isDirectory()) throw new Error("Skill package root must be a regular directory");
  const files: PackageFile[] = []; let total = 0; let entries = 0;
  const scan = async (directory: string, depth: number): Promise<void> => {
    if (depth > 8) throw new Error("Skill package nesting exceeds limit");
    const stream = await fs.opendir(directory);
    for await (const entry of stream) {
      if (++entries > 512) throw new Error("Skill package exceeds entry limit");
      if (EXCLUDED.has(entry.name)) continue;
      if (entry.isSymbolicLink()) throw new Error("Linked skill package entries are unsupported");
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) { await scan(absolute, depth + 1); continue; }
      if (!entry.isFile()) throw new Error("Skill package contains a non-regular file");
      const stat = await fs.lstat(absolute); total += stat.size;
      if (total > 16777216 || files.length >= 256) throw new Error("Skill package exceeds size limit");
      const bytes = await boundedFile(absolute, stat.size);
      files.push({ absolute, relative: path.relative(root, absolute).replace(/\\/g, "/"), bytes,
        digest: createHash("sha256").update(bytes).digest("hex") });
    }
  };
  await scan(root, 0); return files.sort((a, b) => a.relative.localeCompare(b.relative));
}
async function boundedFile(file: string, size: number) {
  const handle = await fs.open(file, "r");
  try {
    const bytes = Buffer.alloc(size); let offset = 0;
    while (offset < size) {
      const read = await handle.read(bytes, offset, size - offset, offset); if (!read.bytesRead) break; offset += read.bytesRead;
    }
    if ((await handle.stat()).size !== size || offset !== size) throw new Error("Skill changed during read");
    return bytes;
  } finally { await handle.close(); }
}
export function packageRevision(files: readonly PackageFile[]) {
  const hash = createHash("sha256");
  for (const file of files) hash.update(JSON.stringify([file.relative, file.bytes.length, file.digest]) + "\n");
  return hash.digest("hex");
}
