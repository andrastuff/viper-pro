"""Entry of the studio sandbox. stdin/stdout carry one frame each: 4-byte big-endian header size, JSON header, file bytes.

in : {"files": [{"name", "bytes"}], "run": bool, "seconds": int, "look": {"file", "pages"} | null}
out: {"exitCode", "timedOut", "log", "problems", "skipped", "files": [{"name", "bytes"}], "preview": {"bytes", "shown"} | null}
The container is the boundary. The host trusts nothing in the reply and checks names, sizes and types again.
"""
import io
import json
import os
import re
import signal
import stat
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

WORK, OUT = Path("/work"), Path("/work/out")
TYPES = (".pdf", ".xlsx", ".pptx", ".docx", ".png", ".jpg")
MAX_FILE, MAX_FILES, MAX_LOG, MAX_PREVIEW = 20 * 1024 * 1024, 8, 6000, 145_000
OFFICE = (".xlsx", ".pptx", ".docx")
FORMULA = re.compile(r"<f(?:\s[^>]*)?>([^<]*)</f>")
REMOTE = re.compile(r"\b(WEBSERVICE|FILTERXML|IMPORTDATA|RTD|CALL|REGISTER\.ID)\s*\(|\|\s*'", re.I)


def receive(stream):
    size, = struct.unpack(">I", stream.read(4))
    header = json.loads(stream.read(size))
    for item in header["files"]:
        path = (WORK / item["name"]).resolve()
        if WORK not in path.parents:
            raise ValueError("bad input name")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(stream.read(item["bytes"]))
    return header


def limited(command, seconds):
    """Runs in its own process group with a log file of bounded size; the whole group is killed at the end."""
    log = Path("/tmp/log.txt")
    with open(log, "wb") as handle:
        child = subprocess.Popen(command, cwd=WORK, stdin=subprocess.DEVNULL, stdout=handle, stderr=subprocess.STDOUT, start_new_session=True)
        timed_out = False
        try:
            code = child.wait(timeout=seconds)
        except subprocess.TimeoutExpired:
            timed_out, code = True, 124
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.wait()
    with open(log, "rb") as handle:
        handle.seek(max(0, log.stat().st_size - 4 * MAX_LOG))
        text = handle.read().decode("utf-8", "replace")
    return code, timed_out, text if len(text) <= MAX_LOG else "[...]\n" + text[-MAX_LOG:]


def outputs():
    """Regular files with a known type only: links, folders and other types are named as skipped."""
    found, skipped = [], []
    for path in sorted(OUT.iterdir()) if OUT.is_dir() else []:
        info = path.lstat()
        good = stat.S_ISREG(info.st_mode) and path.suffix.lower() in TYPES and 0 < info.st_size <= MAX_FILE and len(found) < MAX_FILES
        (found if good else skipped).append(path)
    return found, [path.name for path in skipped]


def data_formulas():
    values = set()
    for path in (WORK / "data").glob("*.json"):
        for row in json.loads(path.read_text(encoding="utf-8"))["rows"]:
            values.update(cell[1:].strip() for cell in row if isinstance(cell, str) and cell.startswith("="))
    return values


def formula_problems(files):
    """Text from the database must stay text, and a workbook must not call out when somebody opens it."""
    from html import unescape
    problems, values = [], None
    for path in files:
        if path.suffix.lower() != ".xlsx":
            continue
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                if not name.startswith("xl/worksheets/sheet"):
                    continue
                for formula in map(unescape, FORMULA.findall(archive.read(name).decode("utf-8", "replace"))):
                    values = data_formulas() if values is None else values
                    if formula.strip() in values:
                        problems.append(f"{path.name}: database text became a formula; write it as text (studio.workbook does)")
                    elif REMOTE.search(formula):
                        problems.append(f"{path.name}: formula with an external call is not allowed")
    return list(dict.fromkeys(problems))[:5]


def pages_of(path):
    """(page count, function that renders page i at a given width)."""
    from PIL import Image
    if path.suffix.lower() in (".png", ".jpg"):
        return 1, lambda index, width: Image.open(path).convert("RGB")
    if path.suffix.lower() in OFFICE:
        subprocess.run(["soffice", "--headless", "--norestore", "-env:UserInstallation=file:///tmp/office", "--convert-to", "pdf",
                        "--outdir", "/tmp/preview", str(path)], capture_output=True, timeout=75, check=True)
        path = Path("/tmp/preview") / (path.stem + ".pdf")
    import pypdfium2
    document = pypdfium2.PdfDocument(str(path))
    return len(document), lambda index, width: document[index].render(scale=width / document[index].get_width()).to_pil().convert("RGB")


def chosen(files, look):
    if look:
        return [(path, look.get("pages") or [1]) for path in files if path.name == look["file"]]
    share = max(1, 6 // max(1, len(files)))
    return [(path, range(1, share + 1)) for path in files]


def sheet(images, width):
    from PIL import Image
    columns = 1 if len(images) == 1 else 2 if len(images) <= 4 else 3
    cell = (width - 12 * (columns + 1)) // columns
    images = [item.resize((cell, max(1, round(item.height * cell / item.width)))) for item in images]
    rows = [images[i:i + columns] for i in range(0, len(images), columns)]
    canvas = Image.new("RGB", (width, 12 + sum(max(item.height for item in row) + 12 for row in rows)), "#8a93a1")
    top = 12
    for row in rows:
        for column, item in enumerate(row):
            canvas.paste(item, (12 + column * (cell + 12), top))
        top += max(item.height for item in row) + 12
    return canvas


def small_jpeg(canvas):
    canvas.thumbnail((1600, 2400))
    while True:
        for quality in (82, 70, 58, 45):
            buffer = io.BytesIO()
            canvas.save(buffer, "JPEG", quality=quality, optimize=True)
            if buffer.tell() <= MAX_PREVIEW:
                return buffer.getvalue()
        canvas = canvas.resize((canvas.width * 4 // 5, canvas.height * 4 // 5))


def preview(files, look):
    images, shown = [], []
    for path, pages in chosen(files, look):
        try:
            count, render = pages_of(path)
            wanted = [page for page in pages if 1 <= page <= count][:6]
            images += [render(page - 1, 1500 if look else 900) for page in wanted]
            shown.append({"file": path.name, "pages": count, "shown": list(wanted)})
        except Exception as error:  # a preview problem must not hide a finished file
            shown.append({"file": path.name, "error": str(error)[:200]})
    return (small_jpeg(sheet(images, 1600)) if images else b""), shown


def send(stream, header, blobs):
    body = json.dumps(header).encode()
    stream.write(struct.pack(">I", len(body)) + body)
    for blob in blobs:
        stream.write(blob)
    stream.flush()


def main():
    reply = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    request = receive(sys.stdin.buffer)
    OUT.mkdir(exist_ok=True)
    code, timed_out, log = limited([sys.executable, "main.py"], request["seconds"]) if request["run"] else (0, False, "")
    files, skipped = outputs()
    problems = formula_problems(files) if request["run"] else []
    picture, shown = preview(files, request.get("look")) if code == 0 else (b"", [])
    contents = [path.read_bytes() for path in files] if request["run"] and code == 0 else []
    send(reply, {"exitCode": code, "timedOut": timed_out, "log": log, "problems": problems, "skipped": skipped, "shown": shown,
                 "files": [{"name": path.name, "bytes": len(blob)} for path, blob in zip(files, contents)], "preview": len(picture)}, [*contents, picture])


if __name__ == "__main__":
    main()
