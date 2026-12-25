"""Unit tests for engine.design_graph."""

import tempfile
import unittest
from pathlib import Path

from engine import design_graph


class TestDesignGraph(unittest.TestCase):
    def test_detects_combinational_cycle_and_hierarchy(self) -> None:
        sv = """
        module top (input logic a, output logic y);
          logic x, z;
          assign x = z & a;
          assign z = ~x;
          sub u_sub (.d(a), .q(y));
        endmodule
        module sub (input logic d, output logic q);
          assign q = d;
          ext_macro u_ext (.i(d));
        endmodule
        module orphan (input logic a, output logic b);
          assign b = a;
        endmodule
        """
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "design.sv"
            p.write_text(sv, encoding="utf-8")
            res = design_graph.analyze_sources([p], top="top")
            self.assertEqual(res["unresolved_modules"], ["ext_macro"])
            self.assertEqual(res["unreachable_modules"], ["orphan"])
            self.assertEqual(res["combinational_cycles"], {"top": [["x", "z"]]})

    def test_validate_spec_json(self) -> None:
        good_spec = {
            "module": "axi_reg_slice",
            "clocks": [{"name": "clk_i", "freq_mhz": 500}],
            "resets": [{"name": "rst_ni", "polarity": "active_low", "async": True}],
            "ports": [
                {"name": "s_valid_i", "direction": "input", "width": 1, "clock_domain": "clk_i", "handshake": "valid_ready"}
            ],
        }
        self.assertEqual(design_graph.validate_spec_json(good_spec), [])

        bad_spec = {"module": "x", "clocks": [], "resets": [{"polarity": "weird"}], "ports": [{"direction": "up"}]}
        errs = design_graph.validate_spec_json(bad_spec)
        self.assertGreaterEqual(len(errs), 4)


if __name__ == "__main__":
    unittest.main()
