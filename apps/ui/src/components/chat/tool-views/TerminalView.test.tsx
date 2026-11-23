import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import * as React from "react";
import { TerminalView } from "./TerminalView";
import { I18nProvider } from "@/lib/i18n";
import type { TerminalData } from "@/lib/chat/terminal";

afterEach(() => {
  cleanup();
});

function renderWithI18n(ui: React.ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

describe("TerminalView component", () => {
  const successTerminal: TerminalData = {
    command: "npm test",
    cwd: "/workspace",
    stdout: "All 10 tests passed",
    stderr: "",
    exitCode: 0,
    durationText: "1.2 s",
    rawOutput: "All 10 tests passed",
    progress: { percentage: 100, label: "10/10" },
  };

  it("renders command, cwd, stdout, and exit code badge", () => {
    renderWithI18n(<TerminalView terminal={successTerminal} />);
    expect(screen.getByText("$ npm test")).toBeDefined();
    expect(screen.getByText("in /workspace")).toBeDefined();
    expect(screen.getByText("All 10 tests passed")).toBeDefined();
    expect(screen.getByText("exit 0 · 1.2 s")).toBeDefined();
    expect(screen.getByText("10/10")).toBeDefined();
  });

  it("renders failed exit code and stderr", () => {
    const failedTerminal: TerminalData = {
      command: "cargo check",
      stdout: "",
      stderr: "error[E0432]: unresolved import",
      exitCode: 1,
      rawOutput: "error[E0432]: unresolved import",
    };
    renderWithI18n(<TerminalView terminal={failedTerminal} />);
    expect(screen.getByText("exit 1")).toBeDefined();
    expect(screen.getByText("error[E0432]: unresolved import")).toBeDefined();
  });

  it("renders status badges for truncated, cancelled, and timedOut", () => {
    const specialTerminal: TerminalData = {
      command: "find /",
      rawOutput: "partial output",
      exitCode: 130,
      truncated: true,
      cancelled: true,
      timedOut: true,
    };
    renderWithI18n(<TerminalView terminal={specialTerminal} />);
    expect(screen.getByText("terpotong")).toBeDefined();
    expect(screen.getByText("dihentikan")).toBeDefined();
    expect(screen.getByText("waktu habis")).toBeDefined();
  });

  it("copies command to clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderWithI18n(<TerminalView terminal={successTerminal} />);
    const copyCmdBtn = screen.getByRole("button", { name: "Salin perintah" });
    fireEvent.click(copyCmdBtn);
    expect(writeText).toHaveBeenCalledWith("npm test");
  });

  it("copies output to clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderWithI18n(<TerminalView terminal={successTerminal} />);
    const copyOutBtn = screen.getByRole("button", { name: "Salin output" });
    fireEvent.click(copyOutBtn);
    expect(writeText).toHaveBeenCalledWith("All 10 tests passed");
  });
});
