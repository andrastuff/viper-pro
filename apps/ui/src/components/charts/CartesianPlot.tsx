import type { ChartSpec } from "@/lib/charts/types";
import { axes, COLORS, HEIGHT, LEFT, linePaths, number, TOP, WIDTH } from "./plot-math";
export function CartesianPlot({ spec, selected }: { readonly spec: ChartSpec; readonly selected: number | null }) {
  const { min, span, y } = axes(spec); const bars = spec.chartType === "bar" || spec.chartType === "histogram";
  return <>
    {Array.from({ length: 5 }, (_, i) => {
      const value = min + span * i / 4; const position = y(value);
      return <g key={i}><line x1={LEFT} x2={LEFT + WIDTH} y1={position} y2={position} stroke="#94a3b8" strokeOpacity={0.17} strokeDasharray="3 5" />
        <text x={LEFT - 10} y={position + 4} textAnchor="end" fill="currentColor" opacity={0.65} fontSize={10}>{number(value)}</text></g>;
    })}
    {spec.series.map((series, s) => <g key={s} fill={COLORS[s]} stroke={COLORS[s]}>
      {bars ? <BarMarks spec={spec} seriesIndex={s} selected={selected} /> : <LineMarks spec={spec} seriesIndex={s} />}
    </g>)}
    {spec.labels.map((label, i) => i % Math.max(1, Math.ceil(spec.labels.length / 7)) === 0 ? <text key={i}
      x={bars ? axes(spec).category(i) : axes(spec).x(i)} y={TOP + HEIGHT + 23} textAnchor="middle" fill="currentColor" opacity={0.65} fontSize={10}>
      {label.length > 12 ? label.slice(0, 11) + "…" : label}</text> : null)}
    <text x={LEFT + WIDTH / 2} y={310} textAnchor="middle" fill="currentColor" opacity={0.6} fontSize={10}>{spec.xLabel}</text>
    {selected !== null ? <line x1={bars ? axes(spec).category(selected) : axes(spec).x(selected)} x2={bars ? axes(spec).category(selected) : axes(spec).x(selected)}
      y1={TOP} y2={TOP + HEIGHT} stroke="#8b5cf6" strokeOpacity={0.35} strokeDasharray="4 4" /> : null}
  </>;
}
function BarMarks({ spec, seriesIndex, selected }: { readonly spec: ChartSpec; readonly seriesIndex: number; readonly selected: number | null }) {
  const { y } = axes(spec); const step = WIDTH / spec.labels.length; const width = Math.max(0.5, step * 0.72 / spec.series.length);
  return spec.series[seriesIndex]!.values.map((value, i) => value === null ? null : <rect key={i}
    x={LEFT + i * step + step * 0.14 + seriesIndex * width} y={Math.min(y(0), y(value))} width={width}
    height={Math.max(1, Math.abs(y(value) - y(0)))} rx={Math.min(4, width / 3)} stroke="none" opacity={selected === null || selected === i ? 0.94 : 0.5} />);
}
function LineMarks({ spec, seriesIndex }: { readonly spec: ChartSpec; readonly seriesIndex: number }) {
  const series = spec.series[seriesIndex]!; const { x, y } = axes(spec);
  if (spec.chartType === "scatter") return series.values.map((value, i) => value === null ? null
    : <circle key={i} cx={x(i)} cy={y(value)} r={3.8} stroke="none" opacity={0.8} />);
  return <>{linePaths(spec, series.values).map((d, i) => <path key={i} d={d} fill="none" strokeWidth={2.7} strokeLinejoin="round" strokeLinecap="round" />)}
    {spec.chartType === "area" ? <AreaFill spec={spec} values={series.values} /> : null}
  </>;
}
function AreaFill({ spec, values }: { readonly spec: ChartSpec; readonly values: readonly (number | null)[] }) {
  const { x, y } = axes(spec);
  // Missing values break the fill rather than fabricating observations across gaps.
  if (values.some(value => value === null)) return null;
  const d = linePaths(spec, values)[0]; if (!d) return null;
  return <path d={`${d} L${x(values.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} opacity={0.1} stroke="none" />;
}
