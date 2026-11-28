"use client";

import * as React from "react";
import {
  Terminal as TerminalIcon,
  Play,
  Trash2,
  Copy,
  Check,
  Clock,
  CornerDownLeft,
  ChevronRight,
  ChevronDown,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface CommandEntry {
  readonly id: string;
  readonly command: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly time: string;
}

const QUICK_COMMANDS = [
  "git status -s",
  "git diff --stat",
  "pnpm -r exec tsc --noEmit",
  "pnpm test",
  "ls -la",
];

export interface TerminalPanelProps {
  readonly onClose?: () => void;
  readonly onToggleMaximize?: () => void;
  readonly isMaximized?: boolean;
}

export function TerminalPanel({ onClose, onToggleMaximize, isMaximized = false }: TerminalPanelProps = {}) {
  const [command, setCommand] = React.useState("");
  const [history, setHistory] = React.useState<CommandEntry[]>([
    {
      id: "init",
      command: "echo 'Viper IDE Terminal siap. Masukkan perintah shell atau gunakan tombol cepat di bawah.'",
      stdout: "Viper IDE Terminal siap. Masukkan perintah shell atau gunakan tombol cepat di bawah.\n",
      stderr: "",
      exitCode: 0,
      durationMs: 4,
      time: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    },
  ]);
  const [commandHistory, setCommandHistory] = React.useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = React.useState<number>(-1);
  const [running, setRunning] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const bottomRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [history, running]);

  const executeCommand = async (cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed || running) return;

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
        time: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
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
          time: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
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
    }
  };

  const copyOutput = (entry: CommandEntry) => {
    const text = `$ ${entry.command}\n${entry.stdout}${entry.stderr}`;
    void navigator.clipboard.writeText(text);
    setCopiedId(entry.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="flex h-full flex-col bg-zinc-950 text-zinc-200 font-mono text-xs">
      {/* Terminal Toolbar */}
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-3 py-2 text-[11px]">
        <div className="flex items-center gap-2 text-zinc-400">
          <TerminalIcon className="size-3.5 text-[var(--brand-viper)]" />
          <span className="font-semibold text-zinc-300">Terminal Interaktif</span>
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-500 truncate max-w-[200px]">workspace root</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHistory([])}
            title="Bersihkan riwayat terminal"
            className="flex items-center gap-1 rounded px-2 py-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition"
          >
            <Trash2 className="size-3" />
            <span>Bersihkan</span>
          </button>

          {onToggleMaximize ? (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? "Perkecil terminal" : "Perbesar terminal"}
              className="flex items-center gap-1 rounded px-2 py-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition"
            >
              {isMaximized ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
              <span>{isMaximized ? "Perkecil" : "Perbesar"}</span>
            </button>
          ) : null}

          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              title="Sembunyikan panel terminal"
              className="flex items-center gap-1 rounded bg-zinc-800/80 px-2 py-1 text-zinc-300 hover:bg-zinc-800 hover:text-white transition font-medium"
            >
              <ChevronDown className="size-3.5" />
              <span>Sembunyikan</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Quick Commands Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-zinc-900 bg-zinc-950/60 px-3 py-1.5 text-[10.5px]">
        <span className="text-zinc-600 font-sans text-[10px] shrink-0">Cepat:</span>
        {QUICK_COMMANDS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            onClick={() => void executeCommand(cmd)}
            disabled={running}
            className="shrink-0 rounded-md bg-zinc-900 border border-zinc-800 px-2 py-0.5 text-zinc-300 hover:border-zinc-700 hover:text-white transition disabled:opacity-50"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Terminal Output Log */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 font-mono leading-relaxed select-text">
        {history.map((entry) => (
          <div key={entry.id} className="group rounded-md bg-zinc-900/30 p-2 hover:bg-zinc-900/50 transition">
            <div className="flex items-center justify-between text-[11px] text-zinc-500 mb-1 border-b border-zinc-800/40 pb-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[var(--brand-viper)] font-bold">$</span>
                <span className="font-semibold text-zinc-200">{entry.command}</span>
              </div>
              <div className="flex items-center gap-2 text-[10px]">
                <span
                  className={cn(
                    "rounded px-1 py-0.2 font-semibold",
                    entry.exitCode === 0 ? "bg-emerald-500/10 text-emerald-400" : "bg-rose-500/15 text-rose-400",
                  )}
                >
                  exit {entry.exitCode}
                </span>
                <span>{entry.durationMs}ms</span>
                <span>{entry.time}</span>
                <button
                  type="button"
                  onClick={() => copyOutput(entry)}
                  title="Salin hasil perintah"
                  className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition"
                >
                  {copiedId === entry.id ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                </button>
              </div>
            </div>

            {entry.stdout ? (
              <pre className="whitespace-pre-wrap text-[11px] text-zinc-300 overflow-x-auto">{entry.stdout}</pre>
            ) : null}

            {entry.stderr ? (
              <pre className="whitespace-pre-wrap text-[11px] text-rose-400 overflow-x-auto mt-1">{entry.stderr}</pre>
            ) : null}
          </div>
        ))}

        {running ? (
          <div className="flex items-center gap-2 text-zinc-500 text-xs py-2">
            <span className="size-2 rounded-full bg-[var(--brand-viper)] animate-ping" />
            <span>Menjalankan perintah...</span>
          </div>
        ) : null}

        <div ref={bottomRef} />
      </div>

      {/* Terminal Input Bar */}
      <div className="flex items-center gap-2 border-t border-zinc-800 bg-zinc-900/90 px-3 py-2">
        <ChevronRight className="size-4 shrink-0 text-[var(--brand-viper)]" />
        <input
          ref={inputRef}
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={running}
          placeholder="Ketik perintah shell (misal: pnpm test atau git status)..."
          className="flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-600 outline-none"
        />
        <button
          type="button"
          onClick={() => void executeCommand(command)}
          disabled={!command.trim() || running}
          className="flex items-center gap-1 rounded bg-[var(--brand-viper)] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40 transition"
        >
          <CornerDownLeft className="size-3.5" />
          <span>Jalankan</span>
        </button>
      </div>
    </div>
  );
}
