const MUTATING_TOOLS = new Set([
  "os_file_write",
  "os_file_edit",
  "os_shell_exec",
  "sandbox_exec",
  "python_execute",
  "github_put_file",
  "github_delete_file",
  "github_create_branch",
  "github_create_pull",
]);

export interface PlanLockState {
  readonly locked: boolean;
  readonly approvedAt?: string;
}

/**
 * Hard-enforced Plan Mode Lock: blocks all mutating file/shell/GitHub tools during
 * exploration & planning until the user explicitly approves execution.
 */
export class PlanModeLock {
  private readonly sessions = new Map<string, PlanLockState>();

  lock(sessionId: string): void {
    this.sessions.set(sessionId, { locked: true });
  }

  approve(sessionId: string): void {
    this.sessions.set(sessionId, { locked: false, approvedAt: new Date().toISOString() });
  }

  isLocked(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.locked === true;
  }

  checkTool(sessionId: string, toolName: string): { readonly allowed: boolean; readonly code?: string; readonly message?: string } {
    if (!this.isLocked(sessionId) || !MUTATING_TOOLS.has(toolName)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      code: "PLAN_MODE_LOCKED",
      message: `Tool '${toolName}' is blocked while Plan Mode is locked. Finish exploration and obtain user plan approval first.`,
    };
  }
}

export const sharedPlanLock = new PlanModeLock();
