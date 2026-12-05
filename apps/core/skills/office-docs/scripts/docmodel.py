"""Shared document model: workspace paths, themes, content loading and inline markdown (**bold**, *italic*, [link](url))."""
import html
import json
import os
import re
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parent.parent
BLOCK_TYPES = {"heading", "paragraph", "bullets", "numbered", "table", "callout", "kpis", "quote", "pagebreak", "image", "sources"}
THEME_NAME = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
TOKEN = re.compile(r"(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\(https?://[^)\s]+\))")


def workspace_root() -> Path:
    return Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT") or Path.cwd()).resolve()


def inside(root: Path, candidate: str) -> Path:
    path = Path(candidate)
    path = (path if path.is_absolute() else root / path).resolve()
    if path != root and root not in path.parents:
        raise ValueError(f"Path outside workspace: {candidate}")
    return path


def resolve_asset(candidate: str, root: Path) -> Path:
    """Theme assets may live in the skill folder (themes/assets/...) or in the workspace."""
    in_skill = (SKILL_DIR / candidate).resolve()
    if SKILL_DIR in in_skill.parents and in_skill.is_file():
        return in_skill
    path = inside(root, candidate)
    if not path.is_file():
        raise ValueError(f"Asset not found: {candidate}")
    return path


def load_json(path: Path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def deep_merge(base: dict, override: dict) -> dict:
    out = dict(base)
    for key, value in override.items():
        out[key] = deep_merge(out[key], value) if isinstance(value, dict) and isinstance(out.get(key), dict) else value
    return out


def load_theme(name, root: Path) -> dict:
    base = load_json(SKILL_DIR / "themes" / "default.json")
    if not name or name == "default":
        return base
    path = SKILL_DIR / "themes" / f"{name}.json" if THEME_NAME.match(name) else inside(root, name)
    if not path.is_file():
        available = sorted(p.stem for p in (SKILL_DIR / "themes").glob("*.json"))
        raise ValueError(f"Theme not found: {name}. Available: {', '.join(available)} or a workspace .json path")
    return deep_merge(base, load_json(path))


def load_doc(params: dict, root: Path) -> dict:
    doc = dict(params)
    if params.get("contentFile"):
        data = load_json(inside(root, params["contentFile"]))
        doc = {**data, **{k: v for k, v in params.items() if k != "contentFile"}}
    if not doc.get("title"):
        raise ValueError("title is required (in params or contentFile)")
    blocks = doc.get("blocks") or []
    for index, block in enumerate(blocks):
        kind = block.get("type") if isinstance(block, dict) else None
        if kind not in BLOCK_TYPES:
            raise ValueError(f"blocks[{index}]: unknown type {kind!r}; allowed: {', '.join(sorted(BLOCK_TYPES))}")
        if kind == "table":
            rows = block.get("rows")
            if not rows or not all(isinstance(row, list) for row in rows) or not rows[0]:
                raise ValueError(f"blocks[{index}]: table needs rows = list of lists (first row is the header)")
    doc["blocks"] = blocks
    return doc


def segments(text):
    """Split inline markdown into (text, bold, italic, url) runs."""
    out = []
    for part in TOKEN.split(str(text if text is not None else "")):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            out.append((part[2:-2], True, False, None))
        elif part.startswith("[") and "](" in part and part.endswith(")"):
            label, url = part[1:-1].split("](", 1)
            out.append((label, False, False, url))
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            out.append((part[1:-1], False, True, None))
        else:
            out.append((part, False, False, None))
    return out


def to_html(text) -> str:
    parts = []
    for value, bold, italic, url in segments(text):
        piece = html.escape(value)
        if url:
            piece = f'<a href="{html.escape(url, quote=True)}">{piece}</a>'
        if bold:
            piece = f"<strong>{piece}</strong>"
        if italic:
            piece = f"<em>{piece}</em>"
        parts.append(piece)
    return "".join(parts)


def plain(text) -> str:
    return "".join(value for value, *_ in segments(text))
