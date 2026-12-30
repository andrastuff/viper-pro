"""Helpers for report code in the studio sandbox. Everything written to out/ is returned; nothing else leaves the container."""
import json
import subprocess
import tempfile
from pathlib import Path

WORK = Path("/work")
OUT = WORK / "out"
JS = Path("/opt/studio/js")
BRAND = {"primary": "#0b4ea2", "accent": "#f39200", "surface": "#f3f7fc", "border": "#c8d6ea", "ink": "#14243b", "muted": "#5b6b82"}


def raw(name):
    """{'columns': [...], 'rows': [[...]], 'truncated': bool} of one dataset."""
    with open(WORK / "data" / f"{name}.json", encoding="utf-8") as handle:
        return json.load(handle)


def load(name):
    """One dataset as a pandas DataFrame. Dates arrive as text; IDs keep their leading zeros."""
    import pandas as pd
    data = raw(name)
    return pd.DataFrame(data["rows"], columns=data["columns"])


def number(value, decimals=0):
    """1234567.8 -> '1.234.568' (Indonesian separators)."""
    if value is None or value != value:
        return "-"
    return f"{value:,.{decimals}f}".translate(str.maketrans(",.", ".,"))


def rupiah(value, short=False):
    """'Rp 1.250.000', or 'Rp 1,3 M' with short=True (rb, jt, M, T)."""
    if value is None or value != value:
        return "-"
    sign, size = ("-" if value < 0 else ""), abs(value)
    if short:
        for limit, unit in ((1e12, "T"), (1e9, "M"), (1e6, "jt"), (1e3, "rb")):
            if size >= limit:
                return f"{sign}Rp {number(size / limit, 1)} {unit}"
    return f"{sign}Rp {number(size)}"


def target(name):
    if Path(name).name != name:
        raise ValueError("Give a plain file name; files always go to out/")
    OUT.mkdir(exist_ok=True)
    return OUT / name


def _browser(arguments, html):
    source = Path(html) if len(str(html)) < 200 and str(html).endswith(".html") else None
    if source is None:
        with tempfile.NamedTemporaryFile("w", suffix=".html", dir=WORK, delete=False, encoding="utf-8") as handle:
            handle.write(html)
        source = Path(handle.name)
    with tempfile.TemporaryDirectory(prefix="chromium-") as profile:
        # Chromium's own sandbox needs user namespaces; the container is the sandbox here.
        command = ["chromium", "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
                   "--disable-extensions", "--allow-file-access-from-files", "--virtual-time-budget=8000", "--hide-scrollbars",
                   f"--user-data-dir={profile}", *arguments, source.resolve().as_uri()]
        return subprocess.run(command, capture_output=True, text=True, timeout=90)


def _made(path, result):
    if not path.is_file() or not path.stat().st_size:
        raise RuntimeError(f"Chromium made no file: {result.stderr[-600:]}")
    return str(path)


def pdf(html, name):
    """Print HTML (text or a .html file) to out/<name>. Page size and margins come from CSS: @page { size: A4 landscape; margin: 0 }."""
    path = target(name)
    return _made(path, _browser(["--no-pdf-header-footer", f"--print-to-pdf={path}"], html))


def image(html, name, width=1600, height=900, scale=2):
    """Screenshot HTML to a PNG in out/<name>."""
    path = target(name)
    return _made(path, _browser([f"--window-size={width},{height}", f"--force-device-scale-factor={scale}", f"--screenshot={path}"], html))


def workbook(name):
    """XlsxWriter workbook where database text can never turn into a formula or link. Use worksheet.write_formula for real formulas."""
    import xlsxwriter
    return xlsxwriter.Workbook(str(target(name)), {"strings_to_formulas": False, "strings_to_urls": False, "nan_inf_to_errors": True})
