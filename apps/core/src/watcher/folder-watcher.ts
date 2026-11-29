import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export type DocumentKind = "invoice" | "ktp" | "npwp" | "bank_statement" | "contract" | "cv" | "other";

export interface WatchedFile {
  readonly path: string;
  readonly name: string;
  readonly kind: DocumentKind;
  readonly size: number;
  readonly sha256: string;
  readonly detectedAt: string;
}

export interface FolderWatcherOptions {
  readonly dirs: readonly string[];
  readonly onFile: (file: WatchedFile) => Promise<void> | void;
  readonly extensions?: ReadonlySet<string>;
  /** A file is reported only when its size and mtime were unchanged for this long (skips half-written downloads). */
  readonly settleMs?: number;
  readonly maxBytes?: number;
  readonly now?: () => number;
}

const DEFAULT_EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".xlsx", ".xls", ".csv", ".docx"]);
const PARTIAL = /\.(crdownload|part|tmp|download)$|^~\$|^\./i;
const RULES: ReadonlyArray<readonly [DocumentKind, RegExp]> = [
  ["bank_statement", /rekening[\s_-]*koran|mutasi|bank[\s_-]*statement|statement/i],
  ["invoice", /invoice|faktur|tagihan|inv[-_ ]?\d/i],
  ["ktp", /\bktp\b/i], ["npwp", /\bnpwp\b/i],
  ["contract", /kontrak|perjanjian|agreement|contract|\bnda\b/i],
  ["cv", /\bcv\b|resume|curriculum/i],
];

/** Classifies by file name only (no content is read), so the result is cheap and predictable. */
export function classifyDocument(name: string): DocumentKind {
  return RULES.find(([, pattern]) => pattern.test(name))?.[0] ?? "other";
}

/**
 * Polling watcher for business folders. Reports each new, settled file once per content hash and never
 * touches, moves or reads it beyond hashing; acting on a file is a separate, approved agent step.
 */
export class FolderWatcher {
  private readonly seen = new Set<string>();
  private readonly pending = new Map<string, { size: number; mtime: number; since: number }>();
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private primed = false;

  constructor(private readonly options: FolderWatcherOptions) {}

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.scan().catch(() => undefined); }, intervalMs);
    this.timer.unref();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  /** One pass. The first pass only records files that already exist, so old files are not re-reported on startup. */
  async scan(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      let reported = 0;
      for (const dir of this.options.dirs) reported += await this.scanDir(dir);
      this.primed = true;
      return reported;
    } finally { this.running = false; }
  }

  private async scanDir(dir: string): Promise<number> {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    let reported = 0;
    for (const entry of entries) {
      if (!this.eligibleName(entry)) continue;
      if (await this.visit(path.join(dir, entry.name), entry.name)) reported += 1;
    }
    return reported;
  }

  private eligibleName(entry: { readonly name: string; isFile(): boolean }): boolean {
    const exts = this.options.extensions ?? DEFAULT_EXT;
    return entry.isFile() && !PARTIAL.test(entry.name) && exts.has(path.extname(entry.name).toLowerCase());
  }

  private async visit(file: string, name: string): Promise<boolean> {
    const stat = await fs.stat(file).catch(() => undefined);
    if (!stat || stat.size === 0 || stat.size > (this.options.maxBytes ?? 50 * 1024 * 1024)) return false;
    const key = `${file}:${stat.size}:${stat.mtimeMs}`;
    if (this.seen.has(key)) return false;
    if (!this.primed) { this.seen.add(key); return false; }
    if (!this.settled(file, stat.size, stat.mtimeMs)) return false;
    this.seen.add(key);
    const sha256 = createHash("sha256").update(await fs.readFile(file)).digest("hex");
    if (this.seen.has(`sha:${sha256}`)) return false;
    this.seen.add(`sha:${sha256}`);
    await this.options.onFile({ path: file, name, kind: classifyDocument(name), size: stat.size, sha256, detectedAt: new Date((this.options.now ?? Date.now)()).toISOString() });
    return true;
  }

  /** True once size and mtime stayed unchanged for settleMs since first seen. */
  private settled(file: string, size: number, mtime: number): boolean {
    const now = (this.options.now ?? Date.now)(), prev = this.pending.get(file);
    if (!prev || prev.size !== size || prev.mtime !== mtime) { this.pending.set(file, { size, mtime, since: now }); return false; }
    if (now - prev.since < (this.options.settleMs ?? 5_000)) return false;
    this.pending.delete(file);
    return true;
  }
}
