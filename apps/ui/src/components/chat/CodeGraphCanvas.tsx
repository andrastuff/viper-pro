"use client";

import * as React from "react";
import type { CodeGraph, CodeGraphNode } from "@/lib/viper/code-graph";
import { cn } from "@/lib/utils";

interface PlacedNode {
  readonly node: CodeGraphNode;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly col: number;
}

export const STATUS_DOT: Readonly<Record<CodeGraphNode["status"], string>> = {
  clean: "#10b981",
  dirty: "#f59e0b",
  error: "#ef4444",
};

const COLUMN_TITLE = ["Dipakai oleh", "Fokus", "Mengimpor"] as const;
const TOP_PAD = 30;

function assignColumn(
  node: CodeGraphNode,
  centerId: string | undefined,
  callers: ReadonlySet<string>,
  imported: ReadonlySet<string>,
): number {
  if (node.id === centerId) return 1;
  if (callers.has(node.id)) return 0;
  if (imported.has(node.id)) return 2;
  if (node.outDegree > node.inDegree) return 0;
  if (node.inDegree > node.outDegree) return 2;
  return 1;
}

function layoutGraph(graph: CodeGraph, focusId: string | undefined, width: number, height: number): {
  readonly placed: readonly PlacedNode[];
  readonly byId: ReadonlyMap<string, PlacedNode>;
} {
  const centerId = focusId ?? graph.focusFile ?? graph.nodes[0]?.id;
  const imported = new Set(graph.edges.filter(e => e.from === centerId).map(e => e.to));
  const callers = new Set(graph.edges.filter(e => e.to === centerId).map(e => e.from));
  const cols: [CodeGraphNode[], CodeGraphNode[], CodeGraphNode[]] = [[], [], []];
  for (const node of graph.nodes.slice(0, 24)) {
    cols[assignColumn(node, centerId, callers, imported)]!.push(node);
  }
  if (!cols[0].length && !cols[2].length && cols[1].length > 3) {
    cols[1].splice(0).forEach((n, i) => cols[i % 3]!.push(n));
  }
  const nodeW = Math.min(156, Math.floor((width - 40) / 3));
  const nodeH = 44;
  const xs = [12, Math.round((width - nodeW) / 2), width - nodeW - 12];
  const placed: PlacedNode[] = [];
  cols.forEach((list, colIdx) => {
    const gap = Math.max(54, Math.floor((height - TOP_PAD - 12) / Math.max(1, list.length)));
    const startY = Math.max(TOP_PAD, Math.round((height - list.length * gap) / 2 + (gap - nodeH) / 2));
    list.forEach((node, idx) => placed.push({ node, x: xs[colIdx]!, y: startY + idx * gap, w: nodeW, h: nodeH, col: colIdx }));
  });
  return { placed, byId: new Map(placed.map(p => [p.node.id, p])) };
}

function edgePath(src: PlacedNode, dst: PlacedNode): string {
  if (src.col === dst.col) {
    const x = src.x + src.w;
    const y1 = src.y + src.h / 2;
    const y2 = dst.y + dst.h / 2;
    const arc = 26 + Math.min(28, Math.abs(y2 - y1) * 0.25);
    return `M ${x} ${y1} C ${x + arc} ${y1}, ${x + arc} ${y2}, ${x} ${y2}`;
  }
  const sameOrRight = src.x < dst.x;
  const x1 = sameOrRight ? src.x + src.w : src.x;
  const x2 = sameOrRight ? dst.x : dst.x + dst.w;
  const y1 = src.y + src.h / 2;
  const y2 = dst.y + dst.h / 2;
  const dx = Math.max(24, Math.abs(x2 - x1) * 0.55);
  return `M ${x1} ${y1} C ${sameOrRight ? x1 + dx : x1 - dx} ${y1}, ${sameOrRight ? x2 - dx : x2 + dx} ${y2}, ${x2} ${y2}`;
}

function placedHeight(count: number, minHeight: number): number {
  const rows = Math.max(3, Math.ceil(Math.min(count, 24) / 2.2));
  return Math.max(minHeight, rows * 58 + TOP_PAD + 16);
}

function GraphEdges({ edges, byId, highlightId }: {
  readonly edges: CodeGraph["edges"]; readonly byId: ReadonlyMap<string, PlacedNode>; readonly highlightId: string | undefined;
}) {
  return edges.map((edge, idx) => {
    const src = byId.get(edge.from);
    const dst = byId.get(edge.to);
    if (!src || !dst) return null;
    const hot = highlightId === edge.from || highlightId === edge.to;
    return (
      <path key={`${edge.from}->${edge.to}-${idx}`} d={edgePath(src, dst)} fill="none" strokeLinecap="round"
        stroke={hot ? "var(--brand-viper)" : "currentColor"} strokeWidth={hot ? 2 : 1}
        strokeDasharray={hot ? "5 4" : undefined}
        strokeOpacity={highlightId ? (hot ? 0.95 : 0.12) : 0.4} className={hot ? "viper-graph-flow" : "text-muted-foreground"}
        markerEnd={hot ? "url(#viper-graph-arrow-active)" : "url(#viper-graph-arrow)"} />
    );
  });
}

function GraphNodeItem({ item, isFocus, dimmed, onSelect, onHover }: {
  readonly item: PlacedNode; readonly isFocus: boolean; readonly dimmed: boolean;
  readonly onSelect: (id: string) => void; readonly onHover: (id: string | null) => void;
}) {
  const { node, x, y, w, h } = item;
  const degree = node.inDegree + node.outDegree;
  const showBadge = degree > 0 && w >= 100;
  // ~6.4px per mono 11px char; keep room for the status dot (left) and degree badge (right).
  const maxChars = Math.max(6, Math.floor((w - (showBadge ? 52 : 34)) / 6.4));
  const label = node.label.length > maxChars ? `${node.label.slice(0, maxChars - 1)}…` : node.label;
  const dir = node.path.includes("/") ? node.path.slice(0, node.path.lastIndexOf("/")) : ".";
  const subMax = Math.max(6, Math.floor((w - 34) / 5.4));
  const sub = dir.length > subMax ? `…${dir.slice(dir.length - subMax + 1)}` : dir;
  return (
    <g transform={`translate(${x}, ${y})`} onClick={() => onSelect(node.id)}
      onMouseEnter={() => onHover(node.id)} onMouseLeave={() => onHover(null)}
      style={{ opacity: dimmed ? 0.3 : 1, cursor: "pointer", transition: "opacity 150ms" }}>
      <title>{node.path}</title>
      {isFocus ? <rect x={-3} y={-3} width={w + 6} height={h + 6} rx={13} fill="var(--brand-viper)" fillOpacity={0.14} /> : null}
      <rect width={w} height={h} rx={10} strokeWidth={isFocus ? 1.75 : 1}
        className={cn("fill-card transition-colors", isFocus ? "stroke-[var(--brand-viper)]" : "stroke-border hover:stroke-[var(--brand-viper)]")} />
      {isFocus ? <rect width={w} height={h} rx={10} fill="var(--brand-viper)" fillOpacity={0.07} /> : null}
      <circle cx={14} cy={h / 2} r={6} fill={STATUS_DOT[node.status]} fillOpacity={0.18} />
      <circle cx={14} cy={h / 2} r={3.5} fill={STATUS_DOT[node.status]} />
      <text x={28} y={h / 2 - 2} className="fill-foreground font-mono text-[11px] font-semibold">{label}</text>
      <text x={28} y={h / 2 + 12} className="fill-muted-foreground font-mono text-[9px]">{sub}</text>
      {showBadge ? (
        <g transform={`translate(${w - 22}, ${h / 2 - 8})`}>
          <rect width={16} height={16} rx={8} className="fill-muted" />
          <text x={8} y={11.5} textAnchor="middle" className="fill-muted-foreground text-[9px] font-semibold">{degree > 99 ? "99+" : degree}</text>
        </g>
      ) : null}
    </g>
  );
}

function ColumnTitles({ placed, width }: { readonly placed: readonly PlacedNode[]; readonly width: number }) {
  return COLUMN_TITLE.map((title, col) => {
    const first = placed.find(p => p.col === col);
    if (!first) return null;
    return (
      <text key={title} x={first.x + first.w / 2} y={16} textAnchor="middle" data-width={width}
        className="fill-muted-foreground text-[9.5px] font-semibold uppercase tracking-[0.08em]">{title}</text>
    );
  });
}

export function GraphCanvas({ graph, activeId, onSelect, width, height }: {
  readonly graph: CodeGraph; readonly activeId: string | undefined; readonly onSelect: (id: string) => void;
  readonly width: number; readonly height: number;
}) {
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);
  const highlightId = hoveredId ?? activeId;
  const svgHeight = placedHeight(graph.nodes.length, height);
  const { placed, byId } = React.useMemo(() => layoutGraph(graph, activeId, width, svgHeight), [graph, activeId, width, svgHeight]);

  const connectedSet = React.useMemo(() => {
    const set = new Set<string>();
    if (!highlightId) return set;
    set.add(highlightId);
    for (const e of graph.edges) {
      if (e.from === highlightId) set.add(e.to);
      if (e.to === highlightId) set.add(e.from);
    }
    return set;
  }, [graph.edges, highlightId]);

  return (
    <svg viewBox={`0 0 ${width} ${svgHeight}`} className="h-auto w-full select-none rounded-xl" role="img" aria-label={`Dependency graph ${graph.projectName}`}>
      <defs>
        <style>{"@keyframes viper-flow{to{stroke-dashoffset:-18}}.viper-graph-flow{animation:viper-flow 900ms linear infinite}@media (prefers-reduced-motion:reduce){.viper-graph-flow{animation:none}}"}</style>
        <pattern id="viper-graph-grid" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.8" className="fill-muted-foreground/25" />
        </pattern>
        <marker id="viper-graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 8 5 L 0 9 z" fill="currentColor" className="text-muted-foreground/60" />
        </marker>
        <marker id="viper-graph-arrow-active" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--brand-viper)" />
        </marker>
      </defs>
      <rect width={width} height={svgHeight} fill="url(#viper-graph-grid)" />
      <ColumnTitles placed={placed} width={width} />
      <GraphEdges edges={graph.edges} byId={byId} highlightId={highlightId} />
      {placed.map(item => (
        <GraphNodeItem key={item.node.id} item={item} isFocus={item.node.id === activeId}
          dimmed={Boolean(highlightId && !connectedSet.has(item.node.id))} onSelect={onSelect} onHover={setHoveredId} />
      ))}
    </svg>
  );
}
