/**
 * Live answer text from `message.delta` frames (provisional, one segment per model call). The segment is
 * shown after the text the answer already has; `message.completed` replaces it with the final text.
 */
export class LiveText {
  private call: string | null = null;
  private base = "";
  private text = "";

  /** Adds a chunk; returns the whole text to display. `current` = what the message shows now. */
  add(modelCallId: string, chunk: string, current: string): string {
    if (this.call !== modelCallId) {
      // A new model call: the previous live segment (if never completed) is dropped, not kept twice.
      this.base = this.call === null ? current : this.base;
      this.call = modelCallId;
      this.text = "";
    }
    this.text += chunk;
    return join(this.base, this.text);
  }

  /** Final text of the streamed segment, or null when this message was not streamed (use the typewriter). */
  complete(final: string): string | null {
    if (this.call === null) return null;
    const full = join(this.base, final);
    this.reset();
    return full;
  }

  /**
   * The streamed segment turned out to be narration (its message has tool calls): drop it from the answer.
   * Returns the answer text before the segment, or null when nothing was streamed.
   */
  discard(): string | null {
    if (this.call === null) return null;
    const base = this.base;
    this.reset();
    return base;
  }

  get active(): boolean {
    return this.call !== null;
  }

  reset(): void {
    this.call = null;
    this.base = "";
    this.text = "";
  }
}

const join = (base: string, text: string) => (base === "" ? text : text === "" ? base : `${base}\n\n${text}`);
