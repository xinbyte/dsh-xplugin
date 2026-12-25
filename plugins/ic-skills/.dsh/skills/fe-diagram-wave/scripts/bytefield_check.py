#!/usr/bin/env python3
"""Bitfield width conservation checker for bytefield-svg / register tables (stdlib only).

Validates JSON bitfield lists ([{"name": "...", "bits": N}] or {"fields": [...]})
AND markdown register tables with MSB:LSB / [msb:lsb] or Width columns:
  - Zero overlapping bits
  - Zero unaccounted gaps
  - Total width strictly equals expected register word width (default 32)
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

RANGE_RE = re.compile(r"\[?\s*(\d+)\s*(?::\s*(\d+))?\s*\]?")


def check_bitfields(fields: Sequence[Dict[str, object]], expected_width: int = 32) -> Dict[str, object]:
    """Validate explicit msb/lsb ranges OR sequential LSB->MSB `bits` widths."""
    errors: List[str] = []
    occupied: Dict[int, str] = {}
    has_explicit_ranges = all("msb" in f and "lsb" in f for f in fields)

    if has_explicit_ranges:
        for f in fields:
            name = str(f.get("name", "<unnamed>"))
            msb = int(f["msb"])  # type: ignore[arg-type]
            lsb = int(f["lsb"])  # type: ignore[arg-type]
            if msb < lsb:
                errors.append(f"field '{name}': invalid range [{msb}:{lsb}] (msb < lsb)")
                continue
            if lsb < 0 or msb >= expected_width:
                errors.append(f"field '{name}': range [{msb}:{lsb}] outside word [0:{expected_width - 1}]")
            for bit in range(lsb, msb + 1):
                if bit in occupied:
                    errors.append(f"bit {bit} overlap between '{occupied[bit]}' and '{name}'")
                else:
                    occupied[bit] = name

        gaps = [b for b in range(expected_width) if b not in occupied]
        if gaps:
            errors.append(f"unaccounted gap bit(s): {gaps}")
        total = len(occupied)
    else:
        total = 0
        for f in fields:
            name = str(f.get("name", "<unnamed>"))
            w = int(f.get("bits", f.get("width", 0)))  # type: ignore[arg-type]
            if w <= 0:
                errors.append(f"field '{name}': width must be > 0 (got {w})")
                continue
            total += w
        if total != expected_width:
            errors.append(f"total bit width {total} != expected word width {expected_width}")

    return {
        "result": "PASS" if not errors else "FAIL",
        "expected_width": expected_width,
        "computed_width": total,
        "field_count": len(fields),
        "errors": errors,
    }


def parse_markdown_reg_table(text: str) -> List[Dict[str, object]]:
    """Extract fields from a markdown table having Field/Name and Bits/Range columns."""
    lines = text.splitlines()
    fields: List[Dict[str, object]] = []
    for i in range(len(lines) - 2):
        hdr = lines[i].strip()
        sep = lines[i + 1].strip()
        if not (hdr.startswith("|") and sep.startswith("|") and "--" in sep):
            continue
        cols = [c.strip().lower() for c in hdr.strip("|").split("|")]
        name_idx = next((idx for idx, c in enumerate(cols) if c in ("field", "name", "signal")), None)
        bits_idx = next((idx for idx, c in enumerate(cols) if c in ("bits", "range", "msb:lsb")), None)
        if name_idx is None or bits_idx is None:
            continue
        j = i + 2
        while j < len(lines) and lines[j].strip().startswith("|"):
            cells = [c.strip() for c in lines[j].strip().strip("|").split("|")]
            if len(cells) > max(name_idx, bits_idx):
                m = RANGE_RE.fullmatch(cells[bits_idx])
                if m:
                    msb = int(m.group(1))
                    lsb = int(m.group(2)) if m.group(2) is not None else msb
                    fields.append({"name": cells[name_idx], "msb": msb, "lsb": lsb})
            j += 1
        if fields:
            return fields
    return fields


def load_fields(path: Path) -> Tuple[List[Dict[str, object]], Optional[int]]:
    raw = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".json":
        data = json.loads(raw)
        if isinstance(data, list):
            return data, None
        if isinstance(data, dict):
            return list(data.get("fields", data.get("reg", []))), data.get("width")
    return parse_markdown_reg_table(raw), None


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Verify register/bytefield bit-width conservation.")
    parser.add_argument("input", help="Path to JSON bitfield spec or Markdown register table.")
    parser.add_argument("--width", type=int, default=32, help="Expected register/word width (default 32).")
    args = parser.parse_args(argv)

    fields, file_width = load_fields(Path(args.input))
    expected = int(file_width) if file_width else args.width
    res = check_bitfields(fields, expected_width=expected)
    print(json.dumps(res, indent=2, ensure_ascii=False))
    return 0 if res["result"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
