import numpy as np
from scipy import stats
from dataset import numeric

def summarize(frame):
    result = {}
    for column in list(frame.select_dtypes(include="number").columns)[:12]:
        values = numeric(frame, column).dropna()
        if values.empty:
            continue
        q1, q3 = values.quantile([0.25, 0.75])
        iqr = q3 - q1
        result[str(column)] = {"count": int(values.count()), "missing": int(len(frame) - values.count()),
            "min": float(values.min()), "max": float(values.max()), "mean": float(values.mean()),
            "median": float(values.median()), "sum": float(values.sum()),
            "std": float(values.std(ddof=1)) if len(values) > 1 else 0,
            "outliersIQR": int(((values < q1 - 1.5 * iqr) | (values > q3 + 1.5 * iqr)).sum())}
    return result

def correlation(frame):
    columns = list(frame.select_dtypes(include="number").columns)[:8]
    if len(columns) < 2:
        raise ValueError("Correlation requires at least two numeric columns")
    matrix = frame[columns].replace([np.inf, -np.inf], np.nan).corr(min_periods=2)
    return {"kind": "viper_chart_v1", "chartType": "heatmap", "title": "Pearson correlation",
        "labels": [str(name) for name in columns], "series": [{"name": str(name),
        "values": [None if not np.isfinite(value) else round(float(value), 4) for value in matrix[name]]} for name in columns],
        "caption": "Pairwise complete observations; correlation does not establish causation."}

def regression(frame, x, y):
    if not x:
        raise ValueError("Regression requires an explicit numeric x column")
    xv, yv = numeric(frame, x), numeric(frame, y)
    mask = xv.notna() & yv.notna()
    xv, yv = xv[mask].to_numpy(), yv[mask].to_numpy()
    if len(xv) < 3 or np.ptp(xv) == 0:
        raise ValueError("Regression requires three valid pairs and varying x")
    result = stats.linregress(xv, yv)
    interval = stats.t.ppf(0.975, len(xv) - 2) * result.stderr
    model = {"n": len(xv), "slope": float(result.slope), "intercept": float(result.intercept),
        "rSquared": float(result.rvalue ** 2), "pValue": float(result.pvalue),
        "slope95CI": [float(result.slope - interval), float(result.slope + interval)], "droppedRows": int(len(frame) - len(xv))}
    order = np.argsort(xv)
    take = order[np.linspace(0, len(order) - 1, min(160, len(order)), dtype=int)]
    chart = {"kind": "viper_chart_v1", "chartType": "scatter", "title": str(y) + " vs " + str(x),
        "labels": [str(round(float(value), 5)) for value in xv[take]], "xValues": [float(value) for value in xv[take]],
        "series": [{"name": str(y), "values": [float(value) for value in yv[take]]},
        {"name": "Linear fit", "values": [float(result.intercept + result.slope * value) for value in xv[take]]}],
        "caption": f"{len(take)} of {len(xv)} valid pairs displayed. Linear association; not a causal claim."}
    return model, chart
