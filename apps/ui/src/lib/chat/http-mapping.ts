import { isViperApiError } from "@/lib/viper/client";
import { withMemorySuggestion } from "@/lib/memory/suggestions";
import { withChartResults } from "@/lib/charts/messages";
import type { ApprovalView, ContentBlock, DurableEvent, Failure, PublicMessage } from "@/lib/viper/types";
import type { ChatError, ChatMessage, PendingApproval, ToolActivity, ToolStatus } from "./types";
import { patchTool, toolResultData, toolResultText, withNote, withTools } from "./timeline";
import { maskSecrets } from "./mask-secrets";
import { isLimitNotice } from "./auto-continue";
import { askRequestIn } from "@/lib/ask-user/request";

/** Labels for known tools; anything else is humanised from its name. */
const TOOL_TITLES: Readonly<Record<string, string>> = {
  // Agentic & Core tools
  os_file_read: "Read",
  os_file_write: "Write",
  os_file_edit: "Edit",
  os_grep: "Grep",
  os_glob: "Find files",
  os_directory_list: "List dir",
  os_shell_exec: "Shell",
  sandbox_exec: "Sandbox",
  sandbox_info: "Sandbox info",
  os_git_status: "Git status",
  os_git_diff: "Git diff",
  os_git_checkpoint: "Git checkpoint",
  os_git_rollback: "Git rollback",
  os_git_worktree_list: "Git worktree",
  os_git_worktree_add: "Git worktree add",
  os_git_worktree_remove: "Git worktree remove",
  os_system_stats: "System stats",
  os_info: "System info",
  os_process_list: "Processes",
  os_process_kill: "Kill process",
  os_project_check: "Project check",
  os_docker_list: "Docker",
  os_docker_compose: "Docker compose",
  python_execute: "Python",
  browser_open: "Open browser",
  browser_screenshot: "Screenshot",
  browser_session_open: "Buka browser",
  browser_snapshot: "Periksa halaman",
  browser_action: "Aksi browser",
  browser_session_screenshot: "Screenshot sesi",
  browser_login: "Login otomatis",
  browser_session_close: "Tutup browser",
  browser_session_list: "Daftar browser",
  progress_read: "Progress",
  progress_update: "Plan update",
  job_start: "Start job",
  job_status: "Job status",
  job_cancel: "Cancel job",
  web_search: "Web search",
  search_web: "Web search",
  read_page: "Membaca halaman ini",
  viper_memory_search: "Memori pengguna",
  viper_memory_suggest: "Saran memori",
  memory_save: "Simpan memori proyek",
  memory_search: "Cari memori proyek",
  memory_list: "Daftar memori proyek",
  memory_delete: "Hapus memori proyek",
  // HRIS tools
  hris_employees_get_profile: "Profil karyawan",
  hris_employees_search: "Cari karyawan",
  hris_employees_list_birthdays: "Ulang tahun karyawan",
  hris_employees_get_headcount: "Jumlah karyawan",
  hris_attendance_search_daily: "Kehadiran harian",
  hris_attendance_get_today_summary: "Ringkasan kehadiran hari ini",
  hris_attendance_get_period_summary: "Rekap kehadiran",
  hris_attendance_get_schedule: "Jadwal karyawan",
  hris_attendance_search_schedule: "Cari jadwal",
  hris_attendance_search_requests: "Pengajuan kehadiran",
  hris_attendance_list_shift_types: "Tipe shift",
  hris_attendance_create_schedule: "Buat jadwal shift",
  hris_companies_get_profile: "Profil perusahaan",
  hris_companies_get_settings: "Pengaturan perusahaan",
  hris_companies_update_setting: "Ubah pengaturan perusahaan",
  hris_companies_list_branches: "Daftar cabang",
  hris_companies_list_departments: "Daftar departemen",
  hris_companies_list_designations: "Daftar jabatan",
  hris_companies_list_holidays: "Hari libur",
  hris_companies_list_leave_types: "Jenis cuti",
};

/** Engine aliases look like `workin__hris_employees_get_profile`; the UI shows the remote tool name. */
export const remoteToolName = (name: string) => name.replace(/^[a-z][a-z0-9]{0,15}__/, "");

export function toolTitle(name: string): string {
  const remote = remoteToolName(name);
  const known = TOOL_TITLES[remote];
  if (known) return known;
  const stripped = remote
    .replace(/^os_file_/, "file_")
    .replace(/^os_/, "")
    .replace(/^(hris|acc|crm)_[a-z]+_/, "");
  const words = stripped.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function textOf(content: readonly ContentBlock[]): string {
  return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n\n").trim();
}

export function assistantReplyFlags(message: PublicMessage, text: string): Partial<Pick<ChatMessage, "answerId" | "budgetClosing" | "limitMessageId">> {
  const answerId = message.id;
  for (const block of message.content) {
    if (block.type !== "json") continue;
    const notice = (block.data as { readonly viperRunNotice?: unknown } | null)?.viperRunNotice;
    if (notice === "step_limit") return { answerId, budgetClosing: "step_limit" };
    if (notice === "token_budget_closing") return { answerId, budgetClosing: true };
  }
  return isLimitNotice(text) ? { answerId, limitMessageId: message.id } : { answerId };
}

const TOOL_STATUS: Readonly<Record<"success" | "error" | "unknown", ToolStatus>> = { success: "succeeded", error: "failed", unknown: "unknown" };

export function toolActivity(id: string, name: string, status: ToolStatus = "running"): ToolActivity {
  return { id, name: remoteToolName(name), title: toolTitle(name), status,
    ...(name === "os__os_project_check" ? { projectCheck: true as const } : {}),
    ...(name === "viper_memory_suggest" ? { memoryProposal: true as const } : {}) };
}

/**
 * Conversation history → chat messages: a tool-calling assistant turn and the answer that follows
 * it become ONE assistant message (tools + text), matching how the live stream is shown.
 */
export function messagesFromHistory(history: readonly PublicMessage[], createdAt = Date.now()): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const message of history) {
    const last = out.at(-1);
    if (message.role === "user") {
      out.push({ id: message.id, role: "user", text: textOf(message.content), streaming: false, tools: [], createdAt });
    } else if (message.role === "tool") {
      if (last?.role === "assistant") out[out.length - 1] = withToolResult(last, message);
    } else {
      mergeAssistant(out, message, createdAt);
    }
  }
  return out.filter((message) => message.text !== "" || message.tools.length > 0 || (message.timeline?.length ?? 0) > 0);
}

/**
 * Every assistant step until the next user message is one answer (as it was shown live): text written next to
 * tool calls is narration on the timeline, text without tool calls is the answer; tools accumulate in order.
 */
function mergeAssistant(out: ChatMessage[], message: Extract<PublicMessage, { role: "assistant" }>, createdAt: number): void {
  const last = out.at(-1);
  const tools = (message.toolCalls ?? []).map((call) => ({ ...toolActivity(call.id, call.name, "unknown"), arguments: maskSecrets(call.arguments) }));
  const text = textOf(message.content);
  const askRequest = askRequestIn(message.content);
  if (askRequest) { out.push({ id: message.id, role: "assistant", text, askRequest, streaming: false, tools: [], createdAt }); return; }
  const merge = last?.role === "assistant" && !last.askRequest;
  const base: ChatMessage = merge ? last
    : { id: message.id, role: "assistant", text: "", streaming: false, tools: [], timeline: [], createdAt };
  const next = tools.length > 0 ? withTools(withNote(base, message.id, text), tools)
    : { ...base, text: joinText(base.text, text), ...assistantReplyFlags(message, text) };
  if (merge) out[out.length - 1] = next;
  else out.push(next);
}

const joinText = (base: string, text: string) => (base === "" ? text : text === "" ? base : `${base}\n\n${text}`);

export function withToolStatus(message: ChatMessage, toolCallId: string, status: ToolStatus): ChatMessage {
  return { ...message, tools: message.tools.map((tool) => (tool.id === toolCallId ? { ...tool, status } : tool)) };
}
export function withToolResult(message: ChatMessage, result: Extract<PublicMessage, { role: "tool" }>) {
  const settled = patchTool(withToolStatus(message, result.toolCallId, TOOL_STATUS[result.outcome]), result.toolCallId,
    { result: toolResultText(result.content), resultData: toolResultData(result.content) });
  return withChartResults(withMemorySuggestion(settled, result), result);
}

function argumentSummary(args: Readonly<Record<string, unknown>>): string {
  return Object.entries(args)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${key.replace(/_/g, " ")}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`)
    .join(", ");
}

export function approvalFrom(view: ApprovalView): PendingApproval {
  const title = toolTitle(view.proposal.tool.name);
  const shown = maskSecrets(view.arguments);
  const args = argumentSummary(shown);
  return {
    approvalId: view.approvalId, toolName: remoteToolName(view.proposal.tool.name), toolTitle: title,
    summary: args ? `${title}: ${args}` : title, arguments: shown, expiresAt: view.expiresAt,
  };
}

const FAILURE_MESSAGES: Readonly<Record<string, string>> = {
  INVALID_MODEL_RESPONSE: "Viper menerima respons model yang tidak bisa diproses. Coba lagi atau pilih model lain jika masalah berulang.",
  MODEL_KEY_NOT_CONFIGURED: "Model AI yang dipilih belum punya API key. Tambahkan di Pengaturan → Model AI (atau isi di .env lalu jalankan ulang launcher), lalu kirim pesan lagi.",
  MODEL_FAILURE: "Model AI gagal merespons (kemungkinan kuota/token habis, API key bermasalah, atau koneksi terputus). Pilih model/provider lain atau periksa Pengaturan → Model AI, lalu coba lagi.",
  AUTHENTICATION_REQUIRED: "Sesi atau kredensial penyedia model tidak berlaku. Hubungkan kembali akun atau perbarui API key di Pengaturan → Model AI, lalu coba lagi.",
  PERMISSION: "Penyedia model menolak akses. Periksa izin akun, workspace, dan model yang dipilih, lalu coba lagi.",
  TIMEOUT: "Penyedia model terlalu lama merespons. Coba lagi atau pilih model lain.",
  TRANSPORT: "Penyedia model tidak dapat dihubungi. Periksa koneksi dan coba lagi.",
  INVALID_RESPONSE: "Respons penyedia model tidak dapat diproses. Coba lagi atau pilih model lain.",
  UNSUPPORTED: "Model atau fitur yang dipilih tidak didukung oleh penyedia. Pilih model lain.",
  BUDGET_EXCEEDED: "Pekerjaan mencapai batas waktu atau anggaran mode yang dipilih. Periksa hasil sementara, lalu lanjutkan dengan cakupan lebih kecil atau mode yang lebih mendalam.",
  CONNECTION_UNAVAILABLE: "Aplikasi yang dibutuhkan sedang tidak dapat dihubungi. Coba lagi sebentar.",
  OUTCOME_UNKNOWN: "Hasil sebuah aksi tidak dapat dipastikan. Periksa datanya di aplikasi sebelum mencoba lagi.",
  RATE_LIMITED: "Kuota atau batas pemakaian token model AI sudah habis (HTTP 429). Tunggu hingga kuota reset atau pilih model/provider lain, lalu coba lagi.",
  APPROVAL_EXPIRED: "Waktu persetujuan sudah habis. Kirim ulang permintaannya bila masih diperlukan.",
};

/** A final answer: assistant text without tool calls (the model is done). */
export function finalAnswerId(message: unknown): string | null {
  const m = message as PublicMessage | undefined;
  if (m?.role !== "assistant" || (m.toolCalls?.length ?? 0) > 0) return null;
  return textOf(m.content).trim() !== "" ? m.id : null;
}

/**
 * Whether a partial/failed run still ended with an answer (e.g. a tool failed and the answer explains it): the
 * engine's `finalMessageId`, or for older engines the final answer that arrived right before the terminal event.
 */
export class TerminalAnswer {
  private lastAnswerId: string | null = null;

  reset(): void { this.lastAnswerId = null; }

  /** Call after every applied event. */
  observe(event: DurableEvent): void {
    this.lastAnswerId = event.type === "message.completed" ? finalAnswerId(event.payload.message) : null;
  }

  endedWith(event: DurableEvent): string | undefined {
    const named = event.payload.finalMessageId ?? event.payload.messageId;
    return typeof named === "string" && named !== "" ? named : this.lastAnswerId ?? undefined;
  }
}

const LIMIT_DETAIL_RE = /quota|kuota|rate.?limit|429|credit|balance|insufficient|exhausted|too many requests/i;

function isQuotaFailure(code: string, reason: Failure | undefined): boolean {
  if (code === "RATE_LIMITED") return true;
  const detail = (reason as { readonly message?: unknown } | undefined)?.message;
  return typeof detail === "string" && LIMIT_DETAIL_RE.test(detail);
}

/** Run-level failure (run.failed / run.partial reason) → user-facing error. */
export function runFailure(reason: Failure | undefined): ChatError {
  const code = typeof reason?.code === "string" ? reason.code.toUpperCase() : "";
  if (code === "BUDGET_EXCEEDED" && reason?.limit === "deadline_exceeded") return { kind: "provider",
    message: "Waktu eksekusi pekerjaan habis. Waktu menunggu persetujuan juga termasuk. Periksa hasil sementara sebelum melanjutkan." };
  if (isQuotaFailure(code, reason)) return { kind: "provider", message: FAILURE_MESSAGES.RATE_LIMITED! };
  const message = FAILURE_MESSAGES[code] ?? "Viper tidak dapat menyelesaikan permintaan ini. Coba lagi.";
  return { kind: code === "CONNECTION_UNAVAILABLE" ? "network" : "provider", message };
}

/**
 * Error banner for a failed/partial run, or none when the model still delivered a final answer
 * (e.g. reason `tool_failures`: a tool failed and the answer already explains it). The engine sends
 * the reason as a code string or a { code } object.
 */
export function endError(finalMessageId: unknown, reason: unknown): ChatError | null {
  if (typeof finalMessageId === "string" && finalMessageId !== "") return null;
  return runFailure(typeof reason === "string" ? { code: reason.toUpperCase() } as Failure : reason as Failure | undefined);
}

/** Any thrown error → user-facing error; never exposes technical details or tokens. */
export function chatError(error: unknown): ChatError {
  if (isViperApiError(error)) {
    if (error.status === 401) return { kind: "auth", message: "Sesi Anda sudah berakhir. Silakan masuk lagi." };
    if (error.status === 404) return { kind: "not_found", message: "Percakapan tidak ditemukan." };
    if (error.status === 0) return { kind: "network", message: "Tidak dapat terhubung ke Viper. Periksa koneksi Anda." };
    // A 5xx without the server's structured error comes from the proxy: the Viper backend is down or restarting.
    if (error.status >= 500 && error.code.startsWith("HTTP_")) return { kind: "network", retryable: true,
      message: "Server Viper sedang tidak aktif atau sedang dimulai ulang. Pesan Anda tetap tersimpan; klik Coba lagi sebentar lagi." };
    if (error.code === "INVALID_STATE") return { kind: "unknown", message: "Viper sedang memproses tugas sebelumnya pada percakapan ini. Tunggu hingga selesai atau klik Berhenti sebelum mengirim pesan baru.", retryable: true };
    if (FAILURE_MESSAGES[error.code]) return { kind: "provider", message: FAILURE_MESSAGES[error.code]! };
  }
  return { kind: "unknown", message: "Terjadi kesalahan. Coba lagi." };
}

export const TERMINAL_STATUSES: readonly string[] = ["completed", "partial", "failed", "cancelled"];
export const isTerminalStatus = (status: string) => TERMINAL_STATUSES.includes(status);

export function resolveStreamDelay(delayMs?: number): number {
  if (delayMs !== undefined) return Math.max(0, delayMs);
  return process.env.NEXT_PUBLIC_STREAM_RESPONSE === "false" ? 0 : 20;
}
