"""Unit tests for engine.fingerprint."""

import tempfile
import unittest
from pathlib import Path

from engine import fingerprint


class TestFingerprint(unittest.TestCase):
    def test_snapshot_and_diff_detects_tampering(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f1 = root / "a.sv"
            f2 = root / "b.sv"
            f1.write_text("module a; endmodule\n", encoding="utf-8")
            f2.write_text("module b; endmodule\n", encoding="utf-8")

            snap = root / "snap.json"
            before = fingerprint.snapshot_paths([f1, f2], base_dir=root)
            fingerprint.save_snapshot(snap, before)

            loaded = fingerprint.load_snapshot(snap)
            self.assertTrue(fingerprint.diff_snapshots(loaded, before).unchanged)

            # Modify a.sv, delete b.sv, add c.sv
            f1.write_text("module a; logic x; endmodule\n", encoding="utf-8")
            f2.unlink()
            f3 = root / "c.sv"
            f3.write_text("module c; endmodule\n", encoding="utf-8")

            after = fingerprint.snapshot_paths([f1, f3], base_dir=root)
            diff = fingerprint.diff_snapshots(loaded, after)
            self.assertFalse(diff.unchanged)
            self.assertEqual(diff.modified, ["a.sv"])
            self.assertEqual(diff.removed, ["b.sv"])
            self.assertEqual(diff.added, ["c.sv"])

    def test_expand_filelist_ignores_flags_and_comments(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sv = root / "top.sv"
            sv.write_text("module top; endmodule\n", encoding="utf-8")
            fl = root / "files.f"
            fl.write_text(
                "// comment\n# hash comment\n+incdir+./inc\n-f other.f\ntop.sv\n",
                encoding="utf-8",
            )
            expanded = fingerprint.expand_filelist(fl)
            self.assertEqual(expanded, [sv.resolve()])


if __name__ == "__main__":
    unittest.main()
