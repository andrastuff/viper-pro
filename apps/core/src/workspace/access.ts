import type { TrustedScope } from "viper-engine";
/** Read-only diagnostics (Node/OS APIs, no arbitrary code) are safe for every role; host process/network views stay operator-only. */
export const DIAGNOSTIC_TOOLS = new Set(["os_info", "os_system_stats"]);
const USER_TOOLS = new Set([
  "os_file_read", "os_file_write", "os_file_edit", "os_code_outline", "os_directory_list", "os_grep", "sandbox_info", "sandbox_exec",
  "web_search", "browser_fetch", "browser_extract", "web_read_document", "browser_screenshot", "browser_record", "self_check_list", "self_check_resolve", "os_image_read",
  "browser_session_open", "browser_snapshot", "browser_action", "browser_session_screenshot", "browser_login", "browser_login_handover", "browser_session_close", "browser_session_list",
  "computer_use", ...DIAGNOSTIC_TOOLS,
]);
export function permittedOsTool(name: string, operator: boolean) { return operator || USER_TOOLS.has(name); }
export function scopeKey(scope: TrustedScope) { return JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? ""]); }
export function operatorFor(scope: TrustedScope, principals: readonly { actorId: string; tenantId?: string | undefined }[]) {
  return principals.some(p => p.actorId === scope.actorId && (p.tenantId ?? "") === (scope.tenantId ?? ""));
}
