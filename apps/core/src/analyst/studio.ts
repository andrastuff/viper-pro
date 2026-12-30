import fs from "node:fs/promises";
import path from "node:path";
import { DetailedToolError } from "../tools/os/tool-error.js";
import type { QueryLimits, QueryResult } from "./database.js";
import { REPORT_DIR, reportStamp } from "./report.js";
import type { StudioFile, StudioLook, StudioReply, StudioRunner } from "./studio-container.js";

export interface StudioInput {
  readonly project: string;
  readonly files: readonly { readonly name: string; readonly content: string }[];
  readonly edits: readonly { readonly file: string; readonly find: string; readonly replace: string }[];
  readonly data: readonly { readonly name: string; readonly sql: string }[];
  /** Names of received files; the code finds them in in/. */
  readonly attachments: readonly string[];
  readonly look?: StudioLook | undefined;
  readonly deliver: readonly string[];
}
export interface StudioSources { query(sql: string, limits: QueryLimits): Promise<QueryResult>; attachment(name: string): Promise<Buffer> }
/** Text from line `offset`, or `pages` as an image. */
export interface AttachmentView { readonly offset: number; readonly sheet?: string | undefined; readonly pages?: readonly number[] | undefined }
export interface StudioResult { readonly reply?: StudioReply; readonly outputs: string[]; readonly datasets: { name: string; rows: number; truncated: boolean; hiddenColumns: string[] }[]; readonly delivered: string[] }
type Query = StudioSources["query"];

const STUDIO_DIR = "studio", MAIN = "main.py", KEEP_PROJECTS = 8, ATTACHED = "attachments.json", MAX_ATTACHED = 5;
const READER = new URL("../../sandbox/studio/attachment.py", import.meta.url), READ_SECONDS = 90, READ_MS = 200_000;
/** The engine gives up on a tool call after 300 s, so waiting, queries, code and previews share one shorter deadline. */
const DEADLINE_MS = 270_000, WAIT_MS = 60_000, CODE_SECONDS = 120, PREVIEW_MS = 85_000;
const DATA_LIMITS = { rows: 50_000, bytes: 20 * 1024 * 1024, timeoutMs: 60_000 }, MAX_DATA_BYTES = 40 * 1024 * 1024;
const OUTPUT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(pdf|xlsx|pptx|docx|png|jpg)$/;
const SIGNATURES: Record<string, string> = { pdf: "25504446", xlsx: "504b0304", pptx: "504b0304", docx: "504b0304", png: "89504e47", jpg: "ffd8ff" };
/** Parts that make a document act when somebody opens it. Zip entry names are stored as plain text, so a scan finds them. */
const ACTIVE = ["vbaProject", "vbaData", "/activeX/", "/externalLinks/", "macrosheets", "/JavaScript", "/Launch"];

const problem = (detail: string) => new DetailedToolError("Design failed", detail);
const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

/** Untrusted code made these files: only known names and types without active content are kept. */
export function checkedOutput({ name, content }: StudioFile): StudioFile {
  if (!OUTPUT_NAME.test(name)) throw problem(`Output name "${name.slice(0, 80)}" is not allowed: use letters, digits, dot, dash or underscore, and pdf, xlsx, pptx, docx, png or jpg.`);
  if (!content.toString("hex", 0, 4).startsWith(SIGNATURES[extension(name)]!)) throw problem(`${name} is not a valid ${extension(name)} file.`);
  const active = ACTIVE.find(part => content.includes(part));
  if (active) throw problem(`${name} contains active content (${active}), which is not allowed.`);
  return { name, content };
}

/** One report at a time on this host; two more may wait briefly. */
export class StudioQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private size = 0;
  constructor(private readonly waitMs = WAIT_MS) {}
  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.size >= 3) throw problem("Other reports are being made. Try again in a minute.");
    this.size++;
    let expired = false, timer: ReturnType<typeof setTimeout> | undefined;
    const turn = this.tail.then(() => { clearTimeout(timer); return expired ? undefined : work(); });
    this.tail = turn.catch(() => undefined).finally(() => { this.size--; });
    const busy = new Promise<never>((_, reject) => { timer = setTimeout(() => { expired = true; reject(problem("Another report is still being made. Try again in a minute.")); }, this.waitMs); });
    return Promise.race([turn as Promise<T>, busy]);
  }
}

/**
 * Report projects of one account: source files and query results that core wrote itself, plus the checked outputs of the
 * last run. A container never sees this folder; it receives copies and returns bytes.
 */
export class Studio {
  constructor(private readonly runner: StudioRunner, private readonly queue = new StudioQueue()) {}

  design(workspaceRoot: string, input: StudioInput, sources: StudioSources, signal?: AbortSignal): Promise<StudioResult> {
    const deadline = Date.now() + DEADLINE_MS;
    return this.queue.run(() => this.work(workspaceRoot, input, sources, deadline, signal));
  }

  /** Opens one received file. Parsers for untrusted formats run in the container only. */
  read(name: string, content: Buffer, view: AttachmentView, signal?: AbortSignal): Promise<StudioReply> {
    const type = extension(name), image = /^(png|jpg|webp)$/.test(type);
    if (view.pages && !image && !/^(pdf|xlsx|docx|pptx)$/.test(type)) throw problem(`A ${type} file has no pages to show; read its text instead.`);
    return this.queue.run(async () => {
      // The preview code detects image types by content, so webp may travel under a png name.
      const file = `view.${image ? "png" : type}`;
      if (image || view.pages) return this.runner({ files: [{ name: `out/${file}`, content }], run: false, seconds: 1, look: { file, pages: image ? [1] : view.pages } }, READ_MS, signal);
      const options = Buffer.from(JSON.stringify({ name, offset: view.offset, sheet: view.sheet ?? null }));
      return this.runner({ files: [{ name: MAIN, content: await fs.readFile(READER) }, { name: "options.json", content: options }, { name: `in/${name}`, content }], run: true, seconds: READ_SECONDS }, READ_MS, signal);
    });
  }

  private async work(workspaceRoot: string, input: StudioInput, sources: StudioSources, deadline: number, signal?: AbortSignal): Promise<StudioResult> {
    const folder = path.join(workspaceRoot, STUDIO_DIR, input.project), change = changes(input);
    for (const part of ["src", "data", "out"]) await fs.mkdir(path.join(folder, part), { recursive: true });
    await saveSources(folder, input);
    const attached = await attachments(folder, input.attachments, sources);
    const datasets = await saveData(folder, input.data, (sql, limits) => sources.query(sql, limits), deadline);
    const reply = change || input.look ? await this.container(folder, input, change ? attached : [], change, deadline, signal) : undefined;
    if (change) await replaceOutputs(folder, reply!);
    await prune(path.join(workspaceRoot, STUDIO_DIR), input.project);
    const delivered = succeeded(reply) ? await deliver(folder, workspaceRoot, input.deliver) : [];
    return { ...(reply ? { reply } : {}), datasets, outputs: await fs.readdir(path.join(folder, "out")), delivered };
  }

  private async container(folder: string, input: StudioInput, attached: readonly StudioFile[], change: boolean, deadline: number, signal?: AbortSignal) {
    const files = [...attached, ...await contents(folder, "src", ""), ...await contents(folder, "data", "data/"), ...change ? [] : await contents(folder, "out", "out/")];
    if (change && !files.some(file => file.name === MAIN)) throw problem(`The project has no ${MAIN}. Send it in files; it must write the report to out/.`);
    if (input.look && !change && !files.some(file => file.name === `out/${input.look!.file}`)) throw problem(`No output named ${input.look.file}.`);
    const seconds = Math.min(CODE_SECONDS, Math.floor((deadline - Date.now() - PREVIEW_MS) / 1000));
    if (seconds < 20) throw problem("The queries took too long, so no time was left for the design. Aggregate more in SQL and try again.");
    return this.runner({ files, run: change, seconds, look: input.look }, deadline - Date.now(), signal);
  }
}

function changes(input: StudioInput): boolean {
  const change = input.files.length + input.edits.length + input.data.length + input.attachments.length > 0;
  if (!change && !input.look && !input.deliver.length) throw problem("Nothing to do: send files, edits or data to run the design, look to view it, or deliver to attach files.");
  return change;
}
const succeeded = (reply: StudioReply | undefined) => !reply || (reply.exitCode === 0 && !reply.problems.length);

async function contents(folder: string, part: string, prefix: string): Promise<StudioFile[]> {
  const names = (await fs.readdir(path.join(folder, part))).sort();
  return Promise.all(names.map(async name => ({ name: prefix + name, content: await fs.readFile(path.join(folder, part, name)) })));
}

async function saveSources(folder: string, { files, edits }: StudioInput) {
  const changed = new Map(files.map(file => [file.name, file.content]));
  for (const { file, find, replace } of edits) {
    const text = changed.get(file) ?? await fs.readFile(path.join(folder, "src", file), "utf8").catch(() => { throw problem(`No source file named ${file} in this project.`); });
    if (text.split(find).length !== 2) throw problem(`The text to find must occur exactly once in ${file}; found ${text.split(find).length - 1}. No file was changed.`);
    changed.set(file, text.replace(find, () => replace));
  }
  for (const [name, content] of changed) await fs.writeFile(path.join(folder, "src", name), content);
}

/** A project remembers only the names: the files stay in the inbox and expire there. Code that needs an expired one fails with its name. */
async function attachments(folder: string, names: readonly string[], sources: StudioSources): Promise<StudioFile[]> {
  const file = path.join(folder, ATTACHED), load = async (name: string) => ({ name: `in/${name}`, content: await sources.attachment(name) });
  const known = JSON.parse(await fs.readFile(file, "utf8").catch(() => "[]")) as string[];
  const added = await Promise.all(names.map(load)), kept = known.filter(name => !names.includes(name)).slice(0, Math.max(0, MAX_ATTACHED - names.length));
  if (names.length) await fs.writeFile(file, JSON.stringify([...names, ...kept]));
  const older = await Promise.all(kept.map(name => load(name).catch(() => undefined)));
  return [...added, ...older.filter(item => item !== undefined)];
}

async function saveData(folder: string, data: StudioInput["data"], query: Query, deadline: number) {
  const saved: { name: string; rows: number; truncated: boolean; hiddenColumns: string[] }[] = [];
  let bytes = 0;
  for (const { name, sql } of data) {
    const timeoutMs = Math.min(DATA_LIMITS.timeoutMs, deadline - Date.now() - PREVIEW_MS - 20_000);
    if (timeoutMs < 1000) throw problem("The queries took too long. Aggregate more in SQL or use fewer datasets.");
    const result = await query(sql, { ...DATA_LIMITS, timeoutMs }), text = JSON.stringify({ columns: result.columns, rows: result.rows, truncated: result.truncated });
    bytes += Buffer.byteLength(text);
    if (bytes > MAX_DATA_BYTES) throw problem("The datasets are larger than 40 MB together. Aggregate more in SQL.");
    await fs.writeFile(path.join(folder, "data", `${name}.json`), text);
    saved.push({ name, rows: result.rows.length, truncated: result.truncated, hiddenColumns: result.hiddenColumns });
  }
  return saved;
}

/** A failed run leaves no older output behind that could be delivered by mistake. */
async function replaceOutputs(folder: string, reply: StudioReply) {
  const out = path.join(folder, "out");
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out);
  if (!succeeded(reply)) return;
  for (const file of reply.files.map(checkedOutput)) await fs.writeFile(path.join(out, file.name), file.content);
}

async function deliver(folder: string, workspaceRoot: string, names: readonly string[]): Promise<string[]> {
  if (!names.length) return [];
  const target = path.join(workspaceRoot, REPORT_DIR), available = await fs.readdir(path.join(folder, "out")), stamp = reportStamp();
  const missing = names.find(name => !available.includes(name));
  if (missing) throw problem(`No output named ${missing}. Available: ${available.join(", ") || "none"}.`);
  await fs.mkdir(target, { recursive: true });
  return Promise.all(names.map(async name => {
    const dot = name.lastIndexOf("."), file = `${name.slice(0, dot).replace(/[^A-Za-z0-9]+/g, "-")}-${stamp}${name.slice(dot)}`;
    await fs.copyFile(path.join(folder, "out", name), path.join(target, file), fs.constants.COPYFILE_EXCL);
    return `${REPORT_DIR}/${file}`;
  }));
}

/** Projects hold query results, so only the most recent ones stay on disk. */
async function prune(root: string, current: string) {
  const entries = (await fs.readdir(root)).filter(name => name !== current);
  const aged = await Promise.all(entries.map(async name => ({ name, at: (await fs.stat(path.join(root, name, "src")).catch(() => undefined))?.mtimeMs ?? 0 })));
  for (const { name } of aged.sort((a, b) => b.at - a.at).slice(KEEP_PROJECTS - 1)) await fs.rm(path.join(root, name), { recursive: true, force: true });
}
