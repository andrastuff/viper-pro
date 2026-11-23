/**
 * Server-Sent Events parser for fetch streams (EventSource cannot send an Authorization header).
 * Same rules as viper-engine's client parser: CR/LF/CRLF line endings, `:` comments (heartbeats)
 * ignored, multi-line `data` joined with "\n", a frame ends at an empty line, bounded frame size.
 */
export interface SseFrame {
  readonly id?: string;
  readonly event?: string;
  readonly data: string;
}

export class SseParser {
  private pending = "";
  private data: string[] = [];
  private id: string | undefined;
  private event: string | undefined;
  private size = 0;

  constructor(private readonly maxFrameChars = 1_048_576) {}

  feed(text: string): SseFrame[] {
    this.pending += text;
    const frames: SseFrame[] = [];
    for (;;) {
      const index = this.pending.search(/[\r\n]/);
      if (index < 0 || (this.pending[index] === "\r" && index === this.pending.length - 1)) break;
      const width = this.pending[index] === "\r" && this.pending[index + 1] === "\n" ? 2 : 1;
      const line = this.pending.slice(0, index);
      this.pending = this.pending.slice(index + width);
      this.size += line.length + width;
      if (this.size > this.maxFrameChars) throw new Error("SSE frame too large");
      const frame = this.line(line);
      if (frame) frames.push(frame);
    }
    return frames;
  }

  private line(line: string): SseFrame | undefined {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return undefined;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const raw = colon < 0 ? "" : line.slice(colon + 1);
    const value = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (field === "data") this.data.push(value);
    else if (field === "event") this.event = value;
    else if (field === "id" && !value.includes("\0")) this.id = value;
    return undefined;
  }

  private dispatch(): SseFrame | undefined {
    const frame = this.data.length === 0 ? undefined : {
      data: this.data.join("\n"),
      ...(this.id === undefined ? {} : { id: this.id }),
      ...(this.event === undefined ? {} : { event: this.event }),
    };
    this.data = [];
    this.id = undefined;
    this.event = undefined;
    this.size = 0;
    return frame;
  }
}
