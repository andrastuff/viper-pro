import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import * as React from "react";
import { FileDiff } from "./FileDiff";
import { FileChangesSummary } from "./FileChangesSummary";
import { I18nProvider } from "@/lib/i18n";
import type { FileDiffData } from "@/lib/chat/line-diff";
import type { ChatMessage, ToolActivity } from "@/lib/chat/types";

afterEach(() => {
  cleanup();
});

function renderWithI18n(ui: React.ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

describe("FileDiff component", () => {
  const sampleDiff: FileDiffData = {
    path: "src/utils.ts",
    mode: "edit",
    label: "edit baris",
    totalAdditions: 2,
    totalDeletions: 1,
    hunks: [
      {
        header: "baris 10-12",
        additions: 2,
        deletions: 1,
        lines: [
          { type: "context", content: "export function helper() {", oldLineNumber: 10, newLineNumber: 10 },
          { type: "delete", content: "  const v = 1;", oldLineNumber: 11 },
          { type: "add", content: "  const v = 2;", newLineNumber: 11 },
          { type: "add", content: "  console.log(v);", newLineNumber: 12 },
        ],
      },
    ],
  };

  it("renders path, label, additions, and deletions", () => {
    renderWithI18n(<FileDiff diff={sampleDiff} />);
    expect(screen.getByText("src/utils.ts")).toBeDefined();
    expect(screen.getByText("edit baris")).toBeDefined();
    expect(screen.getByText("+2")).toBeDefined();
    expect(screen.getByText("−1")).toBeDefined();
    expect(screen.getByText("export function helper() {")).toBeDefined();
    expect(screen.getByText("const v = 1;")).toBeDefined();
    expect(screen.getByText("const v = 2;")).toBeDefined();
  });

  it("toggles raw arguments panel", () => {
    const rawJson = '{\n  "path": "src/utils.ts"\n}';
    renderWithI18n(<FileDiff diff={sampleDiff} rawArguments={rawJson} />);
    const rawBtn = screen.getByRole("button", { name: "Lihat input mentah" });
    fireEvent.click(rawBtn);
    expect(screen.getByText(/"path": "src\/utils\.ts"/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Lihat diff" }));
  });

  it("handles too large diffs cleanly", () => {
    const largeDiff: FileDiffData = {
      path: "huge.log",
      mode: "create",
      label: "file baru",
      totalAdditions: 500,
      totalDeletions: 0,
      isTooLarge: true,
      hunks: [],
    };
    renderWithI18n(<FileDiff diff={largeDiff} />);
    expect(screen.getByText(/Diff terlalu besar untuk ditampilkan langsung/)).toBeDefined();
  });

  it("copies unified diff to clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderWithI18n(<FileDiff diff={sampleDiff} />);
    const copyBtn = screen.getByRole("button", { name: "Salin diff" });
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("--- a/src/utils.ts"));
  });
});

describe("FileChangesSummary component", () => {
  it("renders nothing when message has no file tools", () => {
    const message: ChatMessage = {
      id: "m1",
      role: "assistant",
      text: "Hello",
      createdAt: 1000,
      streaming: false,
      tools: [
        { id: "t1", title: "Shell", name: "os_shell", status: "succeeded", arguments: { command: "ls" } },
      ],
    };
    const { container } = renderWithI18n(<FileChangesSummary message={message} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders file chips with + / - counts and dispatches navigation events", () => {
    const tools: ToolActivity[] = [
      {
        id: "t1",
        title: "Tulis File",
        name: "os_file_write",
        status: "succeeded",
        arguments: { path: "src/new.ts", content: "export const x = 1;\nexport const y = 2;" },
      },
    ];
    const message: ChatMessage = {
      id: "m2",
      role: "assistant",
      text: "File created",
      createdAt: 1000,
      streaming: false,
      tools,
    };
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");
    renderWithI18n(<FileChangesSummary message={message} />);
    expect(screen.getByText("File diubah (1):")).toBeDefined();
    const chip = screen.getByText("src/new.ts");
    expect(chip).toBeDefined();
    expect(screen.getByText("+2")).toBeDefined();

    fireEvent.click(chip);
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "viper:open-timeline", detail: { messageId: "m2", toolId: "t1" } }),
    );
  });
});
