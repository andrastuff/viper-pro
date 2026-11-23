import { describe, expect, it } from "vitest";
import { toolKind } from "./tool-views";
import { argumentHint, toolResultData } from "./timeline";
import { toolTitle, withToolResult } from "./http-mapping";
import type { ChatMessage } from "./types";
import type { ContentBlock, PublicMessage } from "@/lib/viper/types";

describe("toolKind classification", () => {
  it("classifies file-write tools correctly", () => {
    expect(toolKind("os_file_write")).toBe("file-write");
    expect(toolKind("file_write")).toBe("file-write");
    expect(toolKind("remote__os_file_write")).toBe("file-write");
    expect(toolKind("env:write_config_write")).toBe("file-write");
  });

  it("classifies file-edit tools correctly", () => {
    expect(toolKind("os_file_edit")).toBe("file-edit");
    expect(toolKind("file_edit")).toBe("file-edit");
    expect(toolKind("code_patch")).toBe("file-edit");
    expect(toolKind("prefix__os_file_edit")).toBe("file-edit");
  });

  it("classifies shell and command tools correctly", () => {
    expect(toolKind("os_shell_exec")).toBe("shell");
    expect(toolKind("sandbox_exec")).toBe("shell");
    expect(toolKind("terminal_exec")).toBe("shell");
  });

  it("classifies python tools correctly", () => {
    expect(toolKind("python_execute")).toBe("python");
    expect(toolKind("kernel_restart")).toBe("python");
    expect(toolKind("notebook_run")).toBe("python");
  });

  it("classifies background job tools correctly", () => {
    expect(toolKind("job_start")).toBe("job");
    expect(toolKind("job_status")).toBe("job");
    expect(toolKind("job_kill")).toBe("job");
  });

  it("classifies progress update tools correctly", () => {
    expect(toolKind("progress_update")).toBe("progress");
    expect(toolKind("task_progress")).toBe("progress");
  });

  it("classifies file-read tools correctly", () => {
    expect(toolKind("os_file_read")).toBe("file-read");
    expect(toolKind("read_page")).toBe("file-read");
    expect(toolKind("web_read_document")).toBe("file-read");
  });

  it("classifies search and grep tools correctly", () => {
    expect(toolKind("os_grep")).toBe("search");
    expect(toolKind("web_search")).toBe("search");
    expect(toolKind("find_symbols")).toBe("search");
  });

  it("classifies system and diagnostic tools correctly", () => {
    expect(toolKind("os_system_stats")).toBe("system");
    expect(toolKind("os_info")).toBe("system");
    expect(toolKind("hardware_diagnostic")).toBe("system");
  });

  it("classifies browser screenshot tools correctly", () => {
    expect(toolKind("browser_screenshot")).toBe("browser-screenshot");
    expect(toolKind("browser_session_screenshot")).toBe("browser-screenshot");
    expect(toolKind("page_screenshot")).toBe("browser-screenshot");
  });

  it("classifies browser handover tools correctly", () => {
    expect(toolKind("browser_login_handover")).toBe("browser-handover");
    expect(toolKind("user_handover")).toBe("browser-handover");
  });

  it("falls back to other for unclassified or empty tool names", () => {
    expect(toolKind("hris_employees_get_profile")).toBe("other");
    expect(toolKind("docker_container_list")).toBe("other");
    expect(toolKind("git_commit")).toBe("other");
    expect(toolKind("")).toBe("other");
  });
});

describe("toolResultData extraction & boundary", () => {
  it("extracts valid JSON object from first json ContentBlock", () => {
    const content: ContentBlock[] = [
      { type: "text", text: "Summary text" },
      { type: "json", data: { command: "npm test", exitCode: 0, stdout: "all passed" } },
    ];
    const data = toolResultData(content);
    expect(data).toEqual({ command: "npm test", exitCode: 0, stdout: "all passed" });
  });

  it("returns undefined when no json block is present", () => {
    const content: ContentBlock[] = [
      { type: "text", text: "Plain text only" },
    ];
    expect(toolResultData(content)).toBeUndefined();
    expect(toolResultData([])).toBeUndefined();
  });

  it("drops json block when serialized size exceeds 64 KB", () => {
    // 70 KB payload
    const largePayload = { large: "x".repeat(70_000) };
    const content: ContentBlock[] = [{ type: "json", data: largePayload }];
    expect(toolResultData(content)).toBeUndefined();
  });

  it("keeps json block when serialized size is within 64 KB", () => {
    // Exactly at threshold
    const smallPayload = { ok: true, items: Array.from({ length: 50 }, (_, i) => ({ id: i, label: `Item ${i}` })) };
    const content: ContentBlock[] = [{ type: "json", data: smallPayload }];
    const data = toolResultData(content);
    expect(data).toEqual(smallPayload);
  });
});

describe("withToolResult integration", () => {
  it("populates both result text and resultData in ToolActivity", () => {
    const initialMessage: ChatMessage = {
      id: "msg-assistant-1",
      role: "assistant",
      text: "",
      streaming: false,
      tools: [
        { id: "call-1", name: "os_shell_exec", title: "Terminal", status: "running" },
      ],
      createdAt: 1000,
    };

    const toolResult: Extract<PublicMessage, { role: "tool" }> = {
      id: "msg-tool-1",
      role: "tool",
      toolCallId: "call-1",
      outcome: "success",
      content: [
        { type: "text", text: "Command completed successfully" },
        { type: "json", data: { exitCode: 0, stdout: "build succeeded" } },
      ],
    };

    const updated = withToolResult(initialMessage, toolResult);
    const tool = updated.tools.find((t) => t.id === "call-1");

    expect(tool?.status).toBe("succeeded");
    expect(tool?.result).toContain("Command completed successfully");
    expect(tool?.resultData).toEqual({ exitCode: 0, stdout: "build succeeded" });
  });
});

describe("toolTitle humanization and mapping", () => {
  it("maps core agentic tools to clean concise titles without Os prefix", () => {
    expect(toolTitle("os_file_read")).toBe("Read");
    expect(toolTitle("os_file_write")).toBe("Write");
    expect(toolTitle("os_file_edit")).toBe("Edit");
    expect(toolTitle("os_grep")).toBe("Grep");
    expect(toolTitle("os_directory_list")).toBe("List dir");
    expect(toolTitle("os_shell_exec")).toBe("Shell");
    expect(toolTitle("os_git_status")).toBe("Git status");
    expect(toolTitle("os_git_checkpoint")).toBe("Git checkpoint");
    expect(toolTitle("progress_read")).toBe("Progress");
    expect(toolTitle("progress_update")).toBe("Plan update");
    expect(toolTitle("python_execute")).toBe("Python");
    expect(toolTitle("browser_screenshot")).toBe("Screenshot");
  });

  it("handles remote engine prefixes and strips os_ in fallback", () => {
    expect(toolTitle("workin__os_file_read")).toBe("Read");
    expect(toolTitle("custom__os_backup_data")).toBe("Backup data");
    expect(toolTitle("os_something_new")).toBe("Something new");
  });
});

describe("argumentHint enhancements", () => {
  it("formats grep pattern and path clearly", () => {
    expect(argumentHint({ path: "src", pattern: "unknown" })).toBe('"unknown" in src');
    expect(argumentHint({ pattern: "todo" })).toBe('"todo"');
    expect(argumentHint({ path: ".", pattern: "fix" })).toBe('"fix"');
  });

  it("prefers meaningful fields like label, checkpoint, and command", () => {
    expect(argumentHint({ cwd: ".", label: "before-phase12-ergonomics" })).toBe("before-phase12-ergonomics");
    expect(argumentHint({ command: "npm test" })).toBe("npm test");
    expect(argumentHint({ path: "src/main.ts" })).toBe("src/main.ts");
  });
});
