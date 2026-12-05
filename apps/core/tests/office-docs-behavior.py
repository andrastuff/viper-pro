import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image
from docx import Document
from pptx import Presentation

SKILL = Path(__file__).resolve().parent.parent / "skills" / "office-docs"
sys.path.insert(0, str(SKILL / "scripts"))
from docmodel import load_doc, load_theme
from docs import render, verify
from render_office import render_docx, render_pptx


class OfficeDocsBehavior(unittest.TestCase):
    def test_invalid_table_and_dense_table_warning(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with self.assertRaisesRegex(ValueError, "table needs rows"):
                load_doc({"title": "Invalid", "blocks": [{"type": "table", "rows": [[]]}]}, root)
            doc = {"title": "Dense", "blocks": [{"type": "table", "rows": [["A"], ["x" * 101]]}]}
            result = render_pptx(doc, load_theme(None, root), root, root / "dense.pptx")
            self.assertTrue(result["warnings"])

    def test_all_visuals_rows_and_continued_text_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            Image.new("RGB", (1800, 200), "blue").save(root / "wide.png")
            Image.new("RGB", (200, 1800), "red").save(root / "tall.png")
            rows = [["Name", "Value"]] + [[f"row-{i}", str(i)] for i in range(1, 19)]
            doc = {"title": "Report", "blocks": [
                {"type": "heading", "level": 2, "text": "Details"},
                {"type": "paragraph", "text": "long text " * 100 + "ENDMARKER"},
                {"type": "table", "rows": rows, "caption": "Table caption"},
                {"type": "image", "path": "wide.png", "caption": "Wide"},
                {"type": "image", "path": "tall.png", "caption": "Tall"},
                {"type": "callout", "label": "Notice:", "text": "Verify values"},
            ]}
            theme = load_theme(None, root)
            pptx = root / "output.pptx"
            render_pptx(doc, theme, root, pptx)
            deck = Presentation(pptx)
            text = []
            pictures = []
            for slide in deck.slides:
                for shape in slide.shapes:
                    if shape.has_text_frame:
                        text.append(shape.text)
                    if shape.has_table:
                        text.extend(cell.text for row in shape.table.rows for cell in row.cells)
                    if shape.shape_type == 13:
                        pictures.append(shape)
                        self.assertGreaterEqual(shape.left, 0)
                        self.assertGreaterEqual(shape.top, 0)
                        self.assertLessEqual(shape.left + shape.width, deck.slide_width)
                        self.assertLessEqual(shape.top + shape.height, deck.slide_height)
            self.assertEqual(len(pictures), 2)
            self.assertIn("ENDMARKER", " ".join(text))
            for i in range(1, 19):
                self.assertIn(f"row-{i}", text)
            self.assertGreaterEqual(text.count("Name"), 3)
            self.assertIn("Notice: Verify values", text)

            docx = root / "output.docx"
            render_docx(doc, theme, root, docx)
            document = Document(docx)
            self.assertEqual(len(document.tables[0].rows), 19)
            self.assertIn("tblHeader", document.tables[0].rows[0]._tr.xml)
            paragraphs = [paragraph.text for paragraph in document.paragraphs]
            self.assertIn("Table caption", paragraphs)
            self.assertIn("Notice: Verify values", paragraphs)
            self.assertEqual(len(document.inline_shapes), 2)
            section = document.sections[-1]
            for image in document.inline_shapes:
                self.assertLessEqual(image.width, section.page_width - section.left_margin - section.right_margin)
                self.assertLessEqual(image.height, section.page_height - section.top_margin - section.bottom_margin)

    def test_html_artifact_survives_pdf_generation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            doc = {"title": "Report", "blocks": [{"type": "paragraph", "text": "Contents"}]}
            theme = load_theme(None, root)
            html = root / "report.html"
            pdf = root / "report.pdf"
            render("html", doc, theme, root, html)
            with patch("render_html.print_pdf", side_effect=lambda source, target, browser: target.write_bytes(b"%PDF-test")):
                render("pdf", doc, theme, root, pdf)
            self.assertTrue(html.exists())
            self.assertIn("Contents", html.read_text(encoding="utf-8"))
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["report.html", "report.pdf"])


if __name__ == "__main__":
    unittest.main()
