"""Unit tests for skills/fe-cdc-rdc-review/scripts/cdc_crosscheck.py."""

import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT_PATH = (
    Path(__file__).resolve().parent.parent
    / "skills"
    / "fe-cdc-rdc-review"
    / "scripts"
    / "cdc_crosscheck.py"
)

_spec = importlib.util.spec_from_file_location("cdc_crosscheck", SCRIPT_PATH)
assert _spec and _spec.loader
cdc_crosscheck = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cdc_crosscheck)


class TestCdcCrosscheck(unittest.TestCase):
    def test_dual_channel_reconciliation_catches_missing_clk_and_false_path(self) -> None:
        sv = """
        module demo(input logic clk_a, input logic clk_b, input logic rst_n, input logic d, output logic q1, output logic q2);
          always_ff @(posedge clk_a or negedge rst_n) if (!rst_n) q1 <= 1'b0; else q1 <= d;
          always_ff @(posedge clk_b or negedge rst_n) if (!rst_n) q2 <= 1'b0; else q2 <= q1;
        endmodule
        """
        sdc = """
        create_clock -name clk_a -period 2.0 [get_ports clk_a]
        set_false_path -from [get_clocks clk_a] -to [get_clocks clk_b]
        """
        with tempfile.TemporaryDirectory() as tmp:
            rp = Path(tmp) / "demo.sv"
            sp = Path(tmp) / "demo.sdc"
            rp.write_text(sv, encoding="utf-8")
            sp.write_text(sdc, encoding="utf-8")

            rtl_m = cdc_crosscheck.extract_rtl_clocks_and_resets([rp])
            sdc_m = cdc_crosscheck.extract_sdc_model([sp])
            res = cdc_crosscheck.reconcile(rtl_m, sdc_m)

            self.assertEqual(rtl_m["clocks"], ["clk_a", "clk_b"])
            self.assertEqual(sdc_m["clocks"], ["clk_a"])
            self.assertEqual(res["reconciliation"]["missing_in_sdc"], ["clk_b"])
            self.assertTrue(res["reconciliation"]["needs_clock_group_declaration"])
            self.assertEqual(len(res["reconciliation"]["coarse_clock_false_paths"]), 1)

    def test_top_and_sdc_name_to_port_mapping_with_continuations(self) -> None:
        sv = """
        module leaf(input logic clk_i, input logic rst_ni, output logic q);
          always_ff @(posedge clk_i or negedge rst_ni) if (!rst_ni) q <= 1'b0; else q <= 1'b1;
        endmodule
        module top(input logic clk_cfg_i, input logic clk_core_i, input logic rst_ni, output logic q);
          logic gclk;
          leaf u_leaf(.clk_i(clk_core_i), .rst_ni(rst_ni), .q(q));
          always_ff @(posedge gclk or negedge rst_ni) if (!rst_ni) gclk <= 1'b0; else gclk <= 1'b1;
        endmodule
        """
        sdc = """
        create_clock -name clk_cfg -period 5.0 [get_ports clk_cfg_i]
        create_clock -name clk_core -period 2.0 [get_ports clk_core_i]
        create_generated_clock -name gclk \\
          -source [get_ports clk_core_i] -divide_by 1 [get_pins u_icg/gclk]
        set_clock_groups -asynchronous \\
          -group [get_clocks clk_cfg] \\
          -group [get_clocks {clk_core gclk}]
        """
        with tempfile.TemporaryDirectory() as tmp:
            rp = Path(tmp) / "hier.sv"
            sp = Path(tmp) / "hier.sdc"
            rp.write_text(sv, encoding="utf-8")
            sp.write_text(sdc, encoding="utf-8")
            res = cdc_crosscheck.reconcile(
                cdc_crosscheck.extract_rtl_clocks_and_resets([rp], top="top"),
                cdc_crosscheck.extract_sdc_model([sp]),
            )
            self.assertEqual(res["reconciliation"]["missing_in_sdc"], [])
            self.assertEqual(res["reconciliation"]["unused_in_rtl"], [])
            self.assertFalse(res["reconciliation"]["needs_clock_group_declaration"])
            self.assertEqual(res["reconciliation"]["coarse_clock_false_paths"], [])


if __name__ == "__main__":
    unittest.main()
