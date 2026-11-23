import type { ChartSpec } from "./types";
function download(contents: string, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([contents], { type })); const link = document.createElement("a");
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const filename = (title: string) => title.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 80) || "chart";
export function exportSvg(svg: SVGSVGElement, spec: ChartSpec) {
  const copy = svg.cloneNode(true) as SVGSVGElement; copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("style", "background:white;color:#334155;font-family:system-ui,sans-serif");
  const title = document.createElementNS("http://www.w3.org/2000/svg", "text"); title.textContent = spec.title;
  title.setAttribute("x", "58"); title.setAttribute("y", "19"); title.setAttribute("fill", "#334155"); copy.appendChild(title);
  download(new XMLSerializer().serializeToString(copy), "image/svg+xml", filename(spec.title) + ".svg");
}
function cell(value: string | number | null) {
  if (typeof value === "number") return String(value);
  const text = value ?? ""; const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function exportCsv(spec: ChartSpec) {
  const rows: (string | number | null)[][] = [[spec.xLabel ?? "Label", ...spec.series.map(series => series.name)],
    ...spec.labels.map((label, i) => [label, ...spec.series.map(series => series.values[i] ?? null)])];
  download("\ufeff" + rows.map(row => row.map(cell).join(",")).join("\r\n"), "text/csv;charset=utf-8", filename(spec.title) + ".csv");
}
