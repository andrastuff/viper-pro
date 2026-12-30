import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DetailedToolError } from "../tools/os/tool-error.js";

const KEEP_MS = 7 * 24 * 60 * 60_000, SWEEP_MS = 60 * 60_000, MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const NAME = /^lampiran-[0-9a-f]{16}\.(pdf|xlsx|docx|pptx|csv|txt|md|json|png|jpg|webp)$/;
/** First bytes in hex; an empty value is plain text without a signature. */
const TYPES: Record<string, string> = { pdf: "25504446", xlsx: "504b0304", docx: "504b0304", pptx: "504b0304", png: "89504e47", jpg: "ffd8ff", webp: "52494646",
  csv: "", txt: "", md: "", json: "" };
const MACROS = ["vbaProject", "macrosheets"];

const typeOf = (fileName: string) => {
  const ext = fileName.includes(".") ? fileName.split(".").at(-1)!.toLowerCase() : "";
  return ext === "jpeg" ? "jpg" : ext;
};

/** Files that members sent to one analyst bot. Names are random, so one chat cannot guess the files of another. */
export class AnalystInbox {
  constructor(private readonly dir: string, private readonly now: () => number = Date.now, private readonly maxTotal = MAX_TOTAL_BYTES) {}

  /** Why this kind of file is not accepted, or undefined. */
  refusal(fileName: string): string | undefined {
    const type = typeOf(fileName);
    if (Object.hasOwn(TYPES, type)) return undefined;
    if (/^(xls|xlsm|xlsb|doc|docm|ppt|pptm)$/.test(type)) return "format lama atau bermakro tidak diterima; simpan sebagai xlsx, docx, atau pptx";
    return "jenis file ini belum didukung; yang bisa: foto, PDF, Excel, CSV, Word, PowerPoint, dan teks";
  }

  /** Core only compares bytes here; the file is opened nowhere but in the sandbox. */
  async save(fileName: string, bytes: Uint8Array): Promise<{ readonly name: string } | { readonly refused: string }> {
    const refused = this.refusal(fileName) ?? contentRefusal(typeOf(fileName), Buffer.from(bytes));
    if (refused) return { refused };
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const name = `lampiran-${randomBytes(8).toString("hex")}.${typeOf(fileName)}`;
    await fs.writeFile(path.join(this.dir, name), bytes, { flag: "wx", mode: 0o600 });
    await this.sweep();
    return { name };
  }

  async read(name: string): Promise<Buffer> {
    const file = path.join(this.dir, name);
    const info = NAME.test(name) ? await fs.lstat(file).catch(() => undefined) : undefined;
    if (!info?.isFile() || this.expired(info.mtimeMs)) throw new DetailedToolError("Unknown attachment", `No attachment named ${name.slice(0, 60)}. Attachments are deleted after 7 days; ask the user to send the file again.`);
    return fs.readFile(file);
  }

  /** Removes expired files, then the oldest ones above the total size. */
  async sweep(): Promise<void> {
    const names = (await fs.readdir(this.dir).catch(() => [])).filter(name => NAME.test(name));
    const files = await Promise.all(names.map(async name => ({ name, info: await fs.lstat(path.join(this.dir, name)).catch(() => undefined) })));
    let total = 0;
    for (const { name, info } of files.sort((a, b) => (b.info?.mtimeMs ?? 0) - (a.info?.mtimeMs ?? 0))) {
      total += info?.size ?? 0;
      if (info && (this.expired(info.mtimeMs) || total > this.maxTotal)) await fs.rm(path.join(this.dir, name), { force: true });
    }
  }

  private expired(at: number) { return this.now() - at > KEEP_MS; }
}

function contentRefusal(type: string, content: Buffer): string | undefined {
  if (!content.length) return "file kosong";
  if (!content.toString("hex", 0, 8).startsWith(TYPES[type]!)) return `isi file bukan ${type} yang valid (mungkin rusak atau dikunci password)`;
  return TYPES[type] === TYPES.xlsx && MACROS.some(part => content.includes(part)) ? "file berisi makro" : undefined;
}

/** One folder per analyst account, outside the owner's workspace input folder. */
export class AnalystInboxes {
  constructor(private readonly root: string) {}
  of(actorId: string) { return new AnalystInbox(path.join(this.root, actorId)); }
  /** Files also expire when nobody writes to the bot any more. */
  async sweepAll(): Promise<void> {
    for (const entry of await fs.readdir(this.root, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) await this.of(entry.name).sweep();
  }
  startSweeping(): void {
    const sweep = () => void this.sweepAll().catch(error => console.error(JSON.stringify({ event: "viper_analyst_inbox_sweep_failed", message: (error as Error).message })));
    sweep();
    setInterval(sweep, SWEEP_MS).unref();
  }
}
