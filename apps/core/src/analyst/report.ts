import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { localVenvPython } from "../config/app-root.js";
import { executeProgram } from "../tools/os/shell.js";
import { DetailedToolError } from "../tools/os/tool-error.js";
import type { Cell } from "./database.js";

export const REPORT_DIR = "output/analyst";
export const REPORT_FORMATS = ["xlsx", "pdf"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export type ReportBlock =
  | { readonly type: "heading"; readonly level: number; readonly text: string }
  | { readonly type: "paragraph"; readonly text: string }
  | { readonly type: "bullets"; readonly items: readonly string[] }
  | { readonly type: "callout"; readonly variant: string; readonly text: string }
  | { readonly type: "kpis"; readonly items: readonly { readonly value: string; readonly label: string }[] }
  | { readonly type: "table"; readonly typed: true; readonly caption: string; readonly sheet: string; readonly rows: readonly (readonly Cell[])[] };
export interface ReportInput {
  readonly title: string; readonly subtitle?: string | undefined; readonly formats: readonly ReportFormat[];
  readonly landscape: boolean; readonly blocks: readonly ReportBlock[];
}
export interface ReportFile { readonly path: string; readonly format: string; readonly bytes: number }
export interface ReportConfig { readonly skillDir: string; readonly python?: string | undefined; readonly browser?: string | undefined; readonly theme: string; readonly runAs: string }
interface Identity { readonly uid: number; readonly gid: number }

const TIMEOUT_MS = 120_000;
const MAX_REPORT_BYTES = 20 * 1024 * 1024;

export function reportConfig(skillDir: string, env: NodeJS.ProcessEnv = process.env): ReportConfig {
  return { skillDir, runAs: env.VIPER_ANALYST_REPORT_USER?.trim() || "viper-report", python: env.VIPER_ANALYST_PYTHON?.trim() || undefined, browser: env.VIPER_ANALYST_BROWSER?.trim() || undefined, theme: env.VIPER_ANALYST_REPORT_THEME?.trim() || "duluin" };
}

/** A root process never renders reports as root: without the unprivileged account the report fails instead. */
async function unprivileged(user: string): Promise<Identity | undefined> {
  if (process.getuid?.() !== 0) return undefined;
  const id = async (flag: string) => Number((await promisify(execFile)("id", [flag, user])).stdout.trim());
  if (/^[a-z_][a-z0-9_-]{0,31}$/.test(user)) try {
    const identity = { uid: await id("-u"), gid: await id("-g") };
    if (identity.uid > 0 && identity.gid > 0) return identity;
  } catch { /* reported below */ }
  throw new DetailedToolError("Report account missing", `The unprivileged account "${user}" for building reports does not exist. Ask the operator to create it.`);
}

async function giveTo(folder: string, identity: Identity) {
  for (const entry of await fs.readdir(folder, { withFileTypes: true, recursive: true })) await fs.lchown(path.join(entry.parentPath, entry.name), identity.uid, identity.gid);
  await fs.lchown(folder, identity.uid, identity.gid);
}

/**
 * Builds the files in a throw-away folder that holds only a copy of the renderer and this report's data. The renderer
 * gets no workspace path and no credentials; only finished regular files are copied back.
 */
export async function buildReport(workspaceRoot: string, input: ReportInput, config: ReportConfig, signal?: AbortSignal): Promise<ReportFile[]> {
  const identity = await unprivileged(config.runAs);
  const job = await fs.mkdtemp(path.join(os.tmpdir(), "viper-report-"));
  try {
    await fs.cp(config.skillDir, path.join(job, "renderer"), { recursive: true, filter: source => path.basename(source) !== "__pycache__" });
    const name = `${slug(input.title)}-${reportStamp()}`;
    await fs.writeFile(path.join(job, "report.json"), JSON.stringify({ ...input, lang: "id", template: "report", theme: config.theme, outputDir: "out", fileName: name }));
    if (identity) await giveTo(job, identity);
    await render(job, config, identity !== undefined, signal);
    return await collectFiles(path.join(job, "out"), workspaceRoot, name, input.formats);
  } finally { await fs.rm(job, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined); }
}

async function render(job: string, config: ReportConfig, asOther: boolean, signal?: AbortSignal) {
  const python = config.python ?? localVenvPython() ?? (process.platform === "win32" ? "python" : "python3");
  const command = [python, "-I", "-X", "utf8", path.join(job, "renderer", "scripts", "docs.py")];
  const [binary, ...args] = asOther ? ["runuser", "-u", config.runAs, "--", ...command] : command;
  const result = await executeProgram(binary!, args, { cwd: job, env: renderEnvironment(job, config, asOther), timeoutMs: TIMEOUT_MS, maxBufferBytes: 65536, ...(signal ? { signal } : {}) });
  const errors = rendererErrors(result.stdout);
  if (result.exitCode !== 0 || errors) throw new DetailedToolError("Report failed", (errors || "The report renderer stopped without a result.").replaceAll(job, "").slice(0, 500));
}

function renderEnvironment(job: string, config: ReportConfig, asOther: boolean): Record<string, string> {
  return { VIPER_PRO_WORKSPACE_ROOT: job, VIPER_SKILL_PARAMS: JSON.stringify({ contentFile: "report.json" }),
    ...(config.browser ? { VIPER_BROWSER_EXECUTABLE: config.browser } : {}), ...(asOther ? { HOME: job, TMPDIR: job } : {}) };
}

function rendererErrors(stdout: string): string {
  try {
    const output = JSON.parse(stdout) as { error?: string; errors?: { format: string; error: string }[] };
    return output.error ?? (output.errors ?? []).map(item => `${item.format}: ${item.error}`).join("; ");
  } catch { return "The report renderer returned no readable result."; }
}

async function collectFiles(from: string, workspaceRoot: string, name: string, formats: readonly ReportFormat[]): Promise<ReportFile[]> {
  const target = path.join(workspaceRoot, REPORT_DIR);
  await fs.mkdir(target, { recursive: true });
  const files: ReportFile[] = [];
  for (const format of formats) {
    const source = path.join(from, `${name}.${format}`), info = await fs.lstat(source);
    if (!info.isFile() || info.size > MAX_REPORT_BYTES) throw new DetailedToolError("Report failed", `The ${format} file is larger than 20 MB; narrow the data.`);
    await fs.copyFile(source, path.join(target, `${name}.${format}`), fs.constants.COPYFILE_EXCL);
    files.push({ path: `${REPORT_DIR}/${name}.${format}`, format, bytes: info.size });
  }
  return files;
}

function slug(title: string) { return title.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "laporan"; }
export function reportStamp() { return new Date().toISOString().replace(/\D/g, "").slice(0, 17); }

/** Only finished reports of this account can be attached; the name carries no folder. */
export async function readReport(workspaceRoot: string, fileName: string): Promise<Buffer> {
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]{0,100}\.(xlsx|pdf|pptx|docx|png|jpg)$/.test(fileName)) throw new DetailedToolError("Unknown report", "Pass the file name returned by analyst_report or analyst_design.");
  const file = path.join(workspaceRoot, REPORT_DIR, fileName);
  const info = await fs.lstat(file).catch(() => undefined);
  if (!info?.isFile()) throw new DetailedToolError("Unknown report", `No report named ${fileName}. Create it with analyst_report or analyst_design first.`);
  return fs.readFile(file);
}
