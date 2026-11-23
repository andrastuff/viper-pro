export type ChartKind = "bar" | "line" | "area" | "scatter" | "pie" | "histogram" | "heatmap";
export interface ChartSeries { readonly name: string; readonly values: readonly (number | null)[] }
export interface ChartSpec { readonly kind: "viper_chart_v1"; readonly chartType: ChartKind; readonly title: string;
  readonly labels: readonly string[]; readonly series: readonly ChartSeries[]; readonly xValues?: readonly number[];
  readonly xLabel?: string; readonly yLabel?: string; readonly caption?: string; readonly truncated?: boolean }
export interface ChartArtifact { readonly id: string; readonly spec: ChartSpec }
