import type { ChartSpec } from "@/lib/charts/types";
export const COLORS = ["#8b5cf6", "#06b6d4", "#10b981", "#f59e0b", "#f43f5e", "#3b82f6", "#ec4899", "#84cc16"];
export const LEFT = 58, TOP = 32, WIDTH = 636, HEIGHT = 224;
export const number = (value: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 }).format(value);
export function axes(spec: ChartSpec) {
  const values = spec.series.flatMap(series => series.values.filter((v): v is number => v !== null));
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const span = max - min || 1;
  const xs = spec.xValues ?? spec.labels.map((_, i) => i);
  const xmin = Math.min(...xs), xspan = Math.max(...xs) - xmin || 1;
  return { min, max, span, x: (index: number) => LEFT + ((xs[index] ?? index) - xmin) / xspan * WIDTH,
    y: (value: number) => TOP + HEIGHT - (value - min) / span * HEIGHT,
    category: (index: number) => LEFT + (index + 0.5) * WIDTH / spec.labels.length };
}
export function linePaths(spec: ChartSpec, values: readonly (number | null)[]) {
  const { x, y } = axes(spec); const paths: string[] = []; let segment = "";
  values.forEach((value, i) => {
    if (value === null) { if (segment) paths.push(segment); segment = ""; }
    else segment += `${segment ? " L" : "M"}${x(i)},${y(value)}`;
  });
  if (segment) paths.push(segment);
  return paths;
}
