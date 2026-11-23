import { describe, expect, it } from "vitest";
import { extractTerminalData, parseProgress } from "./terminal";
import type { ToolActivity } from "./types";

describe("parseProgress", () => {
  it("parses percentage strings", () => {
    expect(parseProgress("40%")).toEqual({ percentage: 40, label: "40%" });
    expect(parseProgress("Downloaded 75.4% of file")).toEqual({ percentage: 75, label: "75%" });
    expect(parseProgress("100%")).toEqual({ percentage: 100, label: "100%" });
  });

  it("parses fraction / ratio strings", () => {
    expect(parseProgress("120/600")).toEqual({ percentage: 20, current: 120, total: 600, label: "120/600" });
    expect(parseProgress("PROGRESS 3/10")).toEqual({ percentage: 30, current: 3, total: 10, label: "3/10" });
    expect(parseProgress("[5/20] building assets")).toEqual({ percentage: 25, current: 5, total: 20, label: "5/20" });
  });

  it("returns null for non-progress strings", () => {
    expect(parseProgress("")).toBeNull();
    expect(parseProgress("building package")).toBeNull();
    expect(parseProgress("0/0")).toBeNull();
  });
});

describe("extractTerminalData", () => {
  it("returns null for non-shell/job tools", () => {
    const tool: ToolActivity = {
      id: "t1",
      name: "os_file_read",
      title: "Read File",
      status: "succeeded",
    };
    expect(extractTerminalData(tool)).toBeNull();
  });

  it("extracts shell command and structured resultData", () => {
    const tool: ToolActivity = {
      id: "t2",
      name: "os_shell_exec",
      title: "Run command",
      status: "succeeded",
      arguments: { command: "git status", cwd: "/app" },
      resultData: {
        command: "git status",
        stdout: "On branch main\nnothing to commit",
        stderr: "",
        exitCode: 0,
        durationMs: 1200,
        truncated: false,
        cancelled: false,
      },
    };

    const data = extractTerminalData(tool);
    expect(data).not.toBeNull();
    expect(data?.command).toBe("git status");
    expect(data?.cwd).toBe("/app");
    expect(data?.stdout).toBe("On branch main\nnothing to commit");
    expect(data?.exitCode).toBe(0);
    expect(data?.durationText).toBe("1 s");
    expect(data?.truncated).toBe(false);
    expect(data?.cancelled).toBe(false);
  });

  it("handles cancelled and truncated states", () => {
    const tool: ToolActivity = {
      id: "t3",
      name: "os_shell_exec",
      title: "Run long process",
      status: "failed",
      arguments: { command: "sleep 100" },
      resultData: {
        command: "sleep 100",
        exitCode: 130,
        cancelled: true,
        truncated: true,
      },
    };

    const data = extractTerminalData(tool);
    expect(data?.cancelled).toBe(true);
    expect(data?.truncated).toBe(true);
    expect(data?.exitCode).toBe(130);
  });

  it("extracts progress from output in job tools", () => {
    const tool: ToolActivity = {
      id: "t4",
      name: "job_migrate_db",
      title: "Database Migration",
      status: "running",
      arguments: { script: "migrate.ts" },
      result: "Starting migration...\nStep 1 complete\nPROGRESS 3/10\nRunning step 4...",
    };

    const data = extractTerminalData(tool);
    expect(data).not.toBeNull();
    expect(data?.progress).toEqual({ percentage: 30, current: 3, total: 10, label: "3/10" });
  });
});
