"""Unit tests for skills/fe-unit-smoke-tb/scripts/run_smoke_tb.py."""

import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "skills" / "fe-unit-smoke-tb" / "scripts" / "run_smoke_tb.py"
_spec = importlib.util.spec_from_file_location("run_smoke_tb", SCRIPT)
assert _spec and _spec.loader
run_smoke_tb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(run_smoke_tb)


class TestRunSmokeTb(unittest.TestCase):
    def test_three_layer_log_verification(self) -> None:
        # Layer 1: empty
        self.assertEqual(run_smoke_tb.verify_sim_log("")["result"], "FAIL")
        # Layer 2: [FAIL] line
        self.assertEqual(run_smoke_tb.verify_sim_log("[FAIL] mismatch\n[FINISH] PASS\n")["result"], "FAIL")
        # Layer 2: Error-[...] line
        self.assertEqual(run_smoke_tb.verify_sim_log("Error-[URMI] unresolved\n[FINISH] PASS\n")["result"], "FAIL")
        # Layer 3: missing [FINISH] PASS
        self.assertEqual(run_smoke_tb.verify_sim_log("Simulation ran cleanly\n")["result"], "FAIL")
        # Valid pass ignoring benign VCS host kernel warning banner
        ok_log = "Warning-[LINX_KRNL] Unsupported Linux kernel\n[INFO] Reset ok\n[FINISH] PASS\n"
        self.assertEqual(run_smoke_tb.verify_sim_log(ok_log)["result"], "PASS")

    def test_verdi_command_generation(self) -> None:
        cmd = run_smoke_tb.verdi_debug_command("wave.fsdb", "simv.daidir")
        self.assertIn("verdi -dbdir simv.daidir -ssf wave.fsdb", cmd)
        self.assertIn("xvfb-run", cmd)


if __name__ == "__main__":
    unittest.main()
