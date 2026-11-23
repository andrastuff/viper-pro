"use client";
import { useRef, useState } from "react";
import { BarChart3, Download, Table2 } from "lucide-react";
import type { ChartSpec } from "@/lib/charts/types";
import { useI18n } from "@/lib/i18n";
import { exportCsv, exportSvg } from "@/lib/charts/export";
import { CartesianPlot } from "./CartesianPlot";
import { HeatmapPlot, PiePlot } from "./SpecialPlots";
import { COLORS, number } from "./plot-math";

export function ChartCard({ spec }: { readonly spec: ChartSpec }) {
  const { locale } = useI18n(); const id = locale === "id";
  const [table, setTable] = useState(false); const [selected, setSelected] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  return <section aria-label={spec.title} className="my-3 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
    <header className="flex flex-wrap items-start justify-between gap-2 border-b border-border/60 px-4 py-3">
      <div className="flex min-w-0 items-start gap-2.5"><span className="mt-0.5 rounded-lg bg-violet-500/10 p-1.5 text-violet-500"><BarChart3 className="size-4" /></span>
        <div className="min-w-0"><h3 className="break-words text-sm font-semibold">{spec.title}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{id ? "Visualisasi hasil tool" : "Tool result visualization"} · {spec.labels.length} {id ? "titik" : "points"}</p></div></div>
      <div className="flex gap-1">
        <Action label={toggleLabel(table, id)} onClick={() => setTable(!table)}><Table2 className="size-3.5" /></Action>
        <Action label="CSV" onClick={() => exportCsv(spec)}><Download className="size-3.5" /></Action>
        <Action label="SVG" onClick={() => { if (svg.current) exportSvg(svg.current, spec); }}><Download className="size-3.5" /></Action>
      </div>
    </header>
    <div className={table ? "hidden" : "p-2 sm:p-3"}><svg ref={svg} viewBox="0 0 720 326" className="w-full text-foreground" role="img" aria-label={spec.title}>
      <title>{spec.title}</title><Plot spec={spec} selected={selected} />
    </svg></div>
    {table ? <DataTable spec={spec} /> : <ChartReadout spec={spec} selected={selected} onSelect={setSelected} label={id ? "Jelajahi titik" : "Explore points"} />}
    <div className="flex max-h-24 flex-wrap gap-x-4 gap-y-1 overflow-y-auto px-4 pb-3">
      {(spec.chartType === "pie" ? spec.labels : spec.series.map(series => series.name)).map((name, i) => <span key={i} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <span className="size-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />{name}</span>)}
    </div>
    <footer className="border-t border-border/60 bg-muted/20 px-4 py-2 text-[11px] leading-5 text-muted-foreground">
      {spec.caption}{spec.truncated ? <strong className="ml-1 font-medium text-amber-600 dark:text-amber-400">{id ? "Hasil ditampilkan sebagian." : "Partial results shown."}</strong> : null}
    </footer>
  </section>;
}
function toggleLabel(table: boolean, id: boolean) { return table ? (id ? "Grafik" : "Chart") : (id ? "Tabel" : "Table"); }
function Plot({ spec, selected }: { readonly spec: ChartSpec; readonly selected: number | null }) {
  if (spec.chartType === "pie") return <PiePlot spec={spec} />;
  if (spec.chartType === "heatmap") return <HeatmapPlot spec={spec} />;
  return <CartesianPlot spec={spec} selected={selected} />;
}
function Action({ label, children, onClick }: { readonly label: string; readonly children: React.ReactNode; readonly onClick: () => void }) {
  return <button type="button" onClick={onClick} className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">{children}{label}</button>;
}
function ChartReadout({ spec, selected, onSelect, label }: { readonly spec: ChartSpec; readonly selected: number | null; readonly onSelect: (n: number) => void; readonly label: string }) {
  const index = selected ?? 0;
  return <div className="space-y-1 px-4 pb-3"><label className="flex items-center gap-3 text-[11px] text-muted-foreground">{label}
    <input type="range" min={0} max={spec.labels.length - 1} value={index} onChange={event => onSelect(Number(event.target.value))} className="min-w-0 flex-1 accent-violet-500" />
  </label><p aria-live="polite" className="min-h-5 text-xs text-muted-foreground"><strong className="font-medium text-foreground">{spec.labels[index]}</strong>
    {spec.series.map((series, s) => <span key={s} className="ml-3">{series.name}: {series.values[index] == null ? "—" : number(series.values[index]!)}</span>)}</p></div>;
}
function DataTable({ spec }: { readonly spec: ChartSpec }) {
  return <div className="max-h-64 overflow-auto p-3"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-card"><tr>
    <th className="p-2">{spec.xLabel ?? "Label"}</th>{spec.series.map((series, i) => <th key={i} className="p-2">{series.name}</th>)}
  </tr></thead><tbody>{spec.labels.map((label, i) => <tr key={i} className="border-t border-border/50"><th className="p-2 font-normal">{label}</th>
    {spec.series.map((series, j) => <td key={j} className="p-2 tabular-nums">{series.values[i] == null ? "—" : String(series.values[i])}</td>)}</tr>)}</tbody></table></div>;
}
