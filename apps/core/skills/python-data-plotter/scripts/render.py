from pathlib import Path
from uuid import uuid4
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from dataset import workspace_path

COLORS = ["#8b5cf6", "#06b6d4", "#10b981", "#f59e0b"]

def save_png(chart, params):
    dark = params.get("theme", "light") == "dark"
    bg, fg, grid = ("#10121d", "#e2e8f0", "#31364a") if dark else ("#ffffff", "#334155", "#e8edf5")
    with plt.rc_context({"font.size": 10, "axes.labelcolor": fg, "xtick.color": fg, "ytick.color": fg, "text.color": fg}):
        fig, ax = plt.subplots(figsize=(10, 5.6), dpi=180)
        fig.patch.set_facecolor(bg)
        ax.set_facecolor(bg)
        draw(ax, chart, fig, fg)
        ax.set_title(chart["title"], loc="left", fontsize=17, fontweight="bold", pad=22)
        if chart["chartType"] not in ("pie", "heatmap"):
            ax.set_xlabel(chart.get("xLabel", ""), labelpad=10)
            ax.set_ylabel(chart.get("yLabel", ""), labelpad=10)
            ax.grid(axis="y", color=grid, alpha=0.6)
            ax.set_axisbelow(True)
            for spine in ax.spines.values():
                spine.set_visible(False)
        fig.text(0.07, 0.02, chart.get("caption", "")[:160], color=fg, alpha=0.65, fontsize=8)
        fig.tight_layout(rect=[0.02, 0.06, 0.98, 0.98])
        file = workspace_path(params.get("outputPath", "output/charts/" + uuid4().hex + ".png"))
        if file.suffix.lower() != ".png":
            raise ValueError("Output must be a PNG file")
        file.parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(file, facecolor=bg)
        plt.close(fig)
    root = workspace_path(".")
    return {"path": str(file.relative_to(root)).replace("\\", "/"), "mimeType": "image/png", "bytes": file.stat().st_size}

def draw(ax, chart, fig, fg):
    labels, series, kind = chart["labels"], chart["series"], chart["chartType"]
    values = [[np.nan if value is None else value for value in item["values"]] for item in series]
    x = chart.get("xValues", list(range(len(labels))))
    if kind == "heatmap":
        image = ax.imshow(np.array(values).T, cmap="RdBu_r", vmin=-1, vmax=1)
        ax.set_xticks(range(len(labels)), labels, rotation=35, ha="right")
        ax.set_yticks(range(len(labels)), labels)
        fig.colorbar(image, ax=ax, fraction=0.03)
        return
    if kind == "pie":
        ax.pie(values[0], labels=labels, colors=COLORS * 50, wedgeprops={"width": 0.5}, textprops={"color": fg})
        return
    for i, item in enumerate(series):
        color = COLORS[i % len(COLORS)]
        if kind in ("bar", "histogram"):
            width = 0.75 / len(series)
            ax.bar(np.arange(len(labels)) + (i - (len(series)-1)/2) * width, values[i], width=width, color=color, label=item["name"])
        elif kind == "scatter":
            ax.scatter(x, values[i], s=24, alpha=0.8, color=color, label=item["name"])
        else:
            ax.plot(x, values[i], color=color, linewidth=2.2, label=item["name"])
            if kind == "area":
                ax.fill_between(x, values[i], alpha=0.12, color=color)
    if kind != "scatter":
        step = max(1, len(labels) // 8)
        ax.set_xticks(range(0, len(labels), step), labels[::step], rotation=25, ha="right")
    if len(series) > 1:
        ax.legend(frameon=False, labelcolor=fg)
