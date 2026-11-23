export interface HttpDriverOptions {
  /** Backoff between stream reconnects; the run is never restarted, only re-read. */
  readonly reconnectDelaysMs?: readonly number[];
  readonly newId?: () => string;
  /** Page context from the embed host app, attached to each new user message (empty outside the panel). */
  readonly getContext?: () => Readonly<Record<string, unknown>>;
  /** Typewriter reveal in ms per word (0 = instant). Default 20, or 0 when NEXT_PUBLIC_STREAM_RESPONSE=false. */
  readonly streamDelayMs?: number;
  /** Tools this client runs when the model asks (embed panel: read_page); none on /chat. */
  readonly clientTools?: import("./client-tool-runner").ClientToolHandlers;
}
