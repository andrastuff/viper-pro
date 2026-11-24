#!/usr/bin/env python3
"""Citation ledger for grounded answers and documents.

Owns the URL -> [n] mapping so citations are verifiable and tamper-proof.
Zero external dependencies (pure Python 3).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

SCHEMA_VERSION = 1
_CITE_RE = re.compile(r"\[(\d{1,4})\](?![(:])")

def get_ledger_path(custom_path: str | None = None) -> Path:
    if custom_path:
        return Path(custom_path)
    env_path = os.environ.get("VIPER_CITATION_LEDGER") or os.environ.get("HERMES_CITATION_LEDGER")
    if env_path:
        return Path(env_path)
    home = Path(os.environ.get("VIPER_HOME") or os.environ.get("HERMES_HOME") or Path.home() / ".viper")
    return home / "cache" / "citations" / "ledger.json"

def load_ledger(path: Path) -> dict:
    if not path.is_file():
        return {"version": SCHEMA_VERSION, "sources": []}
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"version": SCHEMA_VERSION, "sources": []}

def save_ledger(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    tmp.replace(path)

def cmd_reset(args: argparse.Namespace) -> None:
    path = get_ledger_path(args.ledger)
    data = {"version": SCHEMA_VERSION, "sources": []}
    save_ledger(path, data)
    print(f"Ledger reset: {path}")

def cmd_add(args: argparse.Namespace) -> None:
    path = get_ledger_path(args.ledger)
    data = load_ledger(path)
    sources = data.setdefault("sources", [])
    
    assigned_ids = []
    for raw_url in args.urls:
        url = raw_url.strip()
        if not url:
            continue
        # Check existing
        existing = next((s for s in sources if s.get("url") == url), None)
        if existing:
            assigned_ids.append(existing["id"])
            continue
        new_id = len(sources) + 1
        entry = {"id": new_id, "url": url, "title": args.title or ""}
        sources.append(entry)
        assigned_ids.append(new_id)

    save_ledger(path, data)
    for sid in assigned_ids:
        print(f"[{sid}]")

def cmd_list(args: argparse.Namespace) -> None:
    path = get_ledger_path(args.ledger)
    data = load_ledger(path)
    sources = data.get("sources", [])
    if args.json:
        print(json.dumps(sources, indent=2))
        return
    if not sources:
        print("Ledger is empty.")
        return
    print(f"Citations ledger ({len(sources)} sources):")
    for s in sources:
        title_part = f" — {s['title']}" if s.get("title") else ""
        print(f"  [{s['id']}] {s['url']}{title_part}")

def cmd_render(args: argparse.Namespace) -> None:
    path = get_ledger_path(args.ledger)
    data = load_ledger(path)
    sources = data.get("sources", [])
    if not sources:
        return
    lines = ["## Sources", ""]
    for s in sources:
        title_part = f" — {s['title']}" if s.get("title") else ""
        lines.append(f"[{s['id']}] {s['url']}{title_part}")
    print("\n".join(lines))

def cmd_verify(args: argparse.Namespace) -> None:
    path = get_ledger_path(args.ledger)
    data = load_ledger(path)
    valid_ids = {s["id"] for s in data.get("sources", [])}
    
    draft_file = Path(args.draft)
    if not draft_file.is_file():
        print(f"Error: Draft file '{args.draft}' not found", file=sys.stderr)
        sys.exit(1)
        
    text = draft_file.read_text(encoding="utf-8")
    cited = [int(m) for m in _CITE_RE.findall(text)]
    
    missing = [cid for cid in cited if cid not in valid_ids]
    if missing:
        print(f"Verification FAILED: Citations {missing} not found in ledger!", file=sys.stderr)
        sys.exit(1)
    
    print(f"Verification PASSED: {len(cited)} citations verified against {len(valid_ids)} sources.")

def main() -> None:
    parser = argparse.ArgumentParser(description="Citation ledger tool")
    parser.add_argument("--ledger", help="Path to ledger.json")
    subs = parser.add_subparsers(dest="cmd", required=True)

    subs.add_parser("reset", help="Reset ledger")
    
    add_p = subs.add_parser("add", help="Add source URLs")
    add_p.add_argument("urls", nargs="+", help="Source URL(s)")
    add_p.add_argument("--title", help="Optional title")

    list_p = subs.add_parser("list", help="List sources")
    list_p.add_argument("--json", action="store_true", help="Output JSON")

    subs.add_parser("render", help="Render Sources block")

    verify_p = subs.add_parser("verify", help="Verify draft citations")
    verify_p.add_argument("draft", help="Markdown draft path")

    args = parser.parse_args()
    cmds = {
        "reset": cmd_reset,
        "add": cmd_add,
        "list": cmd_list,
        "render": cmd_render,
        "verify": cmd_verify,
    }
    cmds[args.cmd](args)

if __name__ == "__main__":
    main()
