import type { ChartSpec } from "@/lib/charts/types";
import { COLORS, number } from "./plot-math";
export function PiePlot({ spec }: { readonly spec: ChartSpec }) {
  const values = spec.series[0]!.values.map(value => value ?? 0); const total = values.reduce((a, b) => a + b, 0);
  const circumference = 2 * Math.PI * 92;
  return <g><circle cx={360} cy={148} r={92} fill="none" stroke="#94a3b8" strokeOpacity={0.1} strokeWidth={38} />
    {values.map((value, i) => {
      const length = value / total * circumference; const start = values.slice(0, i).reduce((sum, v) => sum + v, 0) / total * circumference;
      return <circle key={i} cx={360} cy={148} r={92} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={38}
        strokeDasharray={`${Math.max(0, length - 1)} ${circumference}`} strokeDashoffset={-start} transform="rotate(-90 360 148)">
        <title>{spec.labels[i]}: {number(value)} ({(value / total * 100).toFixed(1)}%)</title></circle>;
    })}
    <text x={360} y={145} textAnchor="middle" fill="currentColor" fontSize={30} fontWeight={650}>{number(total)}</text>
    <text x={360} y={169} textAnchor="middle" fill="currentColor" opacity={0.5} fontSize={12}>{spec.series[0]!.name}</text>
  </g>;
}
export function HeatmapPlot({ spec }: { readonly spec: ChartSpec }) {
  const count = spec.labels.length; const size = Math.min(44, 235 / count); const left = (720 - size * count) / 2;
  return <g>{spec.labels.map((label, row) => <g key={row}>
    <text x={left - 10} y={35 + row * size + size / 2 + 4} textAnchor="end" fill="currentColor" fontSize={10}>{label.slice(0, 14)}</text>
    <text x={left + row * size + size / 2} y={50 + count * size} textAnchor="middle" fill="currentColor" fontSize={9}>{label.slice(0, 9)}</text>
    {spec.series.map((series, column) => {
      const value = series.values[row]; const normalized = Math.max(-1, Math.min(1, value ?? 0));
      const fill = value == null ? "#94a3b81a" : normalized >= 0 ? `rgba(139,92,246,${0.12 + Math.abs(normalized) * 0.85})` : `rgba(6,182,212,${0.12 + Math.abs(normalized) * 0.85})`;
      return <g key={column}><rect x={left + column * size} y={35 + row * size} width={size - 2} height={size - 2} rx={4} fill={fill} />
        <text x={left + column * size + size / 2} y={35 + row * size + size / 2 + 3} textAnchor="middle" fontSize={9} fill="currentColor">{value == null ? "—" : value.toFixed(2)}</text>
        <title>{label} / {series.name}: {value ?? "missing"}</title></g>;
    })}</g>)}</g>;
}
