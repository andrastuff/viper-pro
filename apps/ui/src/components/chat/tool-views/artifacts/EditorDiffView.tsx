"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { buildEditorDiff, changeMarkers, type ChangeMarker } from "@/lib/chat/editor-diff";
import { tokenizeLine, TOKEN_CLASS } from "./code-highlight";

const ROW_HEIGHT = 20;
const MARK_COLOR: Record<ChangeMarker["kind"], string> = { add: "bg-emerald-500", delete: "bg-rose-500", modify: "bg-sky-500" };

/**
 * Whole-file inline diff: old and new line-number gutters, +/- markers, tinted added/removed rows, syntax colors,
 * and an overview ruler on the right edge (click a mark to jump to that change).
 */
export function EditorDiffView({ base, current, ext }: { readonly base: string; readonly current: string; readonly ext: string }) {
  const diff = React.useMemo(() => buildEditorDiff(base, current), [base, current]);
  const markers = React.useMemo(() => changeMarkers(diff.rows), [diff.rows]);
  const scroller = React.useRef<HTMLDivElement>(null);
  const jump = (row: number) => scroller.current?.scrollTo({ top: Math.max(0, row * ROW_HEIGHT - 80), behavior: "smooth" });

  if (diff.additions === 0 && diff.deletions === 0) {
    return <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">Tidak ada perubahan.</div>;
  }
  return (
    <div className="relative flex flex-1 overflow-hidden font-mono text-[11.5px]">
      <div ref={scroller} data-testid="editor-diff" className="flex-1 overflow-auto leading-5">
        <div className="min-w-fit">
          {diff.rows.map((row, i) => (
            <div key={i} style={{ height: ROW_HEIGHT }} className={cn("flex items-center",
              row.type === "add" && "bg-emerald-500/15", row.type === "delete" && "bg-rose-500/15")}>
              <span aria-hidden className="w-10 shrink-0 select-none pr-2 text-right text-[11px] tabular-nums text-zinc-600">{row.oldLine ?? ""}</span>
              <span aria-hidden className="w-10 shrink-0 select-none pr-2 text-right text-[11px] tabular-nums text-zinc-500">{row.newLine ?? ""}</span>
              <span aria-hidden className={cn("w-5 shrink-0 select-none text-center font-bold",
                row.type === "add" && "text-emerald-400", row.type === "delete" && "text-rose-400")}>
                {row.type === "add" ? "+" : row.type === "delete" ? "−" : ""}
              </span>
              <span className={cn("whitespace-pre pr-4", row.type === "delete" && "opacity-70")}>
                {tokenizeLine(row.text, ext).map((tok, t) => <span key={t} className={TOKEN_CLASS[tok.kind]}>{tok.text}</span>)}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div aria-label="Ruler perubahan" className="relative w-3 shrink-0 border-l border-white/10 bg-[#0d0d0f]">
        {markers.map((m, i) => (
          <button key={i} type="button" onClick={() => jump(m.start)} title={`Baris ${m.start + 1}`}
            style={{ top: `${(m.start / diff.rows.length) * 100}%`, height: `max(3px, ${((m.end - m.start + 1) / diff.rows.length) * 100}%)` }}
            className={cn("absolute inset-x-0.5 rounded-sm opacity-80 hover:opacity-100", MARK_COLOR[m.kind])} />
        ))}
      </div>
    </div>
  );
}
