/**
 * embed.js: installs the Viper chat panel into any web app (docs/architecture.md, "embed.js").
 *
 *   <button data-viper-toggle aria-label="Buka Ask Viper">
 *     Viper <span data-viper-badge hidden></span>
 *   </button>
 *   <script src="https://<viper-ui>/embed/v1.js" data-app="workspace" data-mode="push" data-width="420" defer></script>
 *
 * Page reading (read_page, only when the model asks): on by default; add data-page-read="off" to disable.
 *
 * Ready: `window.Viper` exists and `viper:ready` fired on window; <html data-viper-ready> is set
 * (CSS can keep the toggle hidden until then, so a down viper-ui never leaves a dead button).
 *
 * U3-02: Visual polish, drag-to-resize, unread badge, smooth animations, accessibility.
 * Framework-free, lightweight, responsive.
 */
import { attachResizer } from "./resize";
import { answerPageRead } from "./page-snapshot";

interface ViperApi {
  open(): void;
  close(): void;
  toggle(): void;
  setContext(context: Record<string, unknown>): void;
  on(event: "open" | "close" | "unread", listener: (detail: unknown) => void): () => void;
}

declare global {
  interface Window { Viper?: ViperApi }
}

type Mode = "overlay" | "push";

const script = document.currentScript as HTMLScriptElement | null;
const origin = new URL(script?.src ?? window.location.href).origin;
const app = script?.dataset.app ?? "default";
const mode: Mode = script?.dataset.mode === "push" ? "push" : "overlay";
const STATE_KEY = `viper-panel-open:${app}`;
const WIDTH_KEY = "viper-panel-width";
const target = new EventTarget();

let panel: HTMLElement | null = null;
let backdrop: HTMLElement | null = null;
let frame: HTMLIFrameElement | null = null;
let resizer: HTMLElement | null = null;
let context: Record<string, unknown> = {};
/** read_page: the panel may read this page only when the model asks. On by default for Duluin apps (only allowlisted
 * origins can host the panel); data-page-read="off" on the script tag disables it. */
const PAGE_READ = script?.dataset.pageRead !== "off";
/** Bumped when the loader gains a capability the panel relies on (2 = read_page). */
const LOADER_VERSION = 2;
let panelOpen = false;
let unreadCount = 0;
let lastTrigger: HTMLElement | null = null;

const MIN_HOST_WIDTH = 360;
const CLOSE_MS = 260;

function clampWidth(val: number): number {
  return Math.min(Math.max(val, 320), 720);
}

/** Saved/dragged width, limited so a pushed host page keeps at least MIN_HOST_WIDTH px. */
function effectiveWidth(): number {
  return Math.max(320, Math.min(panelWidth, window.innerWidth - MIN_HOST_WIDTH));
}

function isNarrowViewport(): boolean {
  if (typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(max-width: 767px)").matches;
}

function readSavedWidth(fallback: number): number {
  try {
    const saved = localStorage.getItem(WIDTH_KEY);
    if (!saved) return fallback;
    const parsed = Number(saved);
    if (Number.isFinite(parsed) && parsed >= 320 && parsed <= 720) return parsed;
  } catch { /* storage blocked */ }
  return fallback;
}

let panelWidth = readSavedWidth(clampWidth(Number(script?.dataset.width ?? 420) || 420));

function post(type: string, payload: unknown): void {
  try {
    frame?.contentWindow?.postMessage({ source: "viper", version: 1, type, payload }, origin);
  } catch { /* ignore message transport errors */ }
}

function createBackdrop(): HTMLElement {
  const el = document.createElement("div");
  el.id = "viper-backdrop";
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = "position:fixed;top:0;left:0;width:100vw;height:100dvh;background:rgba(0,0,0,0.32);"
    + "opacity:0;transition:opacity .25s ease;pointer-events:none;z-index:2147482999;";
  el.addEventListener("click", () => setOpen(false));
  document.body.appendChild(el);
  return el;
}

function ensureBackdropIfNeeded(): void {
  if (mode === "overlay" || isNarrowViewport()) {
    backdrop ??= createBackdrop();
  }
}

function createPanel(): HTMLElement {
  const element = document.createElement("aside");
  element.id = "viper-panel";
  element.setAttribute("role", "dialog");
  element.setAttribute("aria-label", "Ask Viper");
  element.style.cssText = `position:fixed;top:0;right:0;height:100dvh;width:${panelWidth}px;max-width:100vw;z-index:2147483000;overflow:hidden;`
    + "background:#fff;box-shadow:-8px 0 24px rgba(0,0,0,.12);transform:translateX(100%);visibility:hidden;"
    + "transition:transform .25s cubic-bezier(0.16, 1, 0.3, 1), width .15s ease;";
  element.setAttribute("inert", "");
  resizer = attachResizer(element, {
    enabled: () => !isNarrowViewport(),
    width: () => panelWidth,
    resize: (width) => {
      panelWidth = clampWidth(Math.min(width, window.innerWidth - MIN_HOST_WIDTH));
      element.style.width = `${panelWidth}px`;
      if (mode === "push" && !isNarrowViewport()) document.documentElement.style.setProperty("--viper-offset", `${panelWidth}px`);
      return panelWidth;
    },
    frame: () => frame,
    done: (width) => { try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* blocked */ } },
  });
  document.body.appendChild(element);
  return element;
}

function ensureFrame(): void {
  if (frame !== null) return;
  panel ??= createPanel();
  frame = document.createElement("iframe");
  frame.title = "Ask Viper";
  frame.src = `${origin}/embed?app=${encodeURIComponent(app)}`;
  frame.style.cssText = "border:0;width:100%;height:100%;display:block;";
  frame.addEventListener("load", () => post("context", context));
  panel.appendChild(frame);
}

function syncBackdrop(open: boolean, narrow: boolean): void {
  if (!backdrop) return;
  const showBackdrop = open && (mode === "overlay" || narrow);
  backdrop.style.opacity = showBackdrop ? "1" : "0";
  backdrop.style.pointerEvents = showBackdrop ? "auto" : "none";
}

function syncPushOffset(open: boolean, narrow: boolean): void {
  const pushed = open && mode === "push" && !narrow;
  document.documentElement.style.setProperty("--viper-offset", pushed ? `${effectiveWidth()}px` : "0px");
}

let hideTimer: ReturnType<typeof setTimeout> | undefined;

/** A closed panel is off-screen AND out of the tab order / accessibility tree (inert + hidden after the slide). */
function syncReachability(element: HTMLElement, open: boolean): void {
  clearTimeout(hideTimer);
  if (open) {
    element.removeAttribute("inert");
    element.style.visibility = "visible";
    return;
  }
  element.setAttribute("inert", "");
  hideTimer = setTimeout(() => { if (!panelOpen) element.style.visibility = "hidden"; }, CLOSE_MS);
}

function applyLayout(element: HTMLElement, open: boolean): void {
  const narrow = isNarrowViewport();
  if (resizer) resizer.style.display = narrow ? "none" : "block";
  element.style.width = narrow ? "100vw" : `${effectiveWidth()}px`;
  element.style.transform = open ? "translateX(0)" : "translateX(100%)";
  syncReachability(element, open);
  syncPushOffset(open, narrow);
  syncBackdrop(open, narrow);
}

function updateBadges(count: number): void {
  unreadCount = Math.max(0, count);
  document.querySelectorAll<HTMLElement>("[data-viper-badge]").forEach((badge) => {
    if (unreadCount > 0 && !panelOpen) {
      badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
      badge.removeAttribute("hidden");
      badge.style.display = "";
    } else {
      badge.setAttribute("hidden", "");
      badge.style.display = "none";
    }
  });
}

function remember(open: boolean): void {
  try { sessionStorage.setItem(STATE_KEY, open ? "1" : "0"); } catch { /* blocked */ }
}

function syncToggleAttributes(open: boolean): void {
  document.querySelectorAll<HTMLElement>("[data-viper-toggle]").forEach((el) => {
    el.setAttribute("aria-expanded", String(open));
    el.setAttribute("aria-controls", "viper-panel");
  });
}

function restoreOrSetFocus(open: boolean): void {
  if (open) {
    frame?.focus();
    return;
  }
  if (lastTrigger && typeof lastTrigger.focus === "function") {
    lastTrigger.focus();
  }
}

function setOpen(open: boolean): void {
  panelOpen = open;
  if (open) {
    ensureBackdropIfNeeded();
    ensureFrame();
    updateBadges(0);
  }
  if (!panel) return;
  applyLayout(panel, open);
  syncToggleAttributes(open);
  remember(open);
  post("visibility", { open });
  target.dispatchEvent(new CustomEvent(open ? "open" : "close"));
  restoreOrSetFocus(open);
}

const isOpen = () => panelOpen;

const api: ViperApi = {
  open: () => setOpen(true),
  close: () => setOpen(false),
  toggle: () => setOpen(!isOpen()),
  setContext: (next) => {
    // Page context is data for the model; keep it small (viper-ui rejects more than 2 KB).
    if (JSON.stringify(next ?? {}).length > 2048) return console.warn("Viper.setContext: context larger than 2 KB ignored");
    context = { ...next };
    post("context", context);
  },
  on: (event, listener) => {
    const handler = (e: Event) => listener((e as CustomEvent).detail);
    target.addEventListener(event, handler);
    return () => target.removeEventListener(event, handler);
  },
};

function onMessage(event: MessageEvent): void {
  if (event.origin !== origin || event.source !== frame?.contentWindow) return;
  const data = event.data as { source?: string; type?: string; payload?: unknown };
  if (data?.source !== "viper") return;
  // Handshake: (re)send capabilities (so the panel never waits on a feature an older embed.js lacks) and state.
  if (data.type === "ready") { post("host-info", { loader: LOADER_VERSION, pageRead: PAGE_READ }); post("context", context); post("visibility", { open: panelOpen }); }
  if (data.type === "request-close") api.close();
  if (data.type === "unread") onUnread(data.payload);
  if (data.type === "page-read") answerPageRead(data.payload, PAGE_READ, context, post);
}

function onUnread(payload: unknown): void {
  const count = (payload as { count?: unknown } | undefined)?.count;
  updateBadges(typeof count === "number" ? count : 0);
  target.dispatchEvent(new CustomEvent("unread", { detail: payload }));
}

function install(): void {
  if (window.Viper) return;
  window.Viper = api;
  document.addEventListener("click", (event) => {
    const trigger = (event.target as Element | null)?.closest?.("[data-viper-toggle]") as HTMLElement | null;
    if (trigger) {
      lastTrigger = trigger;
      api.toggle();
    }
  });
  // Escape in the host closes only a modal-like panel (overlay / narrow) and never one a host dialog already handled.
  // Inside the panel, viper-ui asks for close itself (request-close).
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !isOpen() || event.defaultPrevented) return;
    if (mode === "overlay" || isNarrowViewport()) api.close();
  });
  window.addEventListener("message", onMessage);
  window.addEventListener("resize", () => {
    if (panel && isOpen()) applyLayout(panel, true);
  });
  let reopen = false;
  try { reopen = sessionStorage.getItem(STATE_KEY) === "1"; } catch { /* blocked */ }
  if (reopen) api.open();
  // Hosts may load this script lazily: they call Viper.setContext on this event (or when window.Viper exists),
  // and can show their toggle button only once [data-viper-ready] is set.
  document.documentElement.setAttribute("data-viper-ready", "");
  window.dispatchEvent(new Event("viper:ready"));
}

install();

export {};
