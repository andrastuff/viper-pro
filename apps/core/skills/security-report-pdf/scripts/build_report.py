#!/usr/bin/env python3
"""Standard security report PDF (cover + auto table of contents + header/footer + numbered chapters).

Input: JSON file (see references/example.json). Output: PDF. Needs only reportlab.
  python build_report.py --data report.json --out Laporan.pdf

Design rules enforced here (so every report looks the same):
  * cover page, "Daftar Isi" with page numbers + PDF bookmarks, header/footer on every body page
  * chapters are numbered by the author ("1. ...") and use H1; sub headings use H2
  * a chapter whose title contains "Keterbatasan" or "Limitations" is REQUIRED (honest scope)
  * secrets must never be in the data; the script refuses obvious secret patterns (names the kind and JSON path)
"""
import argparse, json, os, re, sys
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import cm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, Table,
                                TableStyle, PageBreak, KeepTogether, NextPageTemplate)
from reportlab.platypus.tableofcontents import TableOfContents
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily

F, FB, FM = "Helvetica", "Helvetica-Bold", "Courier"


def _fonts():
    global F, FB, FM
    for d in (r"C:\Windows\Fonts", "/usr/share/fonts/truetype/msttcorefonts", "/usr/share/fonts/truetype/liberation",
              "/Library/Fonts", "/System/Library/Fonts/Supplemental"):
        for reg, bold, fam in (("arial.ttf", "arialbd.ttf", "Arial"), ("Arial.ttf", "Arial Bold.ttf", "Arial"),
                               ("LiberationSans-Regular.ttf", "LiberationSans-Bold.ttf", "LibSans")):
            r, b = os.path.join(d, reg), os.path.join(d, bold)
            if os.path.exists(r) and os.path.exists(b):
                pdfmetrics.registerFont(TTFont(fam, r)); pdfmetrics.registerFont(TTFont(fam + "-Bold", b))
                registerFontFamily(fam, normal=fam, bold=fam + "-Bold", italic=fam, boldItalic=fam + "-Bold")
                F, FB = fam, fam + "-Bold"
                break
        else:
            continue
        break
    for d, n in ((r"C:\Windows\Fonts", "consola.ttf"), ("/usr/share/fonts/truetype/liberation", "LiberationMono-Regular.ttf")):
        p = os.path.join(d, n)
        if os.path.exists(p):
            pdfmetrics.registerFont(TTFont("Mono", p)); FM = "Mono"; break


_fonts()
NAVY = colors.HexColor("#0B2545"); TEAL = colors.HexColor("#13315C"); GREY = colors.HexColor("#F2F4F7")
GREEN = colors.HexColor("#2E7D32"); AMBER = colors.HexColor("#E65100"); RED = colors.HexColor("#B00020")
TONES = {"red": RED, "amber": AMBER, "green": GREEN}
SEV = {"KRITIS": "#B00020", "TINGGI": "#E65100", "SEDANG": "#B7791F", "RENDAH": "#2E7D32"}

ss = getSampleStyleSheet()
B = ParagraphStyle("B", parent=ss["BodyText"], fontName=F, fontSize=9.5, leading=13.5, spaceAfter=4)
SM = ParagraphStyle("SM", parent=B, fontSize=8.5, leading=11.5, spaceAfter=0)
SMW = ParagraphStyle("SMW", parent=SM, textColor=colors.white, fontName=FB)
H1 = ParagraphStyle("H1", parent=B, fontName=FB, fontSize=16, leading=20, textColor=NAVY, spaceBefore=6, spaceAfter=8)
H2 = ParagraphStyle("H2", parent=B, fontName=FB, fontSize=11.5, leading=15, textColor=TEAL, spaceBefore=8, spaceAfter=3)
BUL = ParagraphStyle("BUL", parent=B, leftIndent=12, bulletIndent=2)
CODE = ParagraphStyle("CODE", parent=SM, fontName=FM, fontSize=8, leading=10.5, backColor=GREY, borderPadding=5, spaceAfter=8, spaceBefore=2)

MARGIN = 2 * cm  # page margin on every side; check_report.py reads the same value (PAGE_MARGIN_PT)
# (kind, pattern). Masked or placeholder values ("***", "<...>", "${VAR}") are allowed.
SECRET_PATTERNS = [
    ("PEM block", re.compile(r"-----BEGIN [A-Z0-9 ]+-----")),
    ("AWS key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})")),
    ("API key sk-", re.compile(r"\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}")),
    ("Slack token", re.compile(r"\bxox[abposr]-[A-Za-z0-9-]{10,}")),
    ("JWT", re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*")),
    ("URL credentials", re.compile(r"\b[a-z][a-z0-9+.-]*://[^/\s:@]*:(?![*<$\[])[^/\s@]{3,}@", re.I)),
    ("bearer token", re.compile(r"\bbearer\s+(?![*<$])[A-Za-z0-9._~+/=-]{12,}", re.I)),
    # name = value, name: value, "name": "value" (JSON), also DB_PASSWORD=..., --password=...
    (None, re.compile(r"(password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\w*[\"']?\s*[:=]\s*[\"']?(?![*<$])[^\s\"'<*,;]{6,}", re.I)),
]


def find_secret(node, where="data"):
    """Return (kind, json path) of the first secret-looking string, never the value itself."""
    if isinstance(node, dict):
        items = [(k, where) for k in node] + [(v, "%s.%s" % (where, k)) for k, v in node.items()]
        # A data key named like a secret ({"password": "x"}) is checked as "password=x".
        items += [("%s=%s" % (k, v), "%s.%s" % (where, k)) for k, v in node.items() if isinstance(v, str)]
    elif isinstance(node, list):
        items = [(v, "%s[%d]" % (where, i)) for i, v in enumerate(node)]
    else:
        items = []
        for kind, rx in SECRET_PATTERNS if isinstance(node, str) else []:
            m = rx.search(node)
            if m: return (kind or m.group(1).lower()), where
    for child, path in items:
        hit = find_secret(child, path)
        if hit: return hit
    return None


def esc(t):
    """Allow <b>, <i>, <br/>, <font>; escape bare ampersands."""
    return re.sub(r"&(?!amp;|lt;|gt;|nbsp;|#\d+;)", "&amp;", str(t))


def P(t, s=B): return Paragraph(esc(t), s)


class Doc(BaseDocTemplate):
    def afterFlowable(self, f):
        if isinstance(f, Paragraph) and f.style.name in ("H1", "H2"):
            lvl = 0 if f.style.name == "H1" else 1
            key = "k%d" % id(f)
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(f.getPlainText(), key, lvl, closed=False)
            self.notify("TOCEntry", (lvl, f.getPlainText(), self.page, key))


def table(data, widths, head=True):
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0)
    st = [("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#C9D1DB")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
          ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
          ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]
    if head: st.append(("BACKGROUND", (0, 0), (-1, 0), NAVY))
    for r in range(2, len(data), 2): st.append(("BACKGROUND", (0, r), (-1, r), GREY))
    t.setStyle(TableStyle(st)); return t


def rows(head, body, widths):
    d = [[P("<b>%s</b>" % h, SMW) for h in head]] + [[P(c, SM) for c in r] for r in body]
    return table(d, [w * cm for w in widths])


def sev(s):
    s = s.upper(); return '<font color="%s"><b>%s</b></font>' % (SEV.get(s, "#333333"), s)


def box(text, tone):
    t = Table([[P(text, SM)]], colWidths=[17 * cm])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F7F9FC")),
                           ("LINEBEFORE", (0, 0), (0, -1), 3, TONES.get(tone, AMBER)),
                           ("LEFTPADDING", (0, 0), (-1, -1), 8), ("TOPPADDING", (0, 0), (-1, -1), 5),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]))
    return t


def render_block(b):
    k = b["type"]
    if k == "p": return [P(b["text"])]
    if k == "h2": return [P(b["text"], H2)]
    if k == "bullets": return [Paragraph(esc(i), BUL, bulletText="\u2022") for i in b["items"]]
    if k == "spacer": return [Spacer(1, b.get("h", 6))]
    if k == "box": return [box(b["text"], b.get("tone", "amber")), Spacer(1, 4)]
    if k == "code": return [KeepTogether([Paragraph(esc(b["text"]).replace("\n", "<br/>").replace(" ", "&nbsp;"), CODE)])]
    if k == "table":
        w = b.get("widths") or [17.0 / len(b["head"])] * len(b["head"])
        return [rows(b["head"], b["rows"], w), Spacer(1, 6)]
    if k == "severity_summary":
        return [rows(["Tingkat", "Jumlah", "Ringkasan"], [[sev(r[0]), r[1], r[2]] for r in b["rows"]], [2.4, 1.8, 12.8]), Spacer(1, 6)]
    if k == "findings":
        d = [[P("<b>%s</b>" % h, SMW) for h in ("#", "Tingkat", "Bukti", "Risiko jika dibiarkan", "Saran")]]
        for f in b["items"]:
            d.append([P(f["id"], SM), P(sev(f["severity"]), SM), P(f["evidence"], SM), P(f["impact"], SM), P(f["fix"], SM)])
        return [table(d, [0.7 * cm, 1.8 * cm, 5.6 * cm, 4.4 * cm, 4.5 * cm]), Spacer(1, 6)]
    raise ValueError("unknown block type: %s" % k)


def _cover_p(text, style, width):
    p = Paragraph(esc(text), style)
    _, height = p.wrap(width, 8 * cm)
    return p, height


def _draw_cover(c, D, title, accent):
    c.saveState()
    w, h = A4
    c.setFillColor(NAVY); c.rect(0, 0, w, h, fill=1, stroke=0)
    c.setFillColor(accent); c.rect(2 * cm, h - 9.2 * cm, 1.2 * cm, 0.25 * cm, fill=1, stroke=0)
    c_title = ParagraphStyle("CT", parent=H1, fontName=FB, fontSize=24, leading=28, textColor=colors.white, spaceBefore=0, spaceAfter=0)
    c_sub = ParagraphStyle("CS", parent=B, fontName=F, fontSize=14, leading=18, textColor=colors.white, spaceBefore=0, spaceAfter=0)
    c_meta = ParagraphStyle("CM", parent=B, fontName=F, fontSize=11, leading=14, textColor=colors.white, spaceBefore=0, spaceAfter=0)
    c_note = ParagraphStyle("CN", parent=SM, fontName=F, fontSize=8, leading=10.5, textColor=colors.HexColor("#9FB3C8"), spaceBefore=0, spaceAfter=0)
    tp, _ = _cover_p(title, c_title, w - 4 * cm)
    tp.drawOn(c, 2 * cm, h - 8.2 * cm)
    y = h - 9.9 * cm
    for text in (D.get("subtitle", ""), D.get("subtitle2", "")):
        if not text: continue
        sp, sh = _cover_p(text, c_sub, w - 4 * cm)
        sp.drawOn(c, 2 * cm, y - sh)
        y -= sh + 0.2 * cm
    y = min(h - 13.6 * cm, y - 0.8 * cm)
    for k, v in D.get("meta", []):
        pk, kh = _cover_p(k, c_meta, 3.1 * cm)
        pv, vh = _cover_p(": " + str(v), c_meta, w - 7.3 * cm)
        pk.drawOn(c, 2 * cm, y - kh)
        pv.drawOn(c, 5.2 * cm, y - vh)
        y -= max(kh, vh) + 0.22 * cm
    note_txt = D.get("cover_note", "Dokumen ini berisi informasi sensitif tentang infrastruktur. Tidak memuat password, token, atau secret.")
    np, _ = _cover_p(note_txt, c_note, w - 4 * cm)
    np.drawOn(c, 2 * cm, 2 * cm)
    c.restoreState()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True); ap.add_argument("--out", required=True)
    a = ap.parse_args()
    with open(a.data, encoding="utf-8-sig") as f:
        D = json.load(f)
    hit = find_secret(D)
    if hit:
        # Name only the kind and the JSON path: echoing the match would leak (the start of) the value itself.
        print("REFUSED: data looks like it contains a secret (%s) at %s. Remove it; reports list names/locations only." % hit); return 2
    secs = D["sections"]
    if not any(re.search(r"keterbatasan|limitations", s["title"], re.I) for s in secs):
        print("REFUSED: a 'Cakupan dan Keterbatasan' chapter is required (state what was NOT checked)."); return 2
    accent = TONES.get(D.get("accent", "green"), GREEN)
    title = D["title"]; header = D.get("header", title); cls = D.get("classification", "INTERNAL")

    def cover(c, d):
        _draw_cover(c, D, title, accent)

    def page(c, d):
        c.saveState(); w, h = A4
        c.setFillColor(NAVY); c.rect(0, h - 1.2 * cm, w, 1.2 * cm, fill=1, stroke=0)
        c.setFillColor(colors.white); c.setFont(FB, 9); c.drawString(2 * cm, h - 0.8 * cm, header)
        c.setFont(F, 8); c.drawRightString(w - 2 * cm, h - 0.8 * cm, cls)
        c.setFillColor(colors.grey); c.drawString(2 * cm, 1.1 * cm, D.get("author", "Viper Pro"))
        c.drawRightString(w - 2 * cm, 1.1 * cm, "Halaman %d" % d.page); c.restoreState()

    doc = Doc(a.out, pagesize=A4, leftMargin=MARGIN, rightMargin=MARGIN, topMargin=MARGIN, bottomMargin=MARGIN,
              title=title, author=D.get("author", "Viper Pro"))
    fr = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="f")
    doc.addPageTemplates([PageTemplate("cover", [fr], onPage=cover), PageTemplate("body", [fr], onPage=page)])
    st = [NextPageTemplate("body"), PageBreak(), P("Daftar Isi", ParagraphStyle("TT", parent=H1))]
    toc = TableOfContents()
    toc.levelStyles = [ParagraphStyle("t0", fontName=FB, fontSize=10.5, leading=17, leftIndent=0),
                       ParagraphStyle("t1", fontName=F, fontSize=9.5, leading=13.5, leftIndent=14)]
    st += [toc, PageBreak()]
    for s in secs:
        st.append(P(s["title"], H1))
        for b in s["blocks"]: st += render_block(b)
    doc.multiBuild(st)
    print("OK", a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
