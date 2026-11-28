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

const STATUS_DOT: Readonly<Record<CodeGraphNode["status"], string>> = {
  clean: "#10b981",
  dirty: "#f59e0b",
  error: "#ef4444",
};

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
  const nodeW = Math.min(148, Math.floor((width - 48) / 3));
  const nodeH = 34;
  const xs = [16, Math.round((width - nodeW) / 2), width - nodeW - 16];
  const placed: PlacedNode[] = [];
  cols.forEach((list, colIdx) => {
    const gap = Math.max(40, Math.floor((height - 24) / Math.max(1, list.length)));
    const startY = Math.max(14, Math.round((height - list.length * gap) / 2 + (gap - nodeH) / 2));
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
  return Math.max(minHeight, rows * 44 + 20);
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
      <path key={`${edge.from}->${edge.to}-${idx}`} d={edgePath(src, dst)} fill="none"
        stroke={hot ? "var(--brand-viper)" : "currentColor"} strokeWidth={hot ? 1.8 : 1}
        strokeOpacity={highlightId ? (hot ? 0.95 : 0.16) : 0.45} className={hot ? "" : "text-muted-foreground"}
        markerEnd={hot ? "url(#viper-graph-arrow-active)" : "url(#viper-graph-arrow)"} />
    );
  });
}

function GraphNodeItem({ item, isFocus, dimmed, onSelect, onHover }: {
  readonly item: PlacedNode; readonly isFocus: boolean; readonly dimmed: boolean;
  readonly onSelect: (id: string) => void; readonly onHover: (id: string | null) => void;
}) {
  const { node, x, y, w, h } = item;
  // Label harus muat di kotak: ~6.6px per karakter mono 11px, sisakan ruang ikon status (x=22).
        const maxChars = Math.max(6, Math.floor((w - 30) / 6.6));
        const label = node.label.length > maxChars ? `${node.label.slice(0, maxChars - 1)}…` : node.label;
  return (
    <g transform={`translate(${x}, ${y})`} onClick={() => onSelect(node.id)}
      onMouseEnter={() => onHover(node.id)} onMouseLeave={() => onHover(null)}
      style={{ opacity: dimmed ? 0.35 : 1, cursor: "pointer" }}>
      <title>{node.path}</title>
      <rect width={w} height={h} rx={8} strokeWidth={isFocus ? 2 : 1}
        className={cn("fill-card transition-colors", isFocus ? "stroke-[var(--brand-viper)]" : "stroke-border hover:stroke-foreground/50")} />
      <circle cx={12} cy={h / 2} r={4} fill={STATUS_DOT[node.status]} />
      <text x={22} y={h / 2 + 4} className="fill-foreground font-mono text-[11px] font-medium">{label}</text>
    </g>
  );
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
    <svg viewBox={`0 0 ${width} ${svgHeight}`} className="w-full h-auto select-none" role="img" aria-label={`Dependency graph ${graph.projectName}`}>
      <defs>
        <marker id="viper-graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 8 5 L 0 9 z" fill="currentColor" className="text-muted-foreground/60" />
        </marker>
        <marker id="viper-graph-arrow-active" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--brand-viper)" />
        </marker>
      </defs>
      <GraphEdges edges={graph.edges} byId={byId} highlightId={highlightId} />
      {placed.map(item => (
        <GraphNodeItem key={item.node.id} item={item} isFocus={item.node.id === activeId}
          dimmed={Boolean(highlightId && !connectedSet.has(item.node.id))} onSelect={onSelect} onHover={setHoveredId} />
      ))}
    </svg>
  );
}
