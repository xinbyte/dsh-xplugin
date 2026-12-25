"""Integration tests for templates, installer, and multi-target sync."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from engine import design_graph
import install
from tools import sync_targets

ROOT = Path(__file__).resolve().parent.parent


def _build_pythonless_bin_dir(tmp: Path) -> Path:
    """Create a minimal PATH directory exposing POSIX utilities without python3/python."""
    bin_dir = tmp / "bin"
    bin_dir.mkdir()
    needed = (
        "sh",
        "awk",
        "basename",
        "cp",
        "dirname",
        "find",
        "ln",
        "mkdir",
        "rm",
        "tr",
        "wc",
    )
    for tool in needed:
        found = shutil.which(tool)
        if found is None:
            raise unittest.SkipTest(f"Missing POSIX utility '{tool}' for pythonless test")
        (bin_dir / tool).symlink_to(found)
    return bin_dir


class TestRepoToolsAndTemplates(unittest.TestCase):
    def test_spec_template_is_valid(self) -> None:
        spec_path = ROOT / "skills" / "fe-spec-arch" / "templates" / "spec_template.json"
        spec = json.loads(spec_path.read_text(encoding="utf-8"))
        self.assertEqual(design_graph.validate_spec_json(spec), [])

    def test_wavejson_template_is_strict_json(self) -> None:
        wave_path = ROOT / "skills" / "fe-diagram-wave" / "templates" / "axi_handshake_wave.json"
        data = json.loads(wave_path.read_text(encoding="utf-8"))
        self.assertIn("signal", data)

    def test_mcp_presets_is_valid_json(self) -> None:
        mcp_path = ROOT / "mcp" / "mcp-presets.json"
        data = json.loads(mcp_path.read_text(encoding="utf-8"))
        for key in ("naja-scope", "corvidex-mcp", "pyipxact-de", "vivado-mcp"):
            self.assertIn(key, data["mcpServers"])

    def test_sync_drift_detector_flags_single_byte_change(self) -> None:
        expected = {"skills-manifest.json": b'{"ok": 1}\n'}
        actual = {"skills-manifest.json": b'{"ok": 2}\n'}
        drifts = sync_targets.check_drift(expected, actual)
        self.assertEqual(len(drifts), 1)
        self.assertTrue(drifts[0].startswith("DRIFT:"))

    def test_installer_install_and_uninstall_in_temp_dir(self) -> None:
        skills = sync_targets.list_skills()
        if not skills or not (ROOT / ".claude" / "skills").is_dir():
            self.skipTest("Run tools/sync_targets.py before installer integration test")
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp)
            rc_inst = install.main(["--target", "all", "--dest-root", str(dest)])
            self.assertEqual(rc_inst, 0)
            self.assertTrue((dest / ".claude" / "skills" / "fe-lint-gate" / "SKILL.md").is_file())
            self.assertTrue((dest / ".dsh" / "skills" / "fe-lint-gate" / "SKILL.md").is_file())
            self.assertTrue((dest / ".opencode" / "skills" / "fe-lint-gate" / "SKILL.md").is_file())
            self.assertTrue((dest / ".cursor" / "rules" / "fe-lint-gate.mdc").is_file())
            rc_rm = install.main(["--target", "all", "--dest-root", str(dest), "--uninstall"])
            self.assertEqual(rc_rm, 0)
            self.assertFalse((dest / ".claude" / "skills" / "fe-lint-gate").exists())
            self.assertFalse((dest / ".opencode" / "skills" / "fe-lint-gate").exists())

    def test_manifest_has_canonical_metadata(self) -> None:
        manifest_path = ROOT / "skills-manifest.json"
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(data.get("repository"), "https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills")
        self.assertEqual(data.get("homepage"), "https://sinkagi.com/zh/ic-skills/")
        self.assertEqual(data.get("version"), "1.2.1")
        self.assertEqual(data.get("skill_count"), 13)
        self.assertIn("opencode", data.get("targets", {}))
        self.assertIn("dsh", data.get("targets", {}))
        self.assertIn("cursor-skills", data.get("targets", {}))
        self.assertIn("install.sh", data.get("install", {}).get("git", ""))
        self.assertIn("INSTALL.md", data.get("install", {}).get("prompt", ""))
        self.assertIn("dsh plugin", data.get("install", {}).get("dsh_plugin", ""))

    def test_installer_list_and_skill_filter(self) -> None:
        self.assertEqual(install.main(["--list"]), 0)
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp)
            rc_inst = install.main(
                ["--target", "dsh,opencode", "--skill", "fe-lint-gate", "--dest-root", str(dest)]
            )
            self.assertEqual(rc_inst, 0)
            self.assertEqual(sorted(p.name for p in (dest / ".dsh" / "skills").iterdir()), ["fe-lint-gate"])
            self.assertEqual(
                sorted(p.name for p in (dest / ".opencode" / "skills").iterdir()), ["fe-lint-gate"]
            )
            rc_rm = install.main(
                [
                    "--target",
                    "dsh,opencode",
                    "--skill",
                    "fe-lint-gate",
                    "--dest-root",
                    str(dest),
                    "--uninstall",
                ]
            )
            self.assertEqual(rc_rm, 0)
            self.assertFalse((dest / ".dsh" / "skills" / "fe-lint-gate").exists())
            self.assertFalse((dest / ".opencode" / "skills" / "fe-lint-gate").exists())

    def test_install_sh_zero_python_copy_link_and_env_overrides(self) -> None:
        install_sh = ROOT / "install.sh"
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            bin_dir = _build_pythonless_bin_dir(tmp_path)
            home = tmp_path / "home"
            dsh_home = tmp_path / "custom_dsh"
            xdg_cfg = tmp_path / "custom_cfg"
            proj = tmp_path / "proj"
            home.mkdir()
            env = {
                "PATH": str(bin_dir),
                "HOME": str(home),
                "DSH_HOME": str(dsh_home),
                "XDG_CONFIG_HOME": str(xdg_cfg),
            }

            def run_sh(*args: str) -> subprocess.CompletedProcess[str]:
                return subprocess.run(
                    [str(bin_dir / "sh"), str(install_sh), *args],
                    env=env,
                    text=True,
                    capture_output=True,
                )

            # Confirm python3 is unavailable in this test PATH.
            self.assertIsNone(shutil.which("python3", path=env["PATH"]))

            # --list works without python.
            res_list = run_sh("--list")
            self.assertEqual(res_list.returncode, 0, res_list.stderr)
            self.assertIn("Available skills (13):", res_list.stdout)
            self.assertIn("fe-lint-gate", res_list.stdout)

            # --dry-run does not touch disk.
            res_dry = run_sh("--target", "all", "--dest-root", str(proj), "--dry-run")
            self.assertEqual(res_dry.returncode, 0, res_dry.stderr)
            self.assertFalse(proj.exists())

            # Copy install to project root covering all 5 targets.
            res_copy = run_sh("--target", "all", "--dest-root", str(proj))
            self.assertEqual(res_copy.returncode, 0, res_copy.stderr)
            for rel in (
                ".dsh/skills/fe-lint-gate/SKILL.md",
                ".opencode/skills/fe-lint-gate/SKILL.md",
                ".agents/skills/fe-lint-gate/SKILL.md",
                ".claude/skills/fe-lint-gate/SKILL.md",
                ".cursor/rules/fe-lint-gate.mdc",
            ):
                self.assertTrue((proj / rel).is_file(), f"missing {rel}")

            # Symlink install into custom DSH_HOME & XDG_CONFIG_HOME with --skill filter.
            res_link = run_sh("--target", "dsh,opencode", "--link", "--skill", "fe-lint-gate")
            self.assertEqual(res_link.returncode, 0, res_link.stderr)
            dsh_skill = dsh_home / "skills" / "fe-lint-gate"
            oc_skill = xdg_cfg / "opencode" / "skills" / "fe-lint-gate"
            self.assertTrue(dsh_skill.is_symlink())
            self.assertTrue(oc_skill.is_symlink())
            self.assertEqual(dsh_skill.resolve(), (ROOT / ".dsh" / "skills" / "fe-lint-gate").resolve())
            self.assertEqual(
                oc_skill.resolve(), (ROOT / ".opencode" / "skills" / "fe-lint-gate").resolve()
            )
            self.assertEqual(sorted(p.name for p in (dsh_home / "skills").iterdir()), ["fe-lint-gate"])

            # Uninstall removes symlinks without deleting repo source.
            res_un = run_sh("--target", "dsh,opencode", "--link", "--skill", "fe-lint-gate", "--uninstall")
            self.assertEqual(res_un.returncode, 0, res_un.stderr)
            self.assertFalse(dsh_skill.exists() or dsh_skill.is_symlink())
            self.assertFalse(oc_skill.exists() or oc_skill.is_symlink())
            self.assertTrue((ROOT / ".opencode" / "skills" / "fe-lint-gate" / "SKILL.md").is_file())

            # Unknown skill fails cleanly.
            res_bad = run_sh("--target", "dsh", "--skill", "no-such-skill")
            self.assertNotEqual(res_bad.returncode, 0)
            self.assertIn("Unknown skill", res_bad.stderr)

            # Replacing a symlink with --copy must not modify or follow the symlink target.
            res_link2 = run_sh("--target", "dsh", "--link", "--skill", "fe-rtl-design")
            self.assertEqual(res_link2.returncode, 0, res_link2.stderr)
            res_copy2 = run_sh("--target", "dsh", "--copy", "--skill", "fe-rtl-design")
            self.assertEqual(res_copy2.returncode, 0, res_copy2.stderr)
            dsh_rtl = dsh_home / "skills" / "fe-rtl-design"
            self.assertFalse(dsh_rtl.is_symlink())
            self.assertTrue((dsh_rtl / "SKILL.md").is_file())
            self.assertTrue((ROOT / ".dsh" / "skills" / "fe-rtl-design" / "SKILL.md").is_file())

            # Verify zero-python uninstall works for copied project dir.
            res_un_all = run_sh("--target", "all", "--dest-root", str(proj), "--uninstall")
            self.assertEqual(res_un_all.returncode, 0, res_un_all.stderr)
            self.assertFalse((proj / ".dsh" / "skills" / "fe-lint-gate").exists())
            self.assertFalse((proj / ".opencode" / "skills" / "fe-lint-gate").exists())
            self.assertFalse((proj / ".cursor" / "rules" / "fe-lint-gate.mdc").exists())

            # Clean os check
            self.assertEqual(os.path.exists(ROOT / "skills" / "fe-rtl-design" / "SKILL.md"), True)


if __name__ == "__main__":
    unittest.main()
