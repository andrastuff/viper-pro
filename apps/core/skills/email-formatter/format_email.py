import json, os, sys, html

def clean(s):
    return " ".join(str(s).split())

def build(d):
    greet = d.get("greeting") or "Halo,"
    closing = d.get("closing") or "Salam,"
    sig = d.get("signature") or {}
    out = [greet, ""]
    for sec in d.get("sections", []):
        if sec.get("heading"):
            out.append(clean(sec["heading"]))
        for p in sec.get("paragraphs", []):
            out.append(clean(p))
            if not sec.get("bullets"):
                out.append("")
        for b in sec.get("bullets", []):
            out.append("\u2022 " + clean(b))
        if sec.get("bullets"):
            out.append("")
        elif not sec.get("paragraphs"):
            out.append("")
    while out and out[-1] == "":
        out.pop()
    out += ["", closing]
    lines = [clean(l) for l in [sig.get("name"), sig.get("title"), sig.get("company"),
                                sig.get("contact"), sig.get("note")] if l]
    if lines:
        out += ["", "--"] + lines
    text = "\n".join(out)
    e = html.escape
    h = ['<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">', f"<p>{e(greet)}</p>"]
    for sec in d.get("sections", []):
        if sec.get("heading"):
            h.append(f"<p><b>{e(clean(sec['heading']))}</b></p>")
        for p in sec.get("paragraphs", []):
            h.append(f"<p>{e(clean(p))}</p>")
        if sec.get("bullets"):
            h.append("<ul>" + "".join(f"<li>{e(clean(b))}</li>" for b in sec["bullets"]) + "</ul>")
    h.append(f"<p>{e(closing)}</p>")
    if lines:
        h.append('<p style="color:#555">--<br>' + "<br>".join(e(l) for l in lines) + "</p>")
    h.append("</div>")
    return text, "\n".join(h)

def load():
    for key in ("VIPER_SKILL_PARAMS", "VIPER_TEST_INPUT"):
        raw = os.environ.get(key, "").strip()
        if raw and raw != "{}":
            return json.loads(raw)
    return {}

if __name__ == "__main__":
    data = load()
    text, htm = build(data)
    print(json.dumps({"status": "success", "subject": data.get("subject", ""), "body": text, "html": htm}, ensure_ascii=False))
