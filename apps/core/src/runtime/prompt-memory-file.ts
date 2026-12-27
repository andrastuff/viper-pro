import fs from "node:fs/promises";
import path from "node:path";
import { sharedCompactionStabilizer, type CompactionStabilizer } from "./compaction-stabilizer.js";
import { factsRevision, rememberedFacts, restoreFacts } from "./compacted-facts.js";
import { sharedRunContextMemory, type RunContextMemory } from "./run-context-placement.js";

/**
 * What was added to earlier prompts (run context, context updates, kept lines, the reused summary) lives in memory only.
 * After a core restart that text was gone, old messages looked different and the next call wrote the whole history to the
 * prompt cache again (measured 20-27 Dec 2026: 52 calls within 5 minutes of the previous one, 5.5M tokens).
 * This keeps it in one owner-only file. It is a cache: a missing, damaged or oversized file only costs one rewrite.
 */
const VERSION = 1;
const MAX_FACTS = 3000;
const MAX_BYTES = 16 * 1024 * 1024;
const SAVE_EVERY_MS = 20_000;

interface Parts { readonly context: RunContextMemory; readonly stabilizer: CompactionStabilizer; }
const shared: Parts = { context: sharedRunContextMemory, stabilizer: sharedCompactionStabilizer };

export function promptMemoryFile(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".viper", "prompt-memory.json");
}

export class PromptMemoryFile {
  private timer: NodeJS.Timeout | undefined;
  private savedRevision = "";
  private writing: Promise<void> = Promise.resolve();

  constructor(readonly file: string, private readonly parts: Parts = shared) {}

  async load(): Promise<boolean> {
    try {
      if ((await fs.stat(this.file)).size > MAX_BYTES) return false;
      const data = JSON.parse(await fs.readFile(this.file, "utf8")) as Record<string, unknown>;
      if (data["version"] !== VERSION) return false;
      this.parts.context.restore(data["context"]);
      this.parts.stabilizer.restore(data["summaries"]);
      restoreFacts(data["facts"]);
      this.savedRevision = this.revision();
      return true;
    } catch { return false; }
  }

  /** Writes only after a change; writes never overlap, and a failed one is retried on the next round. */
  save(): Promise<void> {
    this.writing = this.writing.then(() => this.write()).catch(error => {
      console.warn(JSON.stringify({ event: "viper_prompt_memory_save_failed", error: String(error).slice(0, 200) }));
    });
    return this.writing;
  }

  start(): void {
    this.timer ??= setInterval(() => { void this.save(); }, SAVE_EVERY_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (!this.timer) return; // never started: nothing was loaded, so an existing file must not be replaced
    clearInterval(this.timer);
    this.timer = undefined;
    await this.save();
  }

  private revision(): string { return [this.parts.context.revision, this.parts.stabilizer.revision, factsRevision()].join(":"); }

  private async write(): Promise<void> {
    const revision = this.revision();
    if (revision === this.savedRevision) return;
    const facts = [...rememberedFacts()].filter(([, text]) => text !== "").slice(-MAX_FACTS);
    const text = JSON.stringify({ version: VERSION, context: this.parts.context.snapshot(), summaries: this.parts.stabilizer.snapshot(), facts });
    if (Buffer.byteLength(text) > MAX_BYTES) throw new Error("Prompt memory is too large to keep");
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    await fs.rm(temporary, { force: true });
    await fs.writeFile(temporary, text, { mode: 0o600 });
    await fs.rename(temporary, this.file);
    this.savedRevision = revision;
  }
}

/** Off with VIPER_PROMPT_MEMORY_FILE=off (the previous behaviour: memory only). */
export function promptMemoryFileEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_PROMPT_MEMORY_FILE?.trim().toLowerCase() !== "off";
}

let active: PromptMemoryFile | undefined;

/** Loads the file and keeps it up to date until stopPromptMemory. */
export async function startPromptMemory(workspaceRoot: string): Promise<void> {
  if (!promptMemoryFileEnabled()) return;
  const memory = new PromptMemoryFile(promptMemoryFile(workspaceRoot));
  const restored = await memory.load();
  console.log(JSON.stringify({ event: "viper_prompt_memory_loaded", restored, prompts: sharedRunContextMemory.size }));
  memory.start();
  active = memory;
}

export async function stopPromptMemory(): Promise<void> {
  const memory = active;
  active = undefined;
  await memory?.stop();
}
