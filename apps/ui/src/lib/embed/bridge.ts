import { readBrowserToken } from "@/lib/auth/session";
import type { ChatDriver } from "@/lib/chat/types";
import { allowedEmbedOrigins, learnParentOrigin, postToParent } from "./origins";
import { parseHostMessage, type HostInfo, type PageSnapshotReply } from "./protocol";

/** Latest page context from the host app; sent with the next user message (as data). */
let pageContext: Readonly<Record<string, unknown>> = {};
export const currentPageContext = (): Readonly<Record<string, unknown>> => pageContext;

const pendingSnapshots = new Map<string, (reply: PageSnapshotReply) => void>();
/** Capabilities announced by the host page's embed.js; null until it answers "ready" (older loaders never do). */
let hostInfo: HostInfo | null = null;

/**
 * read_page from the panel: asks the host page (embed.js) for a snapshot of itself. Resolves with the snapshot
 * or an error code (`not_embedded`, `not_allowed`, `timeout`, ...); never rejects.
 */
export function requestPageSnapshot(focus: string | undefined, win: Window = window, timeoutMs = 5000): Promise<PageSnapshotReply> {
  const requestId = `page-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  if (win.parent === win || win.parent === undefined) return Promise.resolve({ requestId, error: "not_embedded" });
  if (hostInfo === null) return Promise.resolve({ requestId, error: "loader_outdated" });
  if (!hostInfo.pageRead) return Promise.resolve({ requestId, error: "not_allowed" });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pendingSnapshots.delete(requestId); resolve({ requestId, error: "timeout" }); }, timeoutMs);
    pendingSnapshots.set(requestId, (reply) => { clearTimeout(timer); pendingSnapshots.delete(requestId); resolve(reply); });
    if (!postToParent("page-read", { requestId, ...(focus ? { focus } : {}) }, win)) {
      clearTimeout(timer); pendingSnapshots.delete(requestId); resolve({ requestId, error: "not_embedded" });
    }
  });
}

/** Ask the host app to close the panel (replaces postMessage(..., "*")). */
export function requestClose(win: Window = window): boolean {
  return postToParent("request-close", {}, win);
}

/**
 * Iframe side of the protocol. Sends `ready`, accepts `context` and `visibility` only from the
 * allowed parent, and reports `unread` answers while the panel is hidden. Returns a dispose function.
 */
export function startEmbedBridge(driver: ChatDriver, win: Window = window, allowed: readonly string[] = allowedEmbedOrigins()): () => void {
  let visible = true;
  let unread = 0;
  const report = (count: number) => {
    unread = count;
    postToParent("unread", { count }, win);
  };

  const onMessage = (event: MessageEvent) => {
    const message = parseHostMessage(event, win.parent, allowed);
    if (message === null) return;
    learnParentOrigin(event.origin);
    if (message.type === "context") pageContext = message.payload;
    else if (message.type === "page-snapshot") pendingSnapshots.get(message.payload.requestId)?.(message.payload);
    else if (message.type === "host-info") hostInfo = message.payload;
    else {
      visible = message.payload.open;
      if (visible && unread > 0) report(0);
    }
  };
  win.addEventListener("message", onMessage);
  // Focus lives in the iframe while the panel is open, so the host never sees this Escape.
  // Inner dialogs (history drawer) handle Escape first and call preventDefault.
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) requestClose(win);
  };
  win.addEventListener("keydown", onKey);

  // An answer or a question for the user that arrives while the panel is hidden counts as unread.
  let attention = attentionKey(driver);
  const unsubscribe = driver.subscribe(() => {
    const next = attentionKey(driver);
    if (next !== attention && next !== "" && !visible) report(unread + 1);
    attention = next;
  });

  postToParent("ready", { needsToken: readBrowserToken() === null }, win);
  return () => {
    win.removeEventListener("message", onMessage);
    win.removeEventListener("keydown", onKey);
    unsubscribe();
  };
}

/** Changes when something new needs the user's attention: a finished answer, an approval or a question. */
function attentionKey(driver: ChatDriver): string {
  const state = driver.getState();
  if (state.approval) return `approval:${state.approval.approvalId}`;
  if (state.input) return `input:${state.input.question}`;
  const last = state.messages.at(-1);
  return last?.role === "assistant" && !last.streaming && last.text !== "" ? `answer:${last.id}` : "";
}
