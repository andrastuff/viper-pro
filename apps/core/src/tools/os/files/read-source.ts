import fs from "node:fs/promises";

export const SCAN_BYTES = 2_097_152;

export function utf8Prefix(text: string, maximum: number) {
  const bytes = Buffer.from(text);
  if (bytes.length <= maximum) return text;
  let end = maximum;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

export async function boundedRead(file: string) {
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Expected a regular file");
    const bytes = Buffer.alloc(Math.min(stat.size, SCAN_BYTES));
    let offset = 0;
    while (offset < bytes.length) {
      const read = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!read.bytesRead) break;
      offset += read.bytesRead;
    }
    return { bytes: bytes.subarray(0, offset), size: stat.size, partial: stat.size > offset };
  } finally {
    await handle.close();
  }
}
