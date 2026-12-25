"""Unit tests for engine.diag_parser."""

import json
import unittest

from engine import diag_parser


class TestDiagParser(unittest.TestCase):
    def test_parse_slang_json_array(self) -> None:
        payload = json.dumps(
            [
                {
                    "severity": "warning",
                    "optionName": "width-trunc",
                    "location": "rtl/foo.sv:42:9",
                    "message": "implicit conversion truncates 'a' from 8 bits to 4 bits",
                }
            ]
        )
        tool, diags = diag_parser.parse_diagnostics(payload, tool="auto")
        self.assertEqual(tool, "slang")
        self.assertEqual(len(diags), 1)
        self.assertEqual(diags[0].rule, "width-trunc")
        self.assertEqual(diags[0].file, "rtl/foo.sv")
        self.assertEqual(diags[0].line, 42)
        self.assertEqual(diags[0].obj, "a")

    def test_parse_verilator_sarif(self) -> None:
        sarif = json.dumps(
            {
                "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
                "version": "2.1.0",
                "runs": [
                    {
                        "results": [
                            {
                                "ruleId": "LATCH",
                                "level": "warning",
                                "message": {"text": "Latch inferred for signal 'out_o'"},
                                "locations": [
                                    {
                                        "physicalLocation": {
                                            "artifactLocation": {"uri": "rtl/bad.sv"},
                                            "region": {"startLine": 12, "startColumn": 3},
                                        }
                                    }
                                ],
                            }
                        ]
                    }
                ],
            }
        )
        tool, diags = diag_parser.parse_diagnostics(sarif, tool="auto")
        self.assertEqual(tool, "verilator-sarif")
        self.assertEqual(len(diags), 1)
        self.assertEqual(diags[0].rule, "LATCH")
        self.assertEqual(diags[0].obj, "out_o")

    def test_parse_verilator_text(self) -> None:
        txt = "%Warning-WIDTHTRUNC: rtl/x.sv:18:10: Operator ASSIGNW expects 4 bits\n"
        tool, diags = diag_parser.parse_diagnostics(txt, tool="auto")
        self.assertEqual(tool, "verilator")
        self.assertEqual(diags[0].rule, "WIDTHTRUNC")
        self.assertEqual(diags[0].line, 18)

    def test_parse_verible_text(self) -> None:
        txt = "rtl/x.sv:9:1: Line length exceeds 100 chars. [Style: line-length] [line-length]\n"
        tool, diags = diag_parser.parse_diagnostics(txt, tool="auto")
        self.assertEqual(tool, "verible")
        self.assertEqual(diags[0].rule, "line-length")

    def test_parse_yosys_proc_latch_and_stat(self) -> None:
        log = """
        Yosys 0.33 (git sha1 2584903a060)
        Warning: Latch inferred for signal `bad_latch.q_o' from process `bad_latch.$proc$bad.sv:8$1'.
        Number of wires:                10
        Number of wire bits:            16
        Number of memories:              0
        Number of processes:             0
        Number of cells:                 5
          $_DFF_PN0_                     3
          $_DLATCH_P_                    1
          $_AND_                         1
        """
        tool, diags = diag_parser.parse_diagnostics(log, tool="auto")
        self.assertEqual(tool, "yosys")
        self.assertTrue(any(d.rule == "PROC_LATCH" for d in diags))
        stats = diag_parser.parse_yosys_stat(log)
        self.assertEqual(stats["cells"], 5)
        self.assertEqual(stats["ff_cells"], 3)
        self.assertEqual(stats["latch_cells"], 1)

        scan = diag_parser.scan_log(log, exit_code=0)
        self.assertEqual(scan.status, "BLOCKING")

        clean_log = "No latch inferred for signal `\\prim_skid_buf.\\out_data_d' from process `$proc'.\n"
        _, clean_diags = diag_parser.parse_diagnostics(clean_log, tool="yosys")
        self.assertEqual(clean_diags, [])
        self.assertEqual(diag_parser.scan_log(clean_log, exit_code=0).status, "OK")

    def test_parse_spyglass_pipe(self) -> None:
        txt = "[1] | W415a | Warning | rtl/bus.sv | 77 | Signal may be assigned multiple times\n"
        tool, diags = diag_parser.parse_diagnostics(txt, tool="auto")
        self.assertEqual(tool, "spyglass")
        self.assertEqual(diags[0].rule, "W415a")
        self.assertEqual(diags[0].line, 77)

    def test_auto_rejects_unknown_format(self) -> None:
        with self.assertRaises(diag_parser.UnrecognizedFormatError):
            diag_parser.parse_diagnostics("just random unrelated text", tool="auto")

    def test_fingerprint_ignores_line_number(self) -> None:
        d1 = diag_parser.build_diagnostic("slang", "width-trunc", "warning", "a/b.sv", 10, 1, "truncates 'x' to 4 bits")
        d2 = diag_parser.build_diagnostic("slang", "width-trunc", "warning", "a/b.sv", 99, 5, "truncates 'x' to 4 bits")
        self.assertEqual(d1.fingerprint, d2.fingerprint)

    def test_vcs_four_scenarios_from_fixtures(self) -> None:
        from pathlib import Path
        fdir = Path(__file__).resolve().parent / "fixtures" / "vcs_logs"

        # 1. Clean compile
        clean = (fdir / "vcs_clean.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(clean, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertEqual(diags, [])
        self.assertEqual(diag_parser.scan_log(clean, exit_code=0).status, "OK")

        # 2. Lint warnings (PCWM-W & CAWM-L)
        warns = (fdir / "vcs_lint_warnings.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(warns, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertEqual({d.rule for d in diags}, {"PCWM-W", "CAWM-L"})
        self.assertTrue(all(d.file == "rtl/bus_top.sv" for d in diags))
        self.assertEqual({d.line for d in diags}, {42, 67})

        # 3. Error blocking (URMI)
        errs = (fdir / "vcs_error_blocking.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(errs, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertEqual(diags[0].rule, "URMI")
        self.assertEqual(diags[0].severity, "error")
        self.assertEqual(diags[0].line, 118)
        self.assertEqual(diag_parser.scan_log(errs, exit_code=1).status, "BLOCKING")

        # 4. License failure
        lic = (fdir / "vcs_license_fail.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(lic, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertTrue(any(d.rule == "VCS_LICENSE_UNAVAILABLE" for d in diags))
        scan = diag_parser.scan_log(lic, exit_code=1)
        self.assertEqual(scan.status, "BLOCKING")
        self.assertTrue(scan.license_unavailable)

    def test_vcs_real_w2024_09_sp1_fixtures(self) -> None:
        from pathlib import Path
        fdir = Path(__file__).resolve().parent / "fixtures" / "vcs_logs_real"

        # 1. Reference IP clean KDB-only run
        clean = (fdir / "vcs_real_ref_ip_clean.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(clean, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertEqual(diags, [])

        # 2. Real Lint-[CAWM-L] with sanitized <REPO>/ path
        cawm = (fdir / "vcs_real_cawm_l.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(cawm, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertEqual(len(diags), 1)
        self.assertEqual(diags[0].rule, "CAWM-L")
        self.assertEqual(diags[0].file, "<REPO>/tests/fixtures/bad_rtl/bad_02_width_trunc.sv")
        self.assertEqual(diags[0].line, 7)

        # 3. Real Lint-[TFIPC-L] + Lint-[PCWM-L]
        multi = (fdir / "vcs_real_pcwm_tfipc.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(multi, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertEqual({d.rule for d in diags}, {"TFIPC-L", "PCWM-L"})
        self.assertTrue(all(d.file == "real_warn_pcwm.sv" and d.line == 5 for d in diags))

        # 4. Real Error-[URMI]
        urmi = (fdir / "vcs_real_urmi.log").read_text(encoding="utf-8")
        tool, diags = diag_parser.parse_diagnostics(urmi, tool="auto")
        self.assertEqual(tool, "vcs")
        self.assertEqual(diags[0].rule, "URMI")
        self.assertEqual(diags[0].severity, "error")
        self.assertEqual(diags[0].file, "real_err_urmi.sv")
        self.assertEqual(diags[0].line, 2)


if __name__ == "__main__":
    unittest.main()
