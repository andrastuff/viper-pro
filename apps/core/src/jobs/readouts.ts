import fs from "node:fs/promises";
export function delay(ms: number, signal?: AbortSignal) {
  let timer: ReturnType<typeof setTimeout>; let resolve!: () => void;
  const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); resolve(); };
  const done = new Promise<void>(value => { resolve = value; timer = setTimeout(finish, ms); });
  signal?.addEventListener("abort", finish, { once: true }); if (signal?.aborted) finish();
  return { done, cancel: finish };
}
export async function waitFor(done: Promise<void>, ms: number, signal?: AbortSignal) {
  const wait = delay(ms, signal); try { await Promise.race([done, wait.done]); } finally { wait.cancel(); }
}
export async function tail(file: string, maximum: number) {
  const handle = await fs.open(file, "r").catch(() => undefined); if (!handle) return "";
  try {
    const { size } = await handle.stat(), length = Math.min(size, maximum), bytes = Buffer.alloc(length);
    await handle.read(bytes, 0, length, size - length);
    const text = bytes.toString("utf8").replace(/^\uFFFD+/, "");
    return size > length ? "...(earlier output in log file)\n" + text : text;
  } finally { await handle.close(); }
}
export function progress(text: string) {
  return text.split(/\r?\n/).map(line => line.trim()).reverse()
    .find(line => /\bPROGRESS\b|\b\d{1,3}(?:\.\d+)?\s?%|\b\d+\s?\/\s?\d+\b/i.test(line))?.slice(0, 200);
}
