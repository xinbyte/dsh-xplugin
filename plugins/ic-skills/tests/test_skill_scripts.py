"""Unit tests for Phase 6 skill scripts (axi_static_check, bytefield_check, lint_excerpts)."""

import importlib.util
import tempfile
import unittest
from dataclasses import asdict
from pathlib import Path

from engine import diag_parser

ROOT = Path(__file__).resolve().parent.parent


def _load(rel_path: str, name: str):
    path = ROOT / rel_path
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


axi_static_check = _load("skills/fe-bus-protocol/scripts/axi_static_check.py", "axi_static_check")
bytefield_check = _load("skills/fe-diagram-wave/scripts/bytefield_check.py", "bytefield_check")
lint_excerpts = _load("skills/fe-lint-gate/scripts/lint_excerpts.py", "lint_excerpts")


class TestSkillScripts(unittest.TestCase):
    def test_axi_static_check_catches_defects_and_passes_skid_buf(self) -> None:
        bad_sv = """
        module bad_axi (input logic clk, input logic rst_n, input logic awlen, input logic wvalid, input logic s_valid, input logic m_ready, output logic m_valid);
          logic my_valid_q;
          assign m_valid = s_valid & m_ready;
          always_ff @(posedge clk or negedge rst_n) begin
            if (!rst_n) begin
              // intentionally forgot my_valid_q <= 1'b0;
            end else begin
              my_valid_q <= s_valid;
            end
          end
        endmodule
        """
        findings = axi_static_check.scan_axi_text(bad_sv, "bad_axi.sv")
        rules = {f["rule"] for f in findings}
        self.assertIn("AXI-VALID-DEPENDS-READY", rules)
        self.assertIn("AXI-VALID-UNRESET", rules)
        self.assertIn("AXI-4KB-BOUNDARY-NOTE", rules)
        self.assertIn("AXI-WLAST-MISSING", rules)

        skid = (ROOT / "primitives" / "prim_skid_buf.sv").read_text(encoding="utf-8")
        self.assertEqual(axi_static_check.scan_axi_text(skid, "prim_skid_buf.sv"), [])

    def test_bytefield_check_conservation_overlap_and_gap(self) -> None:
        good = [
            {"name": "major", "msb": 31, "lsb": 16},
            {"name": "minor", "msb": 15, "lsb": 0},
        ]
        self.assertEqual(bytefield_check.check_bitfields(good, 32)["result"], "PASS")

        overlap = [
            {"name": "a", "msb": 16, "lsb": 0},
            {"name": "b", "msb": 31, "lsb": 16},
        ]
        self.assertEqual(bytefield_check.check_bitfields(overlap, 32)["result"], "FAIL")

        md = """
        | Field | Bits | Access |
        | :--- | :--- | :--- |
        | EN | 0 | RW |
        | RSVD | 31:2 | RO |
        """
        parsed = bytefield_check.parse_markdown_reg_table(md)
        res_gap = bytefield_check.check_bitfields(parsed, 32)
        self.assertEqual(res_gap["result"], "FAIL")
        self.assertTrue(any("gap" in e for e in res_gap["errors"]))

    def test_lint_excerpts_extracts_numbered_context(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sv = Path(tmp) / "top.sv"
            sv.write_text("module top;\n  logic a;\n  logic b;\n  assign a = b;\nendmodule\n", encoding="utf-8")
            d = asdict(diag_parser.build_diagnostic("vcs", "CAWM-L", "warning", sv.as_posix(), 4, 0, "Width mismatch on 'a'"))
            md = lint_excerpts.build_excerpts_markdown([d], context=1)
            self.assertIn("G01", md)
            self.assertIn("CAWM-L", md)
            self.assertIn(">>    4 |   assign a = b;", md)


if __name__ == "__main__":
    unittest.main()
