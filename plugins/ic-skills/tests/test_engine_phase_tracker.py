"""Unit tests for engine.phase_tracker."""

import unittest
from dataclasses import asdict

from engine import diag_parser, phase_tracker


class TestPhaseTracker(unittest.TestCase):
    def test_new_remaining_fixed_reopened_and_circuit_breaker(self) -> None:
        d_a = asdict(diag_parser.build_diagnostic("verilator", "LATCH", "warning", "a.sv", 10, 1, "Latch 'q'"))
        d_b = asdict(diag_parser.build_diagnostic("verilator", "WIDTHTRUNC", "warning", "a.sv", 20, 1, "Trunc 's'"))
        d_c = asdict(diag_parser.build_diagnostic("verilator", "UNOPTFLAT", "warning", "b.sv", 30, 1, "Loop 'w'"))

        st = phase_tracker.record_phase({}, "phase_01", "hash1", [d_a, d_b])
        self.assertEqual(st["phases"][-1]["counts_delta"], {"new": 2, "remaining": 0, "reopened": 0, "fixed": 0})

        # Reject identical RTL hash without explicit reason.
        with self.assertRaises(ValueError):
            phase_tracker.record_phase(st, "phase_02", "hash1", [d_a])

        # Fix d_b, keep d_a (line shifted), add d_c.
        d_a_shifted = asdict(diag_parser.build_diagnostic("verilator", "LATCH", "warning", "a.sv", 55, 1, "Latch 'q'"))
        st = phase_tracker.record_phase(st, "phase_02", "hash2", [d_a_shifted, d_c])
        self.assertEqual(st["phases"][-1]["counts_delta"], {"new": 1, "remaining": 1, "reopened": 0, "fixed": 1})

        # Reopen d_b and keep count flat across 3 phases -> triggers circuit breaker.
        st = phase_tracker.record_phase(st, "phase_03", "hash3", [d_a_shifted, d_b, d_c])
        self.assertEqual(st["phases"][-1]["counts_delta"]["reopened"], 1)
        self.assertTrue(st["non_converging"])

        csv_out = phase_tracker.export_ledger_csv(st)
        self.assertIn("phase_01,phase_02,phase_03", csv_out)
        self.assertIn("reopened", csv_out)


if __name__ == "__main__":
    unittest.main()
