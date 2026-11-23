import json
import os
from pathlib import Path
import pandas as pd
import numpy as np

MAX_ROWS = 100000
MAX_BYTES = 10 * 1024 * 1024

def workspace_path(value):
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT", ".")).resolve()
    result = (root / value).resolve()
    if not result.is_relative_to(root):
        raise ValueError("Path is outside the workspace")
    return result

def load_data(params):
    source = "inline"
    if "data" in params:
        records = params["data"]
        if not isinstance(records, list) or not records:
            raise ValueError("Provide nonempty real data records")
        frame = pd.DataFrame(records)
    elif params.get("dataFile"):
        file = workspace_path(params["dataFile"])
        if not file.is_file() or file.stat().st_size > MAX_BYTES:
            raise ValueError("Dataset must be a file no larger than 10MB")
        source = file.name
        if file.suffix.lower() == ".csv":
            frame = pd.read_csv(file, nrows=MAX_ROWS + 1)
        elif file.suffix.lower() == ".jsonl":
            frame = pd.read_json(file, lines=True, nrows=MAX_ROWS + 1)
        elif file.suffix.lower() == ".json":
            with file.open(encoding="utf-8-sig") as stream:
                records = json.load(stream)
            if not isinstance(records, list):
                raise ValueError("JSON dataset must be an array of records")
            frame = pd.DataFrame(records)
        else:
            raise ValueError("Supported files: CSV, JSON, JSONL")
    else:
        raise ValueError("Real data or a dataFile is required; no synthetic fallback")
    if frame.empty or len(frame.columns) > 100:
        raise ValueError("Dataset must have rows and at most 100 columns")
    capped = len(frame) > MAX_ROWS
    return frame.head(MAX_ROWS).copy(), {"source": source, "sourceTruncated": capped, "rowCount": min(len(frame), MAX_ROWS)}

def numeric(frame, column):
    if column not in frame:
        raise ValueError("Unknown column: " + str(column))
    return pd.to_numeric(frame[column], errors="coerce").replace([np.inf, -np.inf], np.nan)

def columns(frame, params):
    x = params.get("x")
    if x and x not in frame:
        raise ValueError("Unknown x column")
    choices = list(frame.select_dtypes(include="number").columns)
    y = params.get("y")
    selected = [y] if isinstance(y, str) else y
    if not selected:
        selected = [name for name in choices if name != x][:1]
    if not selected:
        raise ValueError("Choose a numeric y column")
    for name in selected:
        if name not in frame:
            raise ValueError("Unknown y column: " + str(name))
    if x is None:
        categories = [name for name in frame.columns if name not in selected]
        x = categories[0] if categories else None
    return x, selected[:4]
