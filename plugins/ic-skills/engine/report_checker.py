#!/usr/bin/env python3
"""Deterministic report completeness and findings register checker.

Enforces:
  1. Zero leftover placeholder markers (FILL / TBD / TODO).
  2. Findings Register table schema and engineer sign-off validity.
  3. `--require-confirmation` blocks sign-off if any Pending row remains.
  4. Reconciles reported total counts against parsed JSON data.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

REQUIRED_REGISTER_COLUMNS = [
    "ID",
    "Severity",
    "Title",
    "Evidence",
    "Proposed verdict",
    "Engineer Confirmation",
    "Engineer",
    "Date",
    "Resolution",
]

VALID_CONFIRMATIONS = {
    "Pending",
    "Fix RTL",
    "Fix SDC",
    "Fix lint setup",
    "Waive",
    "Need more info",
}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
PLACEHOLDER_RE = re.compile(r"(\[FILL\]|<\s*FILL\s*>|\bFILL_ME\b|\bTODO\b|\bTBD\b)")
STANDALONE_FILL_CELL_RE = re.compile(r"^\s*FILL\s*$")


def _split_md_row(line: str) -> List[str]:
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|"):
        stripped = stripped[:-1]
    return [cell.strip() for cell in stripped.split("|")]


def find_placeholders(markdown_text: str) -> List[Tuple[int, str]]:
    hits: List[Tuple[int, str]] = []
    in_fence = False
    for lineno, line in enumerate(markdown_text.splitlines(), start=1):
        if line.strip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if PLACEHOLDER_RE.search(line):
            hits.append((lineno, line.strip()))
            continue
        if line.strip().startswith("|"):
            if any(STANDALONE_FILL_CELL_RE.match(c) for c in _split_md_row(line)):
                hits.append((lineno, line.strip()))
        elif re.match(r"^\s*FILL\s*$", line):
            hits.append((lineno, line.strip()))
    return hits


def parse_findings_registers(markdown_text: str) -> List[Dict[str, str]]:
    """Extract all rows from markdown tables matching REQUIRED_REGISTER_COLUMNS."""
    lines = markdown_text.splitlines()
    rows: List[Dict[str, str]] = []
    i = 0
    while i < len(lines) - 1:
        line = lines[i].strip()
        sep = lines[i + 1].strip()
        if line.startswith("|") and sep.startswith("|") and re.fullmatch(r"[\s|:\-]+", sep) and "--" in sep:
            headers = _split_md_row(line)
            if headers == REQUIRED_REGISTER_COLUMNS:
                j = i + 2
                while j < len(lines) and lines[j].strip().startswith("|"):
                    cells = _split_md_row(lines[j])
                    if len(cells) == len(headers):
                        rows.append(dict(zip(headers, cells)))
                    j += 1
                i = j
                continue
        i += 1
    return rows


def check_report(
    markdown_text: str,
    require_confirmation: bool = False,
    expected_total: Optional[int] = None,
    require_register: bool = True,
) -> Dict[str, object]:
    errors: List[str] = []
    warnings: List[str] = []

    placeholders = find_placeholders(markdown_text)
    for lineno, snippet in placeholders:
        errors.append(f"line {lineno}: leftover placeholder marker: {snippet}")

    register_rows = parse_findings_registers(markdown_text)
    if require_register and not register_rows:
        errors.append("missing Findings Register table with required columns")

    pending_count = 0
    for idx, row in enumerate(register_rows, start=1):
        rid = row["ID"] or f"row#{idx}"
        conf = row["Engineer Confirmation"]
        if conf not in VALID_CONFIRMATIONS:
            errors.append(
                f"register {rid}: invalid Engineer Confirmation '{conf}' "
                f"(allowed: {sorted(VALID_CONFIRMATIONS)})"
            )
            continue
        if conf == "Pending":
            pending_count += 1
            if require_confirmation:
                errors.append(f"register {rid}: Engineer Confirmation is still 'Pending'")
        else:
            if not row["Engineer"].strip():
                errors.append(f"register {rid}: decided status '{conf}' requires named Engineer")
            if not DATE_RE.match(row["Date"].strip()):
                errors.append(f"register {rid}: decided status '{conf}' requires YYYY-MM-DD Date")

    if expected_total is not None and len(register_rows) != expected_total:
        errors.append(
            f"count mismatch: register has {len(register_rows)} row(s), expected {expected_total}"
        )

    return {
        "result": "PASS" if not errors else "FAIL",
        "errors": errors,
        "warnings": warnings,
        "register_rows": len(register_rows),
        "pending_rows": pending_count,
    }


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Validate a review/handoff markdown report.")
    parser.add_argument("report", help="Path to markdown report.")
    parser.add_argument("--require-confirmation", action="store_true", help="Fail if any row is Pending.")
    parser.add_argument("--expected-total", type=int, default=None, help="Expected number of register rows.")
    parser.add_argument("--allow-no-register", action="store_true", help="Skip requiring Findings Register table.")
    args = parser.parse_args(argv)

    text = Path(args.report).read_text(encoding="utf-8")
    res = check_report(
        text,
        require_confirmation=args.require_confirmation,
        expected_total=args.expected_total,
        require_register=not args.allow_no_register,
    )
    print(json.dumps(res, indent=2, ensure_ascii=False))
    return 0 if res["result"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
