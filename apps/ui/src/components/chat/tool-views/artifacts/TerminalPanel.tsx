"use client";

import * as React from "react";
import {
  Trash2,
  Copy,
  Check,
  ChevronDown,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

export interface CommandEntry {
  readonly id: string;
  readonly command: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly durationMs: number;
}

export interface TerminalPanelProps {
  readonly onClose?: () => void;
  readonly onToggleMaximize?: () => void;
  readonly isMaximized?: boolean;
  readonly hideHeaderBar?: boolean;
  readonly clearTrigger?: number;
}

const PROMPT_PREFIX = "pranamahendra@MacBook-Air viper-pro % ";

export function TerminalPanel({
  onClose,
  onToggleMaximize,
  isMaximized = false,
  hideHeaderBar = false,
  clearTrigger = 0,
}: TerminalPanelProps = {}) {
  const [command, setCommand] = React.useState("");
  const [history, setHistory] = React.useState<CommandEntry[]>([
    {
      id: "init",
      command: "./viper start",
      stdout:
        '{"event":"viper_pro_migrated","database":"sqlite","applied":[],"current":6}\n2026-11-28T14:15:22.018Z started core (pid 93058), waiting for health\n2026-11-28T14:15:22.135Z core healthy on :4400\n2026-11-28T14:15:22.148Z ui healthy on :3100\n',
      stderr: "",
      exitCode: 0,
      durationMs: 4,
    },
  ]);
  const [commandHistory, setCommandHistory] = React.useState<string[]>(["./viper start"]);
  const [historyIndex, setHistoryIndex] = React.useState<number>(-1);
  const [running, setRunning] = React.useState(false);

  const bottomRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const { locale } = useI18n();
  const isEn = locale === "en";

  React.useEffect(() => {
    if (clearTrigger > 0) {
      setHistory([]);
    }
  }, [clearTrigger]);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [history, running]);

  const executeCommand = async (cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed || running) return;

    if (trimmed === "clear" || trimmed === "cls") {
      setHistory([]);
      setCommand("");
      return;
    }

    setRunning(true);
    setCommandHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)]);
    setHistoryIndex(-1);
    setCommand("");

    try {
      const res = await fetch("/api/workspace/terminal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: trimmed }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        durationMs?: number;
        error?: string;
      };

      const entry: CommandEntry = {
        id: `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        command: trimmed,
        stdout: data.stdout ?? "",
        stderr: data.stderr || (data.error ? `Error: ${data.error}` : ""),
        exitCode: data.exitCode ?? (data.ok ? 0 : 1),
        durationMs: data.durationMs ?? 0,
      };

      setHistory((prev) => [...prev, entry]);
    } catch (err: unknown) {
      setHistory((prev) => [
        ...prev,
        {
          id: `cmd-${Date.now()}`,
          command: trimmed,
          stdout: "",
          stderr: String(err),
          exitCode: 1,
          durationMs: 0,
        },
      ]);
    } finally {
      setRunning(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void executeCommand(command);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (commandHistory.length > 0) {
        const nextIdx = Math.min(historyIndex + 1, commandHistory.length - 1);
        setHistoryIndex(nextIdx);
        setCommand(commandHistory[nextIdx] ?? "");
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIndex > 0) {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setCommand(commandHistory[nextIdx] ?? "");
      } else if (historyIndex === 0) {
        setHistoryIndex(-1);
        setCommand("");
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === "c") {
      setCommand("");
    } else if (e.ctrlKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      setHistory([]);
    }
  };

  return (
    <div
      onClick={() => inputRef.current?.focus()}
      className="flex h-full flex-col bg-[#181818] text-[#cccccc] font-mono text-[12px] leading-5 select-text cursor-text"
    >
      {/* Optional Standalone Header Bar */}
      {!hideHeaderBar ? (
        <div className="flex items-center justify-between border-b border-[#2d2d2d] bg-[#1f1f1f] px-3 py-1.5 text-[11px] select-none">
          <div className="flex items-center gap-2 text-zinc-400">
            <span className="font-semibold text-zinc-200">{isEn ? "Interactive Terminal" : "Terminal Interaktif"}</span>
            <span className="text-zinc-600">·</span>
            <span className="text-zinc-500">zsh</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHistory([])}
              title={isEn ? "Clear terminal" : "Bersihkan terminal"}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-zinc-400 hover:bg-[#333333] hover:text-white transition"
            >
              <Trash2 className="size-3" />
              <span>{isEn ? "Clear" : "Bersihkan"}</span>
            </button>

            {onToggleMaximize ? (
              <button
                type="button"
                onClick={onToggleMaximize}
                title={isEn ? (isMaximized ? "Minimize terminal" : "Maximize terminal") : (isMaximized ? "Perkecil terminal" : "Perbesar terminal")}
                className="flex items-center gap-1 rounded px-2 py-0.5 text-zinc-400 hover:bg-[#333333] hover:text-white transition"
              >
                {isMaximized ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
                <span>{isEn ? (isMaximized ? "Minimize" : "Maximize") : (isMaximized ? "Perkecil" : "Perbesar")}</span>
              </button>
            ) : null}

            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                title="Sembunyikan panel terminal"
                className="flex items-center gap-1 rounded bg-zinc-800/80 px-2 py-0.5 text-zinc-300 hover:bg-zinc-800 hover:text-white transition font-medium"
              >
                <ChevronDown className="size-3.5" />
                <span>{isEn ? "Hide" : "Sembunyikan"}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Terminal Output Buffer (authentic VS Code stream) */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2 select-text font-mono text-[12px] leading-5">
        {history.map((entry) => (
          <div key={entry.id} className="space-y-0.5">
            <div className="flex items-center flex-wrap gap-x-1 text-[#cccccc]">
              <span className="text-[#e0e0e0] font-normal">{PROMPT_PREFIX}</span>
              <span className="text-[#ffffff] font-medium">{entry.command}</span>
            </div>
            {entry.stdout ? (
              <pre className="whitespace-pre-wrap font-mono text-[#d4d4d4] leading-5 select-text overflow-x-auto">{entry.stdout}</pre>
            ) : null}
            {entry.stderr ? (
              <pre className="whitespace-pre-wrap font-mono text-[#f87171] leading-5 select-text overflow-x-auto">{entry.stderr}</pre>
            ) : null}
          </div>
        ))}

        {running ? (
          <div className="flex items-center gap-2 text-zinc-400 py-1">
            <span className="size-1.5 rounded-full bg-[var(--brand-viper)] animate-ping" />
            <span>{isEn ? "Running..." : "Menjalankan..."}</span>
          </div>
        ) : null}

        {/* Active Prompt Line with Inline Cursor */}
        <div className="flex items-center flex-wrap gap-x-1 text-[#cccccc] pt-0.5">
          <span className="text-[#e0e0e0] font-normal shrink-0 select-none">{PROMPT_PREFIX}</span>
          <div className="relative flex-1 flex items-center min-w-[200px]">
            <input
              ref={inputRef}
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={running}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              aria-label="Terminal command input"
              className="w-full bg-transparent font-mono text-[12px] text-white outline-none border-none p-0 focus:ring-0 leading-5"
            />
          </div>
        </div>

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
