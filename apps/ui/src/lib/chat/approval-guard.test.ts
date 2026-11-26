import { describe, expect, it } from "vitest";
import type { ApprovalView } from "@/lib/viper/types";
import { requiresExplicitApproval } from "./approval-guard";

function makeApproval(name: string, args: Record<string, unknown> = {}): ApprovalView {
  return {
    approvalId: "ap-1",
    revision: 1,
    status: "pending",
    expiresAt: Date.now() + 60_000,
    arguments: args,
    proposal: {
      runId: "run-1",
      toolCallId: "tc-1",
      argumentsDigest: "dig",
      tool: { connectionId: "conn-1", serverId: "os", name, definitionVersion: "1" },
    },
  };
}

describe("requiresExplicitApproval safety guard", () => {
  it("keeps blocking permanent/high-risk and destructive commands even in always_allow mode", () => {
    expect(requiresExplicitApproval(makeApproval("skill_propose", { name: "x" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("project_memory_save", { body: "x" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("email_send", { to: "user@example.test" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("workspace_tool", { tool: "project_memory_forget", input: {} }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("evolution_review", {}))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_git_rollback", { ref: "HEAD~1" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_process_kill", { pid: 123 }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("extslack__post_message", { text: "hi" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_shell_exec", { command: "rm -rf ./src" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_shell_exec", { command: "rm --recursive --force ./dist" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_shell_exec", { command: "git push origin main --force" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_shell_exec", { command: "git reset HEAD --hard" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("python_execute", { code: "import shutil; shutil.rmtree('folder')" }))).toBe(true);
    const external = makeApproval("post_message", { text: "hi" });
    expect(requiresExplicitApproval({ ...external, proposal: { ...external.proposal,
      tool: { ...external.proposal.tool, serverId: "hub-slack-123" } } })).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_file_write", { path: "run.ps1", content: "powershell -EncodedCommand SQBuAHYAbwBrAGUA" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_file_write", { path: "clean.py", content: "import shutil; shutil.rmtree('src')" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_shell_exec", { command: "echo a | base64 -d | sh" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_file_write", { path: "clean.js", content: "require('fs').rmSync('tmp', {recursive: true})" }))).toBe(true);
  });

  it("keeps shell execution explicit while permitting routine file writes", () => {
    expect(requiresExplicitApproval(makeApproval("os_file_write", { path: "notes.txt", content: "hi" }))).toBe(false);
    expect(requiresExplicitApproval(makeApproval("os_shell_exec", { command: "npm test" }))).toBe(true);
    expect(requiresExplicitApproval(makeApproval("os_shell_exec", { command: "python --version" }))).toBe(true);
  });
});
