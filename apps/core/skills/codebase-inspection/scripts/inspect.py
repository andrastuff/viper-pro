#!/usr/bin/env python3
"""Codebase inspection script for lines of code, language breakdown, and comments.

Zero external dependencies - runs on standard Python 3.6+.
"""

import argparse
import json
import os
import sys

LANGUAGE_EXTENSIONS = {
    ".ts": "TypeScript",
    ".tsx": "TypeScript (JSX)",
    ".js": "JavaScript",
    ".jsx": "JavaScript (JSX)",
    ".mjs": "JavaScript",
    ".cjs": "JavaScript",
    ".py": "Python",
    ".go": "Go",
    ".rs": "Rust",
    ".java": "Java",
    ".c": "C",
    ".cpp": "C++",
    ".cc": "C++",
    ".h": "C/C++ Header",
    ".hpp": "C++ Header",
    ".cs": "C#",
    ".rb": "Ruby",
    ".php": "PHP",
    ".swift": "Swift",
    ".kt": "Kotlin",
    ".scala": "Scala",
    ".html": "HTML",
    ".css": "CSS",
    ".scss": "SCSS",
    ".sass": "SASS",
    ".less": "LESS",
    ".json": "JSON",
    ".yaml": "YAML",
    ".yml": "YAML",
    ".toml": "TOML",
    ".md": "Markdown",
    ".sql": "SQL",
    ".sh": "Shell",
    ".bash": "Shell",
    ".zsh": "Shell",
    ".ps1": "PowerShell",
    ".dockerfile": "Dockerfile",
}

DEFAULT_SKIP_DIRS = {
    ".git", ".svn", ".hg", "node_modules", "dist", "build", "coverage",
    ".next", ".turbo", "__pycache__", ".venv", "venv", "env", ".cache",
    ".tox", "vendor", "target", "out", ".idea", ".vscode"
}

def analyze_file(filepath, ext):
    total = 0
    blank = 0
    comment = 0
    code = 0
    
    # Common comment prefixes
    single_line_comments = ("#", "//", "--", ";")
    if ext in (".py", ".sh", ".bash", ".zsh", ".yaml", ".yml", ".toml", ".rb"):
        single_prefix = ("#",)
    elif ext in (".sql",):
        single_prefix = ("--",)
    elif ext in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".java", ".c", ".cpp", ".cs", ".swift", ".kt", ".scala", ".css", ".scss", ".less"):
        single_prefix = ("//", "/*", "*")
    else:
        single_prefix = single_line_comments

    try:
        with open(filepath, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                total += 1
                stripped = line.strip()
                if not stripped:
                    blank += 1
                elif any(stripped.startswith(p) for p in single_prefix):
                    comment += 1
                else:
                    code += 1
    except Exception:
        return None
    return {"total": total, "blank": blank, "comment": comment, "code": code}

def inspect_codebase(root_dir, skip_dirs, suffixes=None):
    stats = {}
    for dirpath, dirnames, filenames in os.walk(root_dir):
        # Filter directories in-place
        dirnames[:] = [d for d in dirnames if d not in skip_dirs and not d.startswith(".")]
        for filename in filenames:
            ext = os.path.splitext(filename)[1].lower()
            if filename.lower() == "dockerfile":
                ext = ".dockerfile"
            if suffixes and ext not in suffixes:
                continue
            lang = LANGUAGE_EXTENSIONS.get(ext)
            if not lang:
                continue
            filepath = os.path.join(dirpath, filename)
            res = analyze_file(filepath, ext)
            if not res:
                continue
            if lang not in stats:
                stats[lang] = {"files": 0, "code": 0, "comment": 0, "blank": 0, "total": 0}
            entry = stats[lang]
            entry["files"] += 1
            entry["code"] += res["code"]
            entry["comment"] += res["comment"]
            entry["blank"] += res["blank"]
            entry["total"] += res["total"]
    return stats

def render_table(stats):
    if not stats:
        print("No source files found.")
        return
    headers = ["Language", "Files", "Code", "Comment", "Blank", "Total"]
    rows = []
    tot_files = tot_code = tot_comment = tot_blank = tot_lines = 0
    
    sorted_langs = sorted(stats.items(), key=lambda x: x[1]["code"], reverse=True)
    for lang, data in sorted_langs:
        rows.append([
            lang,
            f"{data['files']:,}",
            f"{data['code']:,}",
            f"{data['comment']:,}",
            f"{data['blank']:,}",
            f"{data['total']:,}"
        ])
        tot_files += data["files"]
        tot_code += data["code"]
        tot_comment += data["comment"]
        tot_blank += data["blank"]
        tot_lines += data["total"]

    col_widths = [len(h) for h in headers]
    for row in rows:
        for i, val in enumerate(row):
            col_widths[i] = max(col_widths[i], len(val))
    
    totals_row = ["Total", f"{tot_files:,}", f"{tot_code:,}", f"{tot_comment:,}", f"{tot_blank:,}", f"{tot_lines:,}"]
    for i, val in enumerate(totals_row):
        col_widths[i] = max(col_widths[i], len(val))

    sep = "+-" + "-+-".join("-" * w for w in col_widths) + "-+"
    print(sep)
    header_str = "| " + " | ".join(h.ljust(col_widths[i]) if i == 0 else h.rjust(col_widths[i]) for i, h in enumerate(headers)) + " |"
    print(header_str)
    print(sep)
    for row in rows:
        line_str = "| " + " | ".join(val.ljust(col_widths[i]) if i == 0 else val.rjust(col_widths[i]) for i, val in enumerate(row)) + " |"
        print(line_str)
    print(sep)
    tot_str = "| " + " | ".join(val.ljust(col_widths[i]) if i == 0 else val.rjust(col_widths[i]) for i, val in enumerate(totals_row)) + " |"
    print(tot_str)
    print(sep)

def main():
    parser = argparse.ArgumentParser(description="Inspect codebase lines of code and language composition.")
    parser.add_argument("path", nargs="?", default=".", help="Root directory to inspect")
    parser.add_argument("--format", choices=["summary", "json"], default="summary", help="Output format")
    parser.add_argument("--skip", default="", help="Comma-separated directories to skip")
    parser.add_argument("--suffix", default="", help="Comma-separated file extensions to include (e.g. py,ts)")
    args = parser.parse_args()

    skip_dirs = set(DEFAULT_SKIP_DIRS)
    if args.skip:
        skip_dirs.update(s.strip() for s in args.skip.split(",") if s.strip())

    suffixes = None
    if args.suffix:
        suffixes = set("." + s.strip().lstrip(".") for s in args.suffix.split(",") if s.strip())

    stats = inspect_codebase(args.path, skip_dirs, suffixes)
    if args.format == "json":
        print(json.dumps(stats, indent=2))
    else:
        render_table(stats)

if __name__ == "__main__":
    main()
