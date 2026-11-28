import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import * as React from "react";
import { CodeEditorPanel } from "./CodeEditorPanel";
import { TerminalPanel } from "./TerminalPanel";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { BottomTerminal } from "@/components/chat/BottomTerminal";
import { matchExactCommand, findMatchingCommands } from "@/components/chat/slash-commands";

describe("IDE Mode Panels & Commands", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("Slash commands matching", () => {
    it("matches /editor, /terminal, and /diagnostics correctly", () => {
      expect(matchExactCommand("/editor")?.id).toBe("editor");
      expect(matchExactCommand("/code")?.id).toBe("editor");
      expect(matchExactCommand("/terminal")?.id).toBe("terminal");
      expect(matchExactCommand("/sh")?.id).toBe("terminal");
      expect(matchExactCommand("/diagnostics")?.id).toBe("diagnostics");
      expect(matchExactCommand("/check")?.id).toBe("diagnostics");
    });

    it("includes IDE commands in findMatchingCommands", () => {
      const results = findMatchingCommands("/ed");
      expect(results.some((c) => c.id === "editor")).toBe(true);
    });
  });

  describe("CodeEditorPanel", () => {
    it("loads file content and tracks dirty state", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          isDirectory: false,
          path: "apps/core/src/main.ts",
          content: "console.log('hello');",
        }),
      } as Response);

      render(<CodeEditorPanel initialPath="apps/core/src/main.ts" />);

      await waitFor(() => {
        expect(screen.getByDisplayValue("console.log('hello');")).toBeDefined();
      });

      const textarea = screen.getByDisplayValue("console.log('hello');");
      fireEvent.change(textarea, { target: { value: "console.log('changed');" } });

      expect(screen.getByText(/Belum disimpan/i)).toBeDefined();
    });
  });

  describe("TerminalPanel", () => {
    it("renders terminal interface and handles command execution", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          stdout: "total 4\n-rw-r--r-- file.txt",
          exitCode: 0,
          durationMs: 12,
        }),
      } as Response);

      render(<TerminalPanel />);

      expect(screen.getByText(/Terminal Interaktif/i)).toBeDefined();
      const input = screen.getByPlaceholderText(/Ketik perintah shell/i);
      fireEvent.change(input, { target: { value: "ls -la" } });
      fireEvent.click(screen.getByRole("button", { name: /Jalankan/i }));

      await waitFor(() => {
        expect(screen.getByText(/total 4/i)).toBeDefined();
      });
    });

    it("triggers onClose and onToggleMaximize", () => {
      const onClose = vi.fn();
      const onToggleMaximize = vi.fn();
      render(<TerminalPanel onClose={onClose} onToggleMaximize={onToggleMaximize} isMaximized={false} />);

      const hideBtn = screen.getByTitle("Sembunyikan panel terminal");
      fireEvent.click(hideBtn);
      expect(onClose).toHaveBeenCalled();

      const maxBtn = screen.getByTitle("Perbesar terminal");
      fireEvent.click(maxBtn);
      expect(onToggleMaximize).toHaveBeenCalled();
    });
  });

  describe("BottomTerminal", () => {
    it("renders when open is true and does not render when open is false", () => {
      const { rerender } = render(
        <BottomTerminal open={true} onClose={vi.fn()} maximized={false} onToggleMaximize={vi.fn()} />
      );
      expect(screen.getByRole("region", { name: /Panel Terminal Bawah/i })).toBeDefined();

      rerender(<BottomTerminal open={false} onClose={vi.fn()} maximized={false} onToggleMaximize={vi.fn()} />);
      expect(screen.queryByRole("region", { name: /Panel Terminal Bawah/i })).toBeNull();
    });
  });

  describe("DiagnosticsPanel", () => {
    it("renders diagnostics issues and handles jump-to-editor", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: false,
          issues: [
            {
              file: "apps/core/src/main.ts",
              line: 42,
              col: 5,
              severity: "error",
              code: "TS2322",
              message: "Type 'string' is not assignable to type 'number'.",
              source: "typecheck",
            },
          ],
          summary: { errors: 1, warnings: 0 },
          durationMs: 450,
        }),
      } as Response);

      const onOpenInEditor = vi.fn();
      render(<DiagnosticsPanel onOpenInEditor={onOpenInEditor} />);

      await waitFor(() => {
        expect(screen.getByText("1 Error")).toBeDefined();
        expect(screen.getByText("TS2322")).toBeDefined();
      });

      const openButton = screen.getByTitle("Buka file ini di Editor");
      fireEvent.click(openButton);

      expect(onOpenInEditor).toHaveBeenCalledWith("apps/core/src/main.ts", 42);
    });
  });
});
