import numpy as np
import pandas as pd
from dataset import columns, numeric

def build_chart(frame, params):
    x, ys = columns(frame, params)
    kind = params.get("chartType", "bar")
    if kind == "pie" and len(ys) != 1:
        raise ValueError("Pie requires exactly one y column")
    if kind == "histogram":
        return histogram(frame, ys[0], params)
    data = pd.DataFrame({name: numeric(frame, name) for name in ys})
    data["_x"] = frame[x].astype(str) if x else [str(i + 1) for i in range(len(frame))]
    group = params.get("groupBy")
    if group and group not in frame:
        raise ValueError("Unknown groupBy column")
    if group:
        data["_x"] = frame[group].astype(str)
    aggregation = params.get("aggregation", "sum")
    if group or kind in ("bar", "pie"):
        data = data.groupby("_x", sort=False)[ys].agg(aggregation).reset_index()
    cap = params.get("maxPoints", 80)
    original = len(data)
    if kind == "pie" and (data[ys[0]].fillna(0).lt(0).any() or data[ys[0]].sum() <= 0):
        raise ValueError("Pie values must be nonnegative with a positive total")
    if params.get("sortBy") == "y":
        data = data.sort_values(ys[0], ascending=not params.get("descending", False))
    elif params.get("sortBy") == "x":
        data = data.sort_values("_x", ascending=not params.get("descending", False))
    if original > cap:
        positions = np.linspace(0, original - 1, cap, dtype=int) if kind in ("line", "area", "scatter") else np.arange(cap)
        data = data.iloc[positions]
    if kind == "scatter":
        if not x:
            raise ValueError("Scatter requires a numeric x column")
        xv = pd.to_numeric(data["_x"], errors="coerce")
        data = data[xv.notna()].copy()
        x_values = [float(value) for value in xv[xv.notna()]]
    else:
        x_values = None
    if data.empty or not data[ys].notna().any().any():
        raise ValueError("No valid numeric chart values")
    return {"kind": "viper_chart_v1", "chartType": kind, "title": params.get("title", f"{', '.join(ys)} by {group or x or 'row'}"),
        "labels": [str(value)[:100] for value in data["_x"]],
        "series": [{"name": str(name), "values": [None if pd.isna(value) else float(value) for value in data[name]]} for name in ys],
        **({"xValues": x_values} if x_values is not None else {}),
        "xLabel": params.get("xLabel", group or x or "Row"), "yLabel": params.get("yLabel", ", ".join(ys)),
        "caption": f"{len(data)} of {original} chart points; aggregation={aggregation if group or kind in ('bar','pie') else 'none'}.",
        "truncated": original > len(data)}

def histogram(frame, column, params):
    values = numeric(frame, column).dropna().to_numpy()
    if not len(values):
        raise ValueError("Histogram requires numeric observations")
    counts, edges = np.histogram(values, bins=params.get("bins", 20))
    return {"kind": "viper_chart_v1", "chartType": "histogram", "title": params.get("title", str(column) + " distribution"),
        "labels": [f"{edges[i]:.3g}–{edges[i+1]:.3g}" for i in range(len(counts))],
        "series": [{"name": "Count", "values": [int(value) for value in counts]}],
        "xLabel": str(column), "yLabel": "Frequency", "caption": f"All {len(values)} valid observations; {len(frame)-len(values)} missing/nonfinite excluded."}
