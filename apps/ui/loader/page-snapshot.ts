/**
 * read_page: a bounded, read-only snapshot of the page the user has open (part of embed.js; runs in the host
 * page, only when the model asks; on by default, a host can disable it with data-page-read="off").
 *
 * Never read: values of inputs/textareas/selects (labels only), passwords, contenteditable, hidden elements,
 * anything inside [data-viper-ignore], scripts/styles/iframes, and the Viper panel itself.
 * Sensitive query parameters are removed from the URL. Everything is size-capped.
 */
export type PageFocus = "page" | "selection" | "table" | "form";

export interface PageTable {
  readonly caption?: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly truncated: boolean;
}

export interface PageField {
  readonly label: string;
  readonly type: string;
  readonly required: boolean;
}

export interface PageSnapshot {
  readonly title: string;
  readonly url: string;
  readonly lang?: string;
  readonly selection?: string;
  readonly headings: readonly string[];
  readonly text: string;
  readonly tables: readonly PageTable[];
  readonly fields: readonly PageField[];
  readonly context?: Readonly<Record<string, unknown>>;
  readonly ignoredAreas: number;
  readonly truncated: boolean;
}

export const LIMITS = Object.freeze({ text: 12_000, selection: 4_000, tables: 5, rows: 50, cell: 120, fields: 40, headings: 30 });

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "IFRAME", "OBJECT", "EMBED", "SVG", "CANVAS",
  "INPUT", "TEXTAREA", "SELECT", "OPTION", "AUDIO", "VIDEO"]);
const BLOCK_TAGS = new Set(["P", "DIV", "SECTION", "ARTICLE", "LI", "TR", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER",
  "FOOTER", "NAV", "ASIDE", "MAIN", "DD", "DT", "BLOCKQUOTE", "PRE", "FIGCAPTION", "LABEL", "BR"]);
const SENSITIVE_PARAM = /token|code|pass|secret|key|auth|session|otp|sig|nonce|state/i;
const IGNORE = "[data-viper-ignore], #viper-panel, #viper-backdrop";

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** URL without the fragment and without query parameters that look like credentials. */
export function safeUrl(href: string): string {
  try {
    const url = new URL(href);
    url.hash = "";
    for (const name of [...url.searchParams.keys()]) if (SENSITIVE_PARAM.test(name)) url.searchParams.delete(name);
    return url.toString();
  } catch {
    return "";
  }
}

/** Ignored by the host, the Viper panel, or being edited by the user. */
function excluded(element: Element): boolean {
  if (element.closest(IGNORE)) return true;
  const editable = element.getAttribute("contenteditable");
  return (editable !== null && editable !== "false") || (element instanceof HTMLElement && element.isContentEditable);
}

function invisible(element: Element): boolean {
  if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") return true;
  const style = element.ownerDocument.defaultView?.getComputedStyle?.(element);
  return style !== undefined && (style.display === "none" || style.visibility === "hidden");
}

const hidden = (element: Element) => excluded(element) || invisible(element);

function tableOf(table: HTMLTableElement): PageTable {
  const rows = [...table.rows].filter((row) => !hidden(row));
  const cells = (row: HTMLTableRowElement) => [...row.cells].map((cell) => (hidden(cell) ? "" : cut(clean(cell.textContent ?? ""), LIMITS.cell)));
  const headRow = table.tHead?.rows[0] ?? (rows[0] && [...rows[0].cells].every((cell) => cell.tagName === "TH") ? rows[0] : undefined);
  const body = rows.filter((row) => row !== headRow);
  const caption = table.caption ? clean(table.caption.textContent ?? "") : "";
  return { ...(caption ? { caption } : {}), headers: headRow ? cells(headRow) : [],
    rows: body.slice(0, LIMITS.rows).map(cells), truncated: body.length > LIMITS.rows };
}

function fieldLabel(field: HTMLElement): string {
  const id = field.getAttribute("id");
  const byFor = id ? field.ownerDocument.querySelector(`label[for="${id.replace(/["\\]/g, "\\$&")}"]`)?.textContent : null;
  const wrapping = field.closest("label")?.textContent;
  return cut(clean(field.getAttribute("aria-label") ?? byFor ?? wrapping ?? field.getAttribute("placeholder") ?? field.getAttribute("name") ?? ""), 80);
}

/** Labels and types of visible form fields: what the form asks for, never what was typed. */
function fieldsOf(root: Element): PageField[] {
  const fields: PageField[] = [];
  for (const field of root.querySelectorAll<HTMLElement>("input, textarea, select")) {
    if (fields.length >= LIMITS.fields) break;
    const type = (field.getAttribute("type") ?? field.tagName.toLowerCase()).toLowerCase();
    if (["hidden", "submit", "button", "reset", "image"].includes(type) || hidden(field)) continue;
    const label = fieldLabel(field);
    if (label) fields.push({ label, type, required: field.hasAttribute("required") });
  }
  return fields;
}

/** Visible tables of the main area, independent of the text budget (focus "table" relies on them). */
function tablesOf(root: Element): PageTable[] {
  return [...root.querySelectorAll<HTMLTableElement>("table")].filter((table) => !hidden(table)).slice(0, LIMITS.tables).map(tableOf);
}

class TextCollector {
  readonly parts: string[] = [];
  readonly headings: string[] = [];
  tableCount = 0;
  size = 0;
  truncated = false;

  walk(node: Node): void {
    if (this.truncated) return;
    if (node.nodeType === Node.TEXT_NODE) this.push(clean(node.textContent ?? ""));
    else if (node.nodeType === Node.ELEMENT_NODE) this.element(node as Element);
  }

  private element(element: Element): void {
    if (SKIP_TAGS.has(element.tagName) || hidden(element)) return;
    if (element.tagName === "TABLE") return this.table();
    if (/^H[1-6]$/.test(element.tagName)) this.heading(clean(element.textContent ?? ""));
    const block = BLOCK_TAGS.has(element.tagName);
    if (block) this.push("\n");
    for (const child of element.childNodes) this.walk(child);
    if (block) this.push("\n");
  }

  /** Only a marker in the text; table contents come from tablesOf (outside the text budget). */
  private table(): void {
    this.tableCount += 1;
    this.push(`\n[tabel ${this.tableCount}]\n`);
  }

  private heading(text: string): void {
    if (text && this.headings.length < LIMITS.headings) this.headings.push(cut(text, 160));
  }

  private push(text: string): void {
    if (text === "") return;
    if (this.size + text.length > LIMITS.text) { this.truncated = true; return; }
    this.parts.push(text === "\n" ? "\n" : `${text} `);
    this.size += text.length + 1;
  }

  text(): string {
    return this.parts.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
}

function selectionText(win: Window): string | undefined {
  const selection = win.getSelection?.();
  if (!selection || selection.isCollapsed) return undefined;
  const anchor = selection.anchorNode?.parentElement;
  if (anchor && hidden(anchor)) return undefined;
  const text = clean(selection.toString());
  return text ? cut(text, LIMITS.selection) : undefined;
}

/** The snapshot sent to the model (as data, never instructions) when it calls read_page. */
export function pageSnapshot(doc: Document, win: Window, focus: PageFocus = "page",
  context: Readonly<Record<string, unknown>> = {}): PageSnapshot {
  const root = doc.querySelector("main, [role='main']") ?? doc.body;
  const collector = new TextCollector();
  if (focus !== "selection" && root) collector.walk(root);
  return {
    title: cut(clean(doc.title), 200),
    url: safeUrl(win.location.href),
    ...optional({ lang: doc.documentElement.getAttribute("lang") ?? undefined, selection: selectionText(win) }),
    headings: collector.headings,
    text: focus === "table" ? "" : collector.text(),
    ...sections(root, focus),
    ...(Object.keys(context).length > 0 ? { context } : {}),
    ignoredAreas: doc.querySelectorAll("[data-viper-ignore]").length,
    truncated: collector.truncated,
  };
}

/** Tables for "page"/"table", form field labels for "page"/"form"; nothing for "selection". */
function sections(root: Element | null, focus: PageFocus): { tables: PageTable[]; fields: PageField[] } {
  if (root === null) return { tables: [], fields: [] };
  return {
    tables: focus === "page" || focus === "table" ? tablesOf(root) : [],
    fields: focus === "page" || focus === "form" ? fieldsOf(root) : [],
  };
}

/** Only the entries that have a value (no empty keys sent to the model). */
function optional(values: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])));
}

const FOCUSES: readonly PageFocus[] = ["page", "selection", "table", "form"];

/**
 * The loader's answer to a panel "page-read" request (the model called read_page). Only when the host opted in
 * (unless the script tag has data-page-read="off"); otherwise "not_allowed", and the model tells the user so.
 */
export function answerPageRead(payload: unknown, allowed: boolean, context: Readonly<Record<string, unknown>>,
  post: (type: string, payload: unknown) => void): void {
  const { requestId, focus } = (payload ?? {}) as { requestId?: unknown; focus?: unknown };
  if (typeof requestId !== "string" || requestId.length > 128) return;
  if (!allowed) return post("page-snapshot", { requestId, error: "not_allowed" });
  const mode = FOCUSES.includes(focus as PageFocus) ? (focus as PageFocus) : "page";
  try {
    post("page-snapshot", { requestId, snapshot: pageSnapshot(document, window, mode, context) });
  } catch {
    post("page-snapshot", { requestId, error: "failed" });
  }
}
