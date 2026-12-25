"""Unit tests for engine.report_checker."""

import unittest

from engine import report_checker

HEADER = (
    "| ID | Severity | Title | Evidence | Proposed verdict | Engineer Confirmation | Engineer | Date | Resolution |\n"
    "| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |\n"
)


class TestReportChecker(unittest.TestCase):
    def test_valid_pending_report_passes_draft_but_blocks_signoff(self) -> None:
        md = "# Lint Report\n\n" + HEADER + "| G01 | error | Latch | rtl/a.sv:10 | real-bug (A) | Pending |  |  |  |\n"
        res_draft = report_checker.check_report(md, require_confirmation=False, expected_total=1)
        self.assertEqual(res_draft["result"], "PASS")
        self.assertEqual(res_draft["pending_rows"], 1)

        res_signoff = report_checker.check_report(md, require_confirmation=True, expected_total=1)
        self.assertEqual(res_signoff["result"], "FAIL")

    def test_decided_row_requires_name_and_iso_date(self) -> None:
        md = HEADER + "| G01 | warning | Width | rtl/a.sv:12 | style (A) | Waive |  | bad-date | ok |\n"
        res = report_checker.check_report(md, require_confirmation=True)
        self.assertEqual(res["result"], "FAIL")
        self.assertEqual(len(res["errors"]), 2)

        md_ok = HEADER + "| G01 | warning | Width | rtl/a.sv:12 | style (A) | Waive | Alice | 2026-12-22 | Safe by design |\n"
        res_ok = report_checker.check_report(md_ok, require_confirmation=True, expected_total=1)
        self.assertEqual(res_ok["result"], "PASS")

    def test_detects_fill_placeholder(self) -> None:
        md = "# Report\nSummary: [FILL]\n\n" + HEADER + "| G01 | info | Note | a.sv:1 | intent-ok | Pending |  |  |  |\n"
        res = report_checker.check_report(md)
        self.assertEqual(res["result"], "FAIL")
        self.assertTrue(any("placeholder" in str(e) for e in res["errors"]))


if __name__ == "__main__":
    unittest.main()
