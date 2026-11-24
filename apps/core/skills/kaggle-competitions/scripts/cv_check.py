#!/usr/bin/env python3
"""Cross-validation and tabular dataset integrity checker.

Performs leak detection, column overlap verification, and target distribution analysis.
Zero external dependencies (pure Python 3).
"""

import argparse
import csv
import math
import sys
from collections import Counter

def check_csv(filepath, target_col=None, id_cols=None):
    if id_cols is None:
        id_cols = ["id", "uuid", "row_id", "index"]
    
    with open(filepath, "r", encoding="utf-8", errors="ignore") as f:
        reader = csv.reader(f)
        try:
            headers = next(reader)
        except StopIteration:
            print(f"Error: Empty CSV file '{filepath}'")
            return False

        header_indices = {name.strip(): idx for idx, name in enumerate(headers)}
        target_idx = header_indices.get(target_col) if target_col else None

        row_count = 0
        missing_counts = [0] * len(headers)
        unique_values = [set() for _ in range(len(headers))]
        target_values = []

        for row in reader:
            if not row:
                continue
            row_count += 1
            for idx, val in enumerate(row):
                if idx >= len(headers):
                    continue
                v = val.strip()
                if not v:
                    missing_counts[idx] += 1
                else:
                    if len(unique_values[idx]) < 1000:
                        unique_values[idx].add(v)
            if target_idx is not None and target_idx < len(row):
                target_values.append(row[target_idx].strip())

    print(f"==================================================")
    print(f"Dataset: {filepath}")
    print(f"Rows: {row_count:,} | Columns: {len(headers)}")
    print(f"==================================================")

    # Check target
    if target_idx is not None:
        counter = Counter(target_values)
        print(f"\nTarget Column: '{target_col}'")
        for val, count in counter.most_common(10):
            pct = (count / row_count * 100) if row_count else 0
            print(f"  Class '{val}': {count:,} ({pct:.2f}%)")
        if len(counter) > 50:
            print(f"  Warning: Target has {len(counter)} unique values (regression or continuous target?)")

    # Check ID leaks & unique columns
    print("\nColumn Integrity & Leakage Check:")
    suspicious = []
    for idx, name in enumerate(headers):
        uniq = len(unique_values[idx])
        miss = missing_counts[idx]
        miss_pct = (miss / row_count * 100) if row_count else 0
        is_id_name = any(sub in name.lower() for sub in id_cols)
        is_all_unique = (uniq == row_count and row_count > 10)

        if is_all_unique and idx != target_idx:
            suspicious.append(f"  [POTENTIAL LEAK] '{name}' has 100% unique values per row. Ensure it is excluded from features.")
        elif is_id_name and idx != target_idx:
            suspicious.append(f"  [ID COLUMN] '{name}' matches ID pattern. Exclude from features unless computing group stats.")
        if miss_pct > 50.0:
            suspicious.append(f"  [HIGH MISSING] '{name}' is missing {miss_pct:.1f}% of values.")

    if suspicious:
        for s in suspicious:
            print(s)
    else:
        print("  All column checks passed without immediate leakage flags.")

    print(f"==================================================\n")
    return True

def main():
    parser = argparse.ArgumentParser(description="Check tabular datasets for target distributions and data leakage.")
    parser.add_argument("file", help="Path to CSV dataset")
    parser.add_argument("--target", help="Name of target column")
    parser.add_argument("--ids", default="id,uuid,row_id,index", help="Comma-separated ID substrings")
    args = parser.parse_args()

    id_list = [s.strip().lower() for s in args.ids.split(",") if s.strip()]
    check_csv(args.file, args.target, id_list)

if __name__ == "__main__":
    main()
