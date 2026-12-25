"""Unit tests for engine.env_probe."""

import unittest

from engine import env_probe


class TestEnvProbe(unittest.TestCase):
    def test_python3_is_available(self) -> None:
        status = env_probe.probe_tool("python3")
        self.assertEqual(status.status, "AVAILABLE")
        self.assertIsNotNone(status.path)
        self.assertIsNotNone(status.version)

    def test_missing_tool_never_fabricates_pass(self) -> None:
        status = env_probe.probe_tool("definitely_nonexistent_eda_tool_xyz")
        self.assertEqual(status.status, "MISSING_TOOL")
        self.assertIsNone(status.path)
        self.assertIsNone(status.version)
        self.assertTrue(status.install_hint)

    def test_require_missing_returns_exit_3(self) -> None:
        rc = env_probe.main(["--tools", "python3", "nonexistent_tool_abc", "--require", "nonexistent_tool_abc", "--json"])
        self.assertEqual(rc, 3)

    def test_profile_selects_commercial_when_vcs_verdi_and_license_set(self) -> None:
        fake_results = [
            env_probe.ToolStatus("vcs", "AVAILABLE", "commercial_fe", "tier1", "/eda/vcs", "U-2023", ""),
            env_probe.ToolStatus("vlogan", "AVAILABLE", "commercial_fe", "tier1", "/eda/vlogan", "U-2023", ""),
            env_probe.ToolStatus("verdi", "AVAILABLE", "commercial_fe", "tier1", "/eda/verdi", "U-2023", ""),
        ]
        info = env_probe.select_profile_and_decisions(fake_results, {"SNPSLMD_LICENSE_FILE": "SET"})
        self.assertEqual(info["recommended_profile"], "commercial_vcs_verdi")
        self.assertIsNone(info["fallback_reason"])
        self.assertIn("vcs", str(info["stage_decisions"]["compile_elab_lint"]["command_template"]))

    def test_profile_falls_back_honestly_when_license_unset(self) -> None:
        fake_results = [
            env_probe.ToolStatus("vcs", "AVAILABLE", "commercial_fe", "tier1", "/eda/vcs", "U-2023", ""),
            env_probe.ToolStatus("verdi", "AVAILABLE", "commercial_fe", "tier1", "/eda/verdi", "U-2023", ""),
            env_probe.ToolStatus("verilator", "AVAILABLE", "lint", "tier2", "/usr/bin/verilator", "5.020", ""),
        ]
        info = env_probe.select_profile_and_decisions(fake_results, {"LM_LICENSE_FILE": "UNSET", "SNPSLMD_LICENSE_FILE": "UNSET"})
        self.assertEqual(info["recommended_profile"], "oss_fallback")
        self.assertIn("VCS_LICENSE_UNAVAILABLE", str(info["fallback_reason"]))
        self.assertEqual(info["stage_decisions"]["compile_elab_lint"]["tool"], "verilator")


if __name__ == "__main__":
    unittest.main()
