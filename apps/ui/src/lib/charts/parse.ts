import type { ChartKind, ChartSeries, ChartSpec } from "./types";
const KINDS = new Set(["bar", "line", "area", "scatter", "pie", "histogram", "heatmap"]);
export function parseChart(raw: unknown): ChartSpec | null {
  const value = record(raw);
  if (!chartObject(value)) return null;
  if (!short(value.title, 160) || !labels(value.labels)) return null;
  const series = parseSeries(value.series, value.labels.length, value.chartType === "heatmap" ? 8 : 4);
  if (!series || !special(value, series)) return null;
  return { kind: "viper_chart_v1", chartType: value.chartType as ChartKind, title: value.title, labels: value.labels, series,
    ...optionalText(value), ...(Array.isArray(value.xValues) ? { xValues: value.xValues as number[] } : {}),
    ...(value.truncated === true ? { truncated: true } : {}) };
}
function chartObject(value: Record<string, unknown> | null): value is Record<string, unknown> {
  return value !== null && value.kind === "viper_chart_v1" && KINDS.has(String(value.chartType));
}
export function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function short(value: unknown, max: number): value is string { return typeof value === "string" && value.length > 0 && value.length <= max; }
function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e100; }
function labels(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 200 && value.every(item => typeof item === "string" && item.length <= 100);
}
function parseSeries(raw: unknown, count: number, max: number): ChartSeries[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > max) return null;
  const out: ChartSeries[] = [];
  for (const item of raw) {
    const entry = record(item);
    if (!validSeries(entry, count)) return null;
    out.push({ name: entry.name, values: entry.values as (number | null)[] });
  }
  return out.some(series => series.values.some(value => value !== null)) ? out : null;
}
function validSeries(entry: Record<string, unknown> | null, count: number): entry is Record<string, unknown> & { name: string; values: (number | null)[] } {
  if (!entry || !short(entry.name, 100) || !Array.isArray(entry.values) || entry.values.length !== count) return false;
  return entry.values.every(value => value === null || finite(value));
}
function special(value: Record<string, unknown>, series: readonly ChartSeries[]) {
  const count = (value.labels as unknown[]).length;
  if (value.xValues !== undefined && (!Array.isArray(value.xValues) || value.xValues.length !== count || !value.xValues.every(finite))) return false;
  if (value.chartType === "heatmap" && (count > 8 || series.length !== count)) return false;
  if (value.chartType === "pie") return validPie(series);
  return true;
}
function validPie(series: readonly ChartSeries[]) {
  return series.length === 1 && series[0]!.values.every(number => number !== null && number >= 0)
    && series[0]!.values.reduce<number>((sum, number) => sum + (number ?? 0), 0) > 0;
}
function optionalText(value: Record<string, unknown>) {
  const pick = (key: string, max: number) => typeof value[key] === "string" ? String(value[key]).slice(0, max) : undefined;
  return { xLabel: pick("xLabel", 100), yLabel: pick("yLabel", 100), caption: pick("caption", 512) };
}
