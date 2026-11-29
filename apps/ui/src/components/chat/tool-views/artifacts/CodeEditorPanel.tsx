"use client";

import * as React from "react";
import {
  Save,
  RotateCcw,
  FileCode,
  Check,
  AlertCircle,
  ExternalLink,
  Search,
  FileText,
  GitCompare,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { tokenizeLine, TOKEN_CLASS } from "./code-highlight";
import { EditorDiffView } from "./EditorDiffView";

interface FileResponse {
  ok: boolean;
  isDirectory?: boolean;
  path?: string;
  content?: string;
  size?: number;
  sha256?: string;
  error?: string;
}

export function CodeEditorPanel({
  initialPath = "apps/core/src/main.ts",
  onOpenFile,
}: {
  readonly initialPath?: string;
  readonly onOpenFile?: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const [filePath, setFilePath] = React.useState(initialPath);
  const [loadedPath, setLoadedPath] = React.useState("");
  const [content, setContent] = React.useState("");
  const [originalContent, setOriginalContent] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [statusMessage, setStatusMessage] = React.useState<{ text: string; type: "ok" | "err" } | null>(null);
  const [cursorPos, setCursorPos] = React.useState({ line: 1, col: 1 });
  const [diffMode, setDiffMode] = React.useState<"off" | "saved" | "head">("off");
  const [headText, setHeadText] = React.useState<string | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const lineNumbersRef = React.useRef<HTMLDivElement>(null);
  const highlightRef = React.useRef<HTMLDivElement>(null);

  const isDirty = content !== originalContent;

  const loadFile = React.useCallback(async (target: string) => {
    if (!target.trim()) return;
    setLoading(true);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/workspace/files?path=${encodeURIComponent(target)}`);
      const data = (await res.json()) as FileResponse;
      if (!res.ok || !data.ok) {
        setStatusMessage({ text: data.error ?? "Gagal memuat file", type: "err" });
        return;
      }
      if (data.isDirectory) {
        setStatusMessage({ text: "Jalur adalah direktori", type: "err" });
        return;
      }
      setContent(data.content ?? "");
      setOriginalContent(data.content ?? "");
      setLoadedPath(data.path ?? target);
      setFilePath(data.path ?? target);
    } catch (err: unknown) {
      setStatusMessage({ text: String(err), type: "err" });
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadFile(initialPath);
  }, [initialPath, loadFile]);

  // Listen to open-editor custom events (e.g. from diagnostics click)
  React.useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<{ path?: string; line?: number }>;
      if (custom.detail?.path) {
        setFilePath(custom.detail.path);
        void loadFile(custom.detail.path).then(() => {
          if (custom.detail?.line && textareaRef.current) {
            const targetLine = custom.detail.line;
            const lines = (textareaRef.current.value || "").split("\n");
            let pos = 0;
            for (let i = 0; i < Math.min(targetLine - 1, lines.length); i++) {
              pos += lines[i].length + 1;
            }
            textareaRef.current.focus();
            textareaRef.current.setSelectionRange(pos, pos);
          }
        });
      }
    };
    window.addEventListener("viper:open-editor", handler);
    return () => window.removeEventListener("viper:open-editor", handler);
  }, [loadFile]);

  // Git HEAD baseline for the diff view; refetched when the file changes or the user switches to it.
  React.useEffect(() => {
    if (diffMode !== "head" || !loadedPath) return;
    let alive = true;
    setHeadText(null);
    fetch(`/api/workspace/files?base=head&path=${encodeURIComponent(loadedPath)}`)
      .then((r) => r.json() as Promise<{ ok: boolean; content?: string }>)
      .then((d) => { if (alive) setHeadText(d.ok ? (d.content ?? "") : ""); })
      .catch(() => { if (alive) setHeadText(""); });
    return () => { alive = false; };
  }, [diffMode, loadedPath]);

  const cycleDiff = () => setDiffMode((m) => (m === "off" ? "head" : m === "head" ? "saved" : "off"));
  const diffLabel = diffMode === "head" ? "Diff: git HEAD" : diffMode === "saved" ? (isEn ? "Diff: saved" : "Diff: tersimpan") : "Diff";

  const saveFile = async () => {
    if (!loadedPath) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/workspace/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: loadedPath, content }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setStatusMessage({ text: data.error ?? "Gagal menyimpan file", type: "err" });
        return;
      }
      setOriginalContent(content);
      setStatusMessage({ text: "Tersimpan", type: "ok" });
      setTimeout(() => setStatusMessage(null), 3000);
    } catch (err: unknown) {
      setStatusMessage({ text: String(err), type: "err" });
    } finally {
      setSaving(false);
    }
  };

  // Keyboard shortcut Ctrl+S / Cmd+S
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (isDirty && !saving) {
          void saveFile();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDirty, saving, content, loadedPath]);

  // Tab key indents with 2 spaces
  const handleKeyDownTextarea = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const val = target.value;
      const next = val.substring(0, start) + "  " + val.substring(end);
      setContent(next);
      setTimeout(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      }, 0);
    }
  };

  // Synchronize scrolling between line numbers and textarea
  const handleScroll = () => {
    if (textareaRef.current && lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = textareaRef.current.scrollTop;
    }
    if (textareaRef.current && highlightRef.current) {
      highlightRef.current.scrollTop = textareaRef.current.scrollTop;
      highlightRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  };

  // Track cursor position
  const handleSelect = () => {
    if (!textareaRef.current) return;
    const pos = textareaRef.current.selectionStart;
    const textBefore = textareaRef.current.value.slice(0, pos);
    const lines = textBefore.split("\n");
    setCursorPos({
      line: lines.length,
      col: (lines[lines.length - 1]?.length ?? 0) + 1,
    });
  };

  const linesCount = (content.match(/\n/g)?.length ?? 0) + 1;
  const ext = loadedPath.split(".").pop()?.toLowerCase() ?? "txt";

  return (
    <div className="flex h-full flex-col bg-[#0a0a0b] text-zinc-200">
      {/* Top path bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#111113] px-3 py-2 text-xs">
        <div className="flex flex-1 items-center gap-2 min-w-0">
          <FileCode className="size-4 shrink-0 text-[var(--brand-viper)]" />
          <input
            type="text"
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void loadFile(filePath);
            }}
            placeholder={isEn ? "File path (e.g. apps/core/src/main.ts)" : "Jalur file (misal: apps/core/src/main.ts)"}
            className="flex-1 min-w-0 bg-black/60 border border-white/10 rounded-md px-2 py-1 text-xs font-mono text-zinc-100 outline-none focus:border-[var(--brand-viper)]"
          />
          <button
            type="button"
            onClick={() => void loadFile(filePath)}
            disabled={loading}
            className="rounded-md bg-white/10 px-2 py-1 text-xs font-medium text-zinc-100 hover:bg-white/15 disabled:opacity-50"
          >
            {loading ? (isEn ? "Loading..." : "Memuat...") : (isEn ? "Open" : "Buka")}
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isDirty ? (
            <span className="flex items-center gap-1 text-[11px] font-medium text-amber-500">
              <span className="size-1.5 rounded-full bg-amber-500 animate-pulse" />
              {isEn ? "Unsaved" : "Belum disimpan"}
            </span>
          ) : null}

          {statusMessage ? (
            <span
              className={cn(
                "flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md",
                statusMessage.type === "ok" ? "bg-emerald-500/10 text-emerald-600" : "bg-rose-500/10 text-rose-600",
              )}
            >
              {statusMessage.type === "ok" ? <Check className="size-3" /> : <AlertCircle className="size-3" />}
              {statusMessage.text}
            </span>
          ) : null}

          <button
            type="button"
            onClick={cycleDiff}
            title={isEn ? "Toggle diff: git HEAD / saved / off" : "Ganti diff: git HEAD / tersimpan / mati"}
            className={cn("flex items-center gap-1 rounded-md border px-2 py-1 text-xs",
              diffMode === "off" ? "border-white/10 text-zinc-400 hover:bg-white/10" : "border-[var(--brand-viper)] text-zinc-100")}
          >
            <GitCompare className="size-3.5" />
            {diffLabel}
          </button>

          <button
            type="button"
            onClick={() => setContent(originalContent)}
            disabled={!isDirty || saving}
            title={isEn ? "Revert to original" : "Kembalikan isi asli"}
            className="rounded-md border border-white/10 p-1.5 text-zinc-400 hover:bg-white/10 disabled:opacity-30"
          >
            <RotateCcw className="size-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void saveFile()}
            disabled={!isDirty || saving}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-white transition",
              isDirty
                ? "bg-[var(--brand-viper)] hover:opacity-90 shadow-sm"
                : "bg-white/10 text-zinc-500 opacity-50 cursor-not-allowed",
            )}
          >
            <Save className="size-3.5" />
            {saving ? (isEn ? "Saving..." : "Menyimpan...") : (isEn ? "Save (⌘S)" : "Simpan (⌘S)")}
          </button>
        </div>
      </div>

      {diffMode !== "off" ? (
        diffMode === "head" && headText === null
          ? <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">{isEn ? "Loading git HEAD..." : "Memuat git HEAD..."}</div>
          : <EditorDiffView base={diffMode === "head" ? (headText ?? "") : originalContent} current={content} ext={ext} />
      ) : null}

      {/* Editor Body with Line Numbers (kept mounted so cursor and scroll survive the diff view) */}
      <div className={cn("relative flex flex-1 overflow-hidden font-mono text-xs", diffMode !== "off" && "hidden")}>
        {/* Line Numbers */}
        <div
          ref={lineNumbersRef}
          aria-hidden="true"
          className="select-none overflow-hidden bg-[#0d0d0f] border-r border-white/10 py-3 px-2 text-right text-[11px] text-zinc-600 font-mono w-12 shrink-0 leading-5"
        >
          {Array.from({ length: linesCount }, (_, i) => (
            <div key={i + 1}>{i + 1}</div>
          ))}
        </div>

        {/* Highlighted layer: sits behind the textarea and scrolls with it */}
        <div
          ref={highlightRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre p-3 font-mono text-[11.5px] leading-5"
          style={{ left: 48 }}
        >
          {content.split("\n").map((line, idx) => (
            <div key={idx}>
              {tokenizeLine(line, ext).map((tok, t) => (
                <span key={t} className={TOKEN_CLASS[tok.kind]}>{tok.text}</span>
              ))}
              {" "}
            </div>
          ))}
        </div>

        {/* Code Textarea (transparent text; the highlight layer shows the colors) */}
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={handleKeyDownTextarea}
          onScroll={handleScroll}
          onSelect={handleSelect}
          onClick={handleSelect}
          onKeyUp={handleSelect}
          spellCheck={false}
          className="relative z-10 flex-1 h-full w-full resize-none border-none bg-transparent p-3 font-mono text-[11.5px] leading-5 text-transparent caret-[var(--brand-viper)] outline-none selection:bg-[var(--brand-viper)]/30 whitespace-pre overflow-auto"
        />
      </div>

      {/* Footer bar */}
      <div className="flex items-center justify-between border-t border-white/10 bg-[#111113] px-3 py-1 text-[11px] text-zinc-500">
        <div className="flex items-center gap-3">
          <span className="font-medium text-zinc-300 uppercase">{ext}</span>
          <span>{linesCount} {isEn ? "lines" : "baris"}</span>
          <span>{content.length.toLocaleString()} {isEn ? "chars" : "karakter"}</span>
        </div>
        <div className="flex items-center gap-3 font-mono">
          <span>{isEn ? `Line ${cursorPos.line}, Col ${cursorPos.col}` : `Baris ${cursorPos.line}, Kolom ${cursorPos.col}`}</span>
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-400">UTF-8</span>
        </div>
      </div>
    </div>
  );
}
