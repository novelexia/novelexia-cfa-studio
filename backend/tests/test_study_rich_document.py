"""Pure report validators run without the geometry/database dependencies of the API.

Load the actual declared validator classes/functions from studies.py, so this test also
runs in the lightweight Site build environment. API ownership/revision tests stay in
test_studies.py.
"""
import ast
import json
from pathlib import Path
import re
from typing import Annotated, Any, Literal
import unittest

from pydantic import BaseModel, ConfigDict, Field, model_validator


_path = Path(__file__).parents[1] / "studies.py"
_units = {"Input", "_validate_report_attributes", "_validate_report_node", "ReportConflict", "ReportDocument", "_report_text", "_report_prose"}
_tree = ast.parse(_path.read_text())
_module = ast.Module(body=[node for node in _tree.body if getattr(node, "name", None) in _units], type_ignores=[])
exec(compile(_module, str(_path), "exec"), globals())


def paragraph(value, source="chapter/VDI/prose", section="VDI"):
    return {"type": "paragraph", "attrs": {"sourceId": source, "sectionId": section, "textAlign": None},
            "content": [{"type": "text", "text": value}]}


def report(*nodes):
    document = {"type": "doc", "content": list(nodes)}
    return {"version": 1, "origin": "linked", "content": document, "baseline": document, "conflicts": []}


class RichDocumentValidation(unittest.TestCase):
    def test_selected_font_and_size_are_preserved_and_unsafe_styles_rejected(self):
        value = report({"type": "paragraph", "content": [{"type": "text", "text": "Texte", "marks": [
            {"type": "textStyle", "attrs": {"fontFamily": "Times New Roman", "fontSize": 12.5}}
        ]}]})
        self.assertEqual(ReportDocument.model_validate(value).model_dump(), value)
        for attrs in [{"fontFamily": "url(https://example.org/font)"}, {"fontSize": "14pt"},
                      {"fontSize": True}, {"fontSize": 7}, {"fontSize": 37}, {"fontSize": 12.25}, {"fontSize": float("nan")},
                      {"fontFamily": "Arial", "style": "position:fixed"}]:
            invalid = report({"type": "paragraph", "content": [{"type": "text", "text": "Texte", "marks": [{"type": "textStyle", "attrs": attrs}]}]})
            with self.subTest(attrs=attrs), self.assertRaises(ValueError):
                ReportDocument.model_validate(invalid)

    def test_sparse_editor_json_and_layout_are_preserved(self):
        table = {"type": "table", "attrs": {"sourceId": "chapter/VDI/table/0", "sectionId": "VDI"}, "content": [
            {"type": "tableRow", "content": [
                {"type": "tableHeader", "attrs": {"colspan": 2, "rowspan": 1, "colwidth": [200, 150]},
                 "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Matériel", "marks": [{"type": "bold"}]}]}]}
            ]}
        ]}
        image = {"type": "image", "attrs": {"src": "images/photo.png", "alt": "Baie installée", "widthPercent": 60,
                                             "align": "right", "sheetId": None}}
        value = report(paragraph("Rédaction modifiée"), table, image)
        self.assertEqual(ReportDocument.model_validate(value).model_dump(), value)

    def test_conflict_retains_current_and_source_values(self):
        local, source = paragraph("32 prises"), paragraph("34 prises")
        value = report(local)
        value["conflicts"] = [{"id": "chapter/VDI/prose", "label": "Réseau", "sectionId": "VDI", "local": local, "source": source}]
        restored = ReportDocument.model_validate(value).model_dump()
        self.assertEqual(restored["conflicts"][0]["local"], local)
        self.assertEqual(restored["conflicts"][0]["source"], source)
        value["conflicts"].append(value["conflicts"][0])
        with self.assertRaises(ValueError):
            ReportDocument.model_validate(value)

    def test_invalid_shapes_versions_and_nonfinite_attributes_are_rejected(self):
        cases = []
        cases.append({**report(), "version": 2})
        cases.append({**report(), "content": {"type": "paragraph"}})
        cases.append(report({"type": "text", "text": 45}))
        cases.append(report({"type": "paragraph", "content": "not a node array"}))
        cases.append(report({"type": "paragraph", "html": "<script>bad</script>"}))
        cases.append(report({"type": "paragraph", "attrs": {"widthPercent": float("inf")}}))
        cases.append(report({"type": "image", "attrs": {"src": {"invalid": "object"}}}))
        cases.append(report({"type": "image", "attrs": {"src": "https://example.org/photo.png"}}))
        cases.append(report({"type": "tableCell", "attrs": {"colspan": "2"}}))
        cases.append(report({"type": "reportBlock", "attrs": {"kind": "cfa-schema", "body": []}}))
        cases.append(report({"type": "text", "text": "test", "marks": [{"type": "link", "attrs": {"href": "javascript:alert(1)"}}]}))
        cases.append(report({"type": "text", "text": "test", "marks": [{"type": "bold", "text": "unexpected"}]}))
        for value in cases:
            with self.subTest(value=value), self.assertRaises(ValueError):
                ReportDocument.model_validate(value)

    def test_size_and_depth_are_bounded(self):
        with self.assertRaises(ValueError):
            ReportDocument.model_validate(report(paragraph("x" * 800_000)))
        node = {"type": "paragraph"}
        for _ in range(66):
            node = {"type": "blockquote", "content": [node]}
        with self.assertRaises(ValueError):
            ReportDocument.model_validate(report(node))

    def test_review_uses_current_prose_without_questions_tables_or_other_sections(self):
        content = report(
            paragraph("Texte actuellement édité"),
            paragraph("Suite manuelle", None),
            paragraph("Réponse privée", "chapter/VDI/question/reserve"),
            paragraph("Un autre lot", "chapter/SSI/prose", "SSI"),
            {"type": "table", "attrs": {"sectionId": "VDI"}, "content": [
                {"type": "tableRow", "content": [{"type": "tableCell", "content": [paragraph("Valeur technique")]}]}
            ]},
        )["content"]
        self.assertEqual(_report_prose(content, "VDI"), "Texte actuellement édité\n\nSuite manuelle")
        self.assertEqual(_report_prose(content, "SSI"), "Un autre lot")

    def test_selection_text_matches_the_frontend_projection(self):
        content = {"type": "doc", "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": "Avant"}, {"type": "hardBreak"}, {"type": "text", "text": "Après"}]},
            {"type": "bulletList", "content": [{"type": "listItem", "content": [paragraph("Un")]}, {"type": "listItem", "content": [paragraph("Deux")]}]},
            {"type": "image", "attrs": {"alt": "Photo"}},
            {"type": "reportBlock", "attrs": {"body": "Schéma"}},
        ]}
        self.assertEqual(_report_text(content), "Avant\nAprès\nUn\nDeux\nPhoto\nSchéma")


if __name__ == "__main__":
    unittest.main()
