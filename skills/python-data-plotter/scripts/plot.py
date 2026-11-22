import json
import os
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from dataset import load_data, columns
from analysis import summarize, correlation, regression
from charts import build_chart
from render import save_png

def main():
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    frame, source = load_data(params)
    operation = params.get("operation", "chart")
    result = {"status": "success", **source, "columns": [str(name) for name in frame.columns], "summary": summarize(frame)}
    if operation == "summary":
        return result
    if operation == "correlation":
        chart = correlation(frame)
    elif operation == "regression":
        x, ys = columns(frame, params)
        result["regression"], chart = regression(frame, x, ys[0])
    else:
        chart = build_chart(frame, params)
    if params.get("title"):
        chart["title"] = params["title"]
    result["charts"] = [chart]
    result["artifact"] = save_png(chart, params)
    return result

if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True, allow_nan=False))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:256]}))
        sys.exit(1)
