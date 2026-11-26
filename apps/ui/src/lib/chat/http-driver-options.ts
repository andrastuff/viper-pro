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
  /** Interval between backend readiness polls during auto-resume after Core loss (ms). */
  readonly readyPollMs?: number;
  /**
   * While a conversation is open and idle, how often (ms) to check for a run this browser did not start, e.g. a scheduled follow-up,
   * and show it live. Default 0 (off); the app's driver sets 5000.
   */
  readonly idlePollMs?: number;
}
