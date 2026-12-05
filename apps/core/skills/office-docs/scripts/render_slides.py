"""PPTX rendering with bounded layouts and continuation slides for all input blocks."""
import textwrap

from docmodel import plain, resolve_asset


def sections_of(doc):
    sections, current = [], None
    for block in doc["blocks"]:
        if block["type"] == "heading" and int(block.get("level", 2)) <= 2:
            current = {"title": block.get("text", ""), "blocks": []}
            sections.append(current)
        elif block["type"] == "pagebreak":
            current = None
        else:
            if current is None:
                current = {"title": doc["title"], "blocks": []}
                sections.append(current)
            current["blocks"].append(block)
    return sections


def block_lines(block):
    kind = block["type"]
    if kind in ("bullets", "numbered", "sources"):
        return [(f"{index}. " if kind in ("numbered", "sources") else "• ") + plain(item)
                for index, item in enumerate(block.get("items", []), 1)]
    if kind == "kpis":
        return [f"{plain(item.get('value'))}  {plain(item.get('label'))}" for item in block.get("items", [])]
    prefix = f"{plain(block['label'])} " if kind == "callout" and block.get("label") else ""
    return [prefix + plain(block.get("text", ""))]


def render_pptx(doc, theme, root, out):
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Inches, Pt

    template = theme["office"].get("pptxTemplate")
    deck = Presentation(str(resolve_asset(template, root))) if template else Presentation()
    if not template:
        deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
    width, height = deck.slide_width, deck.slide_height
    font = theme["fonts"]["office"]
    primary = RGBColor.from_string(theme["colors"]["primary"].lstrip("#"))
    accent = RGBColor.from_string(theme["colors"]["accent"].lstrip("#"))

    def slide_with_title(title):
        # A custom template may not have the standard title-only layout or a title placeholder.
        layout = deck.slide_layouts[5] if len(deck.slide_layouts) > 5 else deck.slide_layouts[0]
        slide = deck.slides.add_slide(layout)
        shape = slide.shapes.title or slide.shapes.add_textbox(Inches(.6), Inches(.25), width - Inches(1.2), Inches(.8))
        shape.text = plain(title)
        for paragraph in shape.text_frame.paragraphs:
            for run in paragraph.runs:
                run.font.color.rgb, run.font.name, run.font.bold, run.font.size = primary, font, True, Pt(28)
        bar = slide.shapes.add_shape(1, 0, height - Inches(.12), width, Inches(.12))
        bar.fill.solid()
        bar.fill.fore_color.rgb = accent
        bar.line.fill.background()
        return slide

    def text_slide(title, lines):
        slide = slide_with_title(title)
        box = slide.shapes.add_textbox(Inches(.7), Inches(1.5), width - Inches(1.4), height - Inches(2.1))
        box.text_frame.word_wrap = True
        for index, line in enumerate(lines):
            paragraph = box.text_frame.paragraphs[0] if index == 0 else box.text_frame.add_paragraph()
            paragraph.text = line
            paragraph.space_after = Pt(7)
            for run in paragraph.runs:
                run.font.name, run.font.size = font, Pt(18)

    def table_slide(title, rows):
        slide = slide_with_title(title)
        cols = max(len(row) for row in rows)
        table = slide.shapes.add_table(len(rows), cols, Inches(.6), Inches(1.5), width - Inches(1.2),
                                       height - Inches(2.1)).table
        for row_index, row in enumerate(rows):
            for column in range(cols):
                cell = table.cell(row_index, column)
                cell.text = plain(row[column]) if column < len(row) else ""
                cell.text_frame.word_wrap = True
                for paragraph in cell.text_frame.paragraphs:
                    for run in paragraph.runs:
                        run.font.name, run.font.size = font, Pt(12)
                        if row_index == 0:
                            run.font.bold, run.font.color.rgb = True, RGBColor(255, 255, 255)
                if row_index == 0:
                    cell.fill.solid()
                    cell.fill.fore_color.rgb = primary

    def image_slide(title, block):
        from PIL import Image
        slide = slide_with_title(title)
        path = resolve_asset(block["path"], root)
        with Image.open(path) as image:
            image_width, image_height = image.size
        max_width, max_height = width - Inches(1.2), height - Inches(2.4)
        scale = min(max_width / image_width, max_height / image_height)
        actual_width, actual_height = max(1, int(image_width * scale)), max(1, int(image_height * scale))
        slide.shapes.add_picture(str(path), int((width - actual_width) / 2), Inches(1.4),
                                 width=actual_width, height=actual_height)
        if block.get("caption"):
            caption = slide.shapes.add_textbox(Inches(.6), height - Inches(.85), max_width, Inches(.4))
            caption.text = plain(block["caption"])

    text_slide(doc["title"], [plain(x) for x in (doc.get("subtitle"), doc.get("meta"), doc.get("disclaimer")) if x])
    warnings = []
    for section in sections_of(doc):
        if len(plain(section["title"])) > 80:
            warnings.append("A slide title is long; inspect for overflow.")
        pending = []
        def flush():
            while pending:
                text_slide(section["title"], pending[:10])
                del pending[:10]
        for block in section["blocks"]:
            if block["type"] in ("image", "table"):
                flush()
                if block["type"] == "image":
                    image_slide(section["title"], block)
                else:
                    rows = block["rows"]
                    if max(len(row) for row in rows) > 6 or any(len(plain(cell)) > 100 for row in rows for cell in row):
                        warnings.append("A table is wide or contains long cells; inspect for overflow.")
                    for start in range(1, max(len(rows), 2), 8):
                        table_slide(section["title"], [rows[0], *rows[start:start + 8]])
            else:
                for line in block_lines(block):
                    pending.extend(textwrap.wrap(line, width=78, replace_whitespace=False, drop_whitespace=False) or [""])
        flush()
    deck.save(str(out))
    return {"slides": len(deck.slides), "warnings": list(dict.fromkeys(warnings))}
