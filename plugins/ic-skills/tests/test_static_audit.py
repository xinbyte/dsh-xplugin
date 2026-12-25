"""Unit tests for engine.static_audit (full scan, 9 bad_rtl fixtures, and git-diff filtering)."""

import tempfile
import unittest
from pathlib import Path

from engine import static_audit

ROOT = Path(__file__).resolve().parent.parent


class TestStaticAudit(unittest.TestCase):
    def test_catches_all_9_bad_rtl_fixtures(self) -> None:
        bad_dir = ROOT / "tests" / "fixtures" / "bad_rtl"
        expected = {
            "bad_01_inferred_latch.sv": "AP-01-LATCH-IF",
            "bad_02_width_trunc.sv": "AP-03-WIDTH-TRUNC",
            "bad_03_signed_mix.sv": "AP-02-SIGNED-MIX",
            "bad_04_clog2_one.sv": "AP-04-UNGUARDED-CLOG2",
            "bad_05_comb_clk_gate.sv": "AP-09-COMB-CLK-GATE",
            "bad_06_2ff_comb_in.sv": "AP-07-2FF-COMB-IN",
            "bad_07_axi_valid_depends_ready.sv": "AXI-VALID-DEPENDS-READY",
            "bad_08_incomplete_case.sv": "AP-01-CASE-NO-DEFAULT",
            "bad_09_comb_cycle.sv": "COMB-CYCLE",
        }
        for fname, rule in expected.items():
            hits = {f["rule"] for f in static_audit.audit_sv_file(bad_dir / fname, fname)}
            self.assertIn(rule, hits, f"{fname} missed {rule} (got {hits})")

    def test_catches_unsynth_pragmas_and_mixed_reset(self) -> None:
        bad_sv = """
        module bad_extra (input logic clk, input logic rst_n, input logic rst, output logic q);
          // synopsys full_case parallel_case
          initial q = 1'b0;
          always_ff @(posedge clk or negedge rst_n) q <= #1 1'b0;
          always_ff @(posedge clk or posedge rst) if (q === 1'b1) q <= 1'b0;
        endmodule
        """
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "bad_extra.sv"
            p.write_text(bad_sv, encoding="utf-8")
            rules = {f["rule"] for f in static_audit.audit_sv_file(p, "bad_extra.sv")}
            for expected in (
                "AP-13-SYNOPSYS-PRAGMA",
                "AP-05-UNSYNTH-INITIAL",
                "AP-05-UNSYNTH-DELAY",
                "AP-05-CASE-EQ",
                "AP-10-ASYNC-RST-MIX",
            ):
                self.assertIn(expected, rules)

    def test_reference_ip_has_zero_critical_or_high(self) -> None:
        ref = ROOT / "examples" / "fe_axi_csr_cdc_bridge" / "rtl" / "fe_axi_csr_cdc_bridge.sv"
        res = static_audit.summarize(static_audit.audit_sv_file(ref), is_incremental=False)
        self.assertEqual(res["counts"]["CRITICAL"], 0)
        self.assertEqual(res["counts"]["HIGH"], 0)
        self.assertEqual(res["result"], "PASS")

    def test_git_diff_parser_and_markdown_render(self) -> None:
        diff = (
            "diff --git a/rtl/foo.sv b/rtl/foo.sv\n"
            "+++ b/rtl/foo.sv\n"
            "@@ -10,0 +11,3 @@ module foo;\n"
            "+  assign a = b;\n"
            "+  assign c = d;\n"
            "+  assign e = f;\n"
        )
        mapping = static_audit.parse_git_diff_lines(diff)
        self.assertEqual(mapping, {"rtl/foo.sv": {11, 12, 13}})
        md = static_audit.render_markdown(static_audit.summarize([], is_incremental=True))
        self.assertIn("Zero static audit findings", md)


if __name__ == "__main__":
    unittest.main()
