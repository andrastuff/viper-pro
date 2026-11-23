/** Store access the typewriter needs; text lives in the chat store, the full target lives here. */
export interface TypewriterTarget {
  readonly textOf: (id: string) => string | undefined;
  readonly setText: (id: string, text: string) => void;
  readonly endStreaming: (id: string) => void;
}

/**
 * Word-by-word reveal of whole messages (the engine sends complete messages, no deltas yet).
 * The full text is kept as `target`, so a reveal can always be completed at once: nothing is lost
 * when a run ends, a new run starts or the user opens another conversation. One message at a time.
 */
export class Typewriter {
  private active: { id: string; target: string; timer: ReturnType<typeof setTimeout> | null; endStreaming: boolean } | null = null;

  constructor(private readonly delayMs: number, private readonly store: TypewriterTarget) {}

  /** Adds a segment (joined with a blank line) to the message and reveals it. */
  append(id: string, segment: string): void {
    const current = this.active?.id === id ? this.active.target : this.store.textOf(id) ?? "";
    const target = current === "" ? segment : `${current}\n\n${segment}`;
    if (this.delayMs <= 0) {
      this.store.setText(id, target);
      return;
    }
    if (this.active && this.active.id !== id) this.flush();
    if (this.active) this.active.target = target;
    else this.active = { id, target, timer: null, endStreaming: false };
    if (this.active.timer === null) this.step();
  }

  /** True when `id` is still being revealed; its streaming flag is cleared once the text is out. */
  endStreamingWhenDone(id: string): boolean {
    if (this.active?.id !== id) return false;
    this.active.endStreaming = true;
    return true;
  }

  isRevealing(id: string): boolean {
    return this.active?.id === id;
  }

  /** Shows the whole text now. */
  flush(): void {
    const active = this.active;
    if (active === null) return;
    this.store.setText(active.id, active.target);
    this.finish();
  }

  /** Drops the reveal without touching the store (the messages were replaced). */
  cancel(): void {
    if (this.active?.timer) clearTimeout(this.active.timer);
    this.active = null;
  }

  private step(): void {
    const active = this.active;
    if (active === null) return;
    active.timer = null;
    const shown = this.store.textOf(active.id);
    if (shown === undefined || shown.length >= active.target.length) {
      this.finish();
      return;
    }
    const rest = active.target.slice(shown.length);
    const word = /^\s*\S+\s*/.exec(rest)?.[0] ?? rest;
    this.store.setText(active.id, active.target.slice(0, shown.length + word.length));
    active.timer = setTimeout(() => this.step(), this.delayMs);
  }

  private finish(): void {
    const active = this.active;
    this.cancel();
    if (active?.endStreaming) this.store.endStreaming(active.id);
  }
}
