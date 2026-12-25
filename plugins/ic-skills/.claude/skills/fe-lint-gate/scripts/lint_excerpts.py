#!/usr/bin/env python3
"""Generate read-only grouped RTL context excerpts from parsed diagnostics JSON.

Reads normalized JSON emitted by `engine/diag_parser.py`, groups violations by
(severity, rule, file) via `engine/phase_tracker.py`, and writes `excerpts.md`
with line-numbered RTL snippets without modifying any source file.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence


def _resolve_repo_root() -> Path:
    env_root = os.environ.get("IC_SKILLS_ROOT")
    if env_root:
        candidate = Path(env_root).expanduser().resolve()
        if (candidate / "engine").is_dir():
            return candidate
    candidate = Path(__file__).resolve().parents[3]
    if (candidate / "engine").is_dir():
        return candidate
    raise SystemExit(
        "ERROR: Cannot locate ic-skills 'engine/' package. "
        "Run from the ic-skills package/repo or set IC_SKILLS_ROOT=/path/to/ic-skills."
    )


ROOT = _resolve_repo_root()
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from engine.phase_tracker import group_by_rule_and_file  # noqa: E402


def read_excerpt(file_path: Path, line_no: int, context: int = 3) -> str:
    if not file_path.is_file() or line_no <= 0:
        return "(source excerpt unavailable)"
    lines = file_path.read_text(encoding="utf-8", errors="replace").splitlines()
    start = max(1, line_no - context)
    end = min(len(lines), line_no + context)
    out: List[str] = []
    for idx in range(start, end + 1):
        marker = ">>" if idx == line_no else "  "
        out.append(f"{marker} {idx:4d} | {lines[idx - 1]}")
    return "\n".join(out)


def build_excerpts_markdown(
    diags: Sequence[Dict[str, object]],
    base_dir: Optional[Path] = None,
    context: int = 3,
    max_per_group: int = 5,
) -> str:
    groups = group_by_rule_and_file(diags)
    parts = [
        "# Read-Only Lint Violation Excerpts",
        "",
        f"Total violations: {len(diags)} | Root-cause groups: {len(groups)}",
        "",
    ]

    by_fp: Dict[str, List[Dict[str, object]]] = {}
    for d in diags:
        by_fp.setdefault(str(d.get("fingerprint", "")), []).append(d)

    for grp in groups:
        parts.append(
            f"## {grp['id']} — [{str(grp['severity']).upper()}] `{grp['rule']}` in `{grp['file']}` ({grp['count']} hit(s))"
        )
        parts.append("")
        shown = 0
        for fp in grp["fingerprints"]:  # type: ignore[union-attr]
            for d in by_fp.get(str(fp), []):
                if shown >= max_per_group:
                    break
                raw_file = str(d.get("file", ""))
                line_no = int(d.get("line", 0))  # type: ignore[arg-type]
                resolved = Path(raw_file)
                if not resolved.is_absolute() and base_dir is not None:
                    resolved = base_dir / raw_file
                parts.append(f"### `{raw_file}:{line_no}` — {d.get('message', '')}")
                parts.append("```systemverilog")
                parts.append(read_excerpt(resolved, line_no, context=context))
                parts.append("```")
                parts.append("")
                shown += 1
        remaining = int(grp["count"]) - shown  # type: ignore[arg-type]
        if remaining > 0:
            parts.append(f"_({remaining} additional occurrence(s) omitted; inspect violations.json for full list.)_")
            parts.append("")

    return "\n".join(parts).rstrip() + "\n"


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Extract grouped RTL context excerpts for lint review.")
    parser.add_argument("--diags", required=True, help="Normalized JSON from engine/diag_parser.py.")
    parser.add_argument("--out", required=True, help="Output excerpts.md path.")
    parser.add_argument("--base-dir", default=None, help="Base directory for relative RTL paths.")
    parser.add_argument("--context", type=int, default=3, help="Context lines before/after finding.")
    args = parser.parse_args(argv)

    payload = json.loads(Path(args.diags).read_text(encoding="utf-8"))
    diags = payload.get("diagnostics", payload)
    base = Path(args.base_dir).resolve() if args.base_dir else None

    md = build_excerpts_markdown(diags, base_dir=base, context=args.context)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(md, encoding="utf-8")
    print(f"EXCERPTS WRITTEN: {out_path} ({len(diags)} diagnostic(s))")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
