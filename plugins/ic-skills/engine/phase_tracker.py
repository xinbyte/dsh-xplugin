#!/usr/bin/env python3
"""Cross-phase diagnostic tracking, deduplication, and 3-round circuit breaker.

Matches violations across revisions by stable fingerprint (NEVER by line number)
and classifies each as: new | remaining | reopened | fixed.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set

from engine.diag_parser import SEVERITY_ORDER


def compute_phase_delta(
    current_diags: Sequence[Dict[str, object]],
    prev_active_fps: Set[str],
    all_seen_fps: Set[str],
) -> Dict[str, object]:
    """Classify current and historical fingerprints into new/remaining/reopened/fixed."""
    current_by_fp: Dict[str, List[Dict[str, object]]] = defaultdict(list)
    for d in current_diags:
        fp = str(d["fingerprint"])
        current_by_fp[fp].append(d)

    current_fps = set(current_by_fp.keys())
    remaining = sorted(current_fps & prev_active_fps)
    fixed = sorted(prev_active_fps - current_fps)
    brand_new_or_reopened = current_fps - prev_active_fps
    reopened = sorted(brand_new_or_reopened & all_seen_fps)
    new = sorted(brand_new_or_reopened - all_seen_fps)

    sev_counts: Dict[str, int] = Counter()
    rule_counts: Dict[str, int] = Counter()
    file_counts: Dict[str, int] = Counter()
    for d in current_diags:
        sev_counts[str(d.get("severity", "warning"))] += 1
        rule_counts[str(d.get("rule", "unknown"))] += 1
        fname = Path(str(d.get("file", ""))).name if d.get("file") else "<none>"
        file_counts[fname] += 1

    return {
        "total_occurrences": len(current_diags),
        "unique_fingerprints": len(current_fps),
        "by_severity": dict(sorted(sev_counts.items(), key=lambda kv: SEVERITY_ORDER.get(kv[0], 9))),
        "by_rule": dict(sorted(rule_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
        "by_file": dict(sorted(file_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
        "new": new,
        "remaining": remaining,
        "reopened": reopened,
        "fixed": fixed,
        "counts_delta": {
            "new": len(new),
            "remaining": len(remaining),
            "reopened": len(reopened),
            "fixed": len(fixed),
        },
        "active_fingerprints": sorted(current_fps),
    }


def group_by_rule_and_file(diags: Sequence[Dict[str, object]]) -> List[Dict[str, object]]:
    """Group diagnostics deterministically by (severity, rule, file)."""
    buckets: Dict[tuple, List[Dict[str, object]]] = defaultdict(list)
    for d in diags:
        key = (
            str(d.get("severity", "warning")),
            str(d.get("rule", "unknown")),
            Path(str(d.get("file", ""))).name if d.get("file") else "<none>",
        )
        buckets[key].append(d)

    ordered_keys = sorted(
        buckets.keys(),
        key=lambda k: (SEVERITY_ORDER.get(k[0], 9), -len(buckets[k]), k[1], k[2]),
    )
    groups: List[Dict[str, object]] = []
    for idx, (sev, rule, fname) in enumerate(ordered_keys, start=1):
        items = buckets[(sev, rule, fname)]
        groups.append(
            {
                "id": f"G{idx:02d}",
                "severity": sev,
                "rule": rule,
                "file": fname,
                "count": len(items),
                "fingerprints": sorted({str(it["fingerprint"]) for it in items}),
                "locations": [f"{it.get('file', '')}:{it.get('line', 0)}" for it in items],
            }
        )
    return groups


def is_non_converging(phases: Sequence[Dict[str, object]], max_rounds: int = 3) -> bool:
    """Return True if the last `max_rounds` phases failed to strictly reduce unique findings."""
    if len(phases) < max_rounds:
        return False
    recent = [int(p["unique_fingerprints"]) for p in phases[-max_rounds:]]
    if recent[-1] == 0:
        return False
    return all(recent[i] >= recent[i - 1] for i in range(1, len(recent)))


def record_phase(
    state: Dict[str, object],
    phase_name: str,
    rtl_sha256: str,
    diags: Sequence[Dict[str, object]],
    reason: Optional[str] = None,
) -> Dict[str, object]:
    """Append a new phase to state (refuses duplicate RTL hash without explicit reason)."""
    phases: List[Dict[str, object]] = list(state.get("phases", []))  # type: ignore[arg-type]
    if phases and phases[-1].get("rtl_sha256") == rtl_sha256 and not reason:
        raise ValueError(
            "RTL fingerprint is unchanged since the previous phase; pass a setup-change reason."
        )

    prev_active: Set[str] = set(phases[-1].get("active_fingerprints", [])) if phases else set()
    all_seen: Set[str] = set(state.get("all_seen_fingerprints", []))  # type: ignore[arg-type]

    delta = compute_phase_delta(diags, prev_active, all_seen)
    phase_entry: Dict[str, object] = {
        "phase": phase_name,
        "rtl_sha256": rtl_sha256,
        "reason": reason or "rtl_revision",
        "groups": group_by_rule_and_file(diags),
        **delta,
    }
    phases.append(phase_entry)

    updated_seen = sorted(all_seen | set(delta["active_fingerprints"]))  # type: ignore[arg-type]
    records: Dict[str, Dict[str, object]] = dict(state.get("records", {}))  # type: ignore[arg-type]
    for d in diags:
        fp = str(d["fingerprint"])
        records.setdefault(
            fp,
            {
                "fingerprint": fp,
                "tool": d.get("tool", ""),
                "rule": d.get("rule", ""),
                "severity": d.get("severity", ""),
                "file": Path(str(d.get("file", ""))).name if d.get("file") else "",
                "object": d.get("obj", ""),
                "message_template": d.get("message_template", ""),
                "statuses": {},
            },
        )

    for fp, rec in records.items():
        statuses = dict(rec.get("statuses", {}))
        if fp in delta["new"]:  # type: ignore[operator]
            statuses[phase_name] = "new"
        elif fp in delta["remaining"]:  # type: ignore[operator]
            statuses[phase_name] = "remaining"
        elif fp in delta["reopened"]:  # type: ignore[operator]
            statuses[phase_name] = "reopened"
        elif fp in delta["fixed"]:  # type: ignore[operator]
            statuses[phase_name] = "fixed"
        else:
            statuses[phase_name] = ""
        rec["statuses"] = statuses

    new_state: Dict[str, object] = {
        "schema_version": 1,
        "phases": phases,
        "all_seen_fingerprints": updated_seen,
        "records": records,
        "non_converging": is_non_converging(phases),
    }
    return new_state


def export_ledger_csv(state: Dict[str, object]) -> str:
    """Render deterministic CSV ledger across all tracked phases."""
    phases: List[Dict[str, object]] = list(state.get("phases", []))  # type: ignore[arg-type]
    phase_names = [str(p["phase"]) for p in phases]
    records: Dict[str, Dict[str, object]] = dict(state.get("records", {}))  # type: ignore[arg-type]

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        ["fingerprint", "tool", "rule", "severity", "file", "object", "message_template"]
        + phase_names
    )
    for fp in sorted(records.keys()):
        r = records[fp]
        statuses = r.get("statuses", {})
        writer.writerow(
            [
                fp,
                r.get("tool", ""),
                r.get("rule", ""),
                r.get("severity", ""),
                r.get("file", ""),
                r.get("object", ""),
                r.get("message_template", ""),
            ]
            + [statuses.get(pn, "") for pn in phase_names]  # type: ignore[union-attr]
        )
    return buf.getvalue()


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Track lint/review diagnostics across phases.")
    parser.add_argument("--state", required=True, help="Path to lint_state.json.")
    parser.add_argument("--phase", required=True, help="Phase label (e.g. phase_01).")
    parser.add_argument("--rtl-sha256", required=True, help="Combined SHA-256 of input RTL.")
    parser.add_argument("--diags", required=True, help="Parsed diagnostics JSON from diag_parser.py.")
    parser.add_argument("--reason", default=None, help="Required if RTL hash matches previous phase.")
    parser.add_argument("--ledger-out", default=None, help="Optional CSV ledger output path.")
    args = parser.parse_args(argv)

    state_path = Path(args.state)
    state = json.loads(state_path.read_text(encoding="utf-8")) if state_path.is_file() else {}
    diags_payload = json.loads(Path(args.diags).read_text(encoding="utf-8"))
    diags = diags_payload.get("diagnostics", diags_payload)

    updated = record_phase(state, args.phase, args.rtl_sha256, diags, reason=args.reason)
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(updated, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    if args.ledger_out:
        Path(args.ledger_out).write_text(export_ledger_csv(updated), encoding="utf-8")

    latest = updated["phases"][-1]  # type: ignore[index]
    print(
        json.dumps(
            {
                "phase": args.phase,
                "unique_fingerprints": latest["unique_fingerprints"],
                "counts_delta": latest["counts_delta"],
                "non_converging": updated["non_converging"],
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
