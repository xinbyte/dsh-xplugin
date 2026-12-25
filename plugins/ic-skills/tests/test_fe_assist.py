"""Unit tests for tools.fe_assist (inst, diff-review, verdi-cmd, calc)."""

import io
import json
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from tools import fe_assist

ROOT = Path(__file__).resolve().parent.parent


class TestFeAssist(unittest.TestCase):
    def test_inst_generates_aligned_template(self) -> None:
        skid = (ROOT / "primitives" / "prim_skid_buf.sv").read_text(encoding="utf-8")
        meta = fe_assist.parse_sv_module_header(skid)
        self.assertEqual(meta["module"], "prim_skid_buf")
        self.assertEqual(meta["parameters"], [("DATA_WIDTH", "32")])
        self.assertEqual(len(meta["ports"]), 8)
        rendered = fe_assist.format_instantiation(meta, inst_name="u_slice")
        self.assertIn("prim_skid_buf #(", rendered)
        self.assertIn(") u_slice (", rendered)
        self.assertIn(".s_valid_i", rendered)

    def test_verdi_cmd_outputs_calibrated_flags(self) -> None:
        cmds = fe_assist.build_verdi_commands("rtl/filelist.f", "top_ip", fsdb="smoke.fsdb")
        self.assertIn("-kdb=only +lint=all,noVCDE", str(cmds["vcs_elab_kdb_only"]))
        self.assertIn("verdi -dbdir simv.daidir -ssf smoke.fsdb", str(cmds["verdi_open_wave"]))
        self.assertIn("verilator --lint-only -Wall", str(cmds["oss_lint_fallback"]))

    def test_calc_fifo_addr_and_bitwidth(self) -> None:
        f5 = fe_assist.calc_fifo_depth(5)
        self.assertEqual(f5["async_fifo_depth"], 8)
        self.assertEqual(f5["addr_w"], 3)
        self.assertEqual(f5["ptr_w"], 4)
        self.assertIn("~wq2_rgray[3:2]", str(f5["full_condition"]))

        a_ok = fe_assist.calc_addr_map("0x1000", 256)
        self.assertTrue(a_ok["aligned_4byte"])
        self.assertFalse(a_ok["crosses_4kb_axi4_boundary"])

        a_cross = fe_assist.calc_addr_map("0x0F00", 512)
        self.assertTrue(a_cross["crosses_4kb_axi4_boundary"])
        self.assertTrue(a_cross["crosses_1kb_ahb_boundary"])

        bw = fe_assist.calc_bitwidth("mac", 16, 12, stages=8)
        self.assertEqual(bw["safe_result_width"], 31)

    def test_diff_review_runs_cleanly(self) -> None:
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc = fe_assist.main(["diff-review", "--base", "HEAD", "--format", "json"])
        self.assertEqual(rc, 0)
        data = json.loads(buf.getvalue())
        self.assertEqual(data["mode"], "incremental_git_diff")


if __name__ == "__main__":
    unittest.main()
