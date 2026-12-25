#!/usr/bin/env python3
"""Zero-dependency repository validator for https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills.

Checks:
1. Required root files and shared knowledge base files exist.
2. License is Apache-2.0 and no BSL-1.1 / GPL source contamination markers exist.
3. No forbidden out-of-scope skills (PD/P&R/CTS/LVS/DRC/AMS/UVM).
4. Every skill under skills/<name>/ satisfies:
   - SKILL.md exists, <= 150 lines, valid YAML frontmatter with required keys.
   - mode is read-only or read-write.
   - SKILL.md contains Use when / Do NOT use when sections.
   - RULES.md exists with permanent unique rule IDs, MUST/MUST NOT, Why, Check.
   - references/ and templates/ directories exist and are non-empty.
5. Relative markdown links inside docs/skills resolve to existing files.
6. Python modules under engine/ and tools/ import only Python standard library.
7. Zero leftover placeholder markers (TODO / TBD / FILL) in deliverable files.
"""

from __future__ import annotations

import argparse
import ast
import re
import sys
from pathlib import Path
from typing import Dict, List, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent

REQUIRED_ROOT_FILES = [
    "LICENSE",
    "README.md",
    "INSTALL.md",
    "ARCHITECTURE.md",
    "CONTRIBUTING.md",
]

REQUIRED_SHARED_FILES = [
    "shared/glossary.md",
    "shared/sv_coding_style.md",
    "shared/fe_anti_patterns.md",
    "shared/bus_protocol_rules.md",
    "shared/failure_recovery.md",
    "shared/toolchain_priority.md",
    "shared/human_in_the_loop.md",
]

EXPECTED_SKILLS = [
    "fe-spec-arch",
    "fe-diagram-wave",
    "fe-csr-rdl",
    "fe-bus-protocol",
    "fe-rtl-design",
    "fe-lint-gate",
    "fe-synth-readiness",
    "fe-cdc-rdc-review",
    "fe-lowpower-upf",
    "fe-soc-integrate",
    "fe-sdc-intent",
    "fe-review-handoff",
    "fe-unit-smoke-tb",
]

READ_ONLY_SKILLS = {
    "fe-lint-gate",
    "fe-synth-readiness",
    "fe-cdc-rdc-review",
    "fe-review-handoff",
}

FORBIDDEN_SKILL_TOKENS = {
    "pnr",
    "cts",
    "floorplan",
    "drc",
    "lvs",
    "gds",
    "uvm",
    "analog",
    "spice",
    "rf",
    "ams",
}

REQUIRED_FRONTMATTER_KEYS = [
    "name",
    "description",
    "version",
    "mode",
    "tools_required",
    "tools_optional",
]

MAX_SKILL_LINES = 150
MAX_DESCRIPTION_LEN = 500
SKILL_NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
GENERATED_DIRS = {".agents", ".claude", ".cursor", ".dsh", ".opencode", ".git", "__pycache__"}

PLACEHOLDER_PATTERNS = [
    re.compile(r"\bTODO\b"),
    re.compile(r"\bTBD\b"),
    re.compile(r"\[FILL\]"),
    re.compile(r"<\s*FILL\s*>"),
    re.compile(r"\bFILL_ME\b"),
]

# Files allowed to mention placeholder keywords when describing the checker rule itself.
PLACEHOLDER_EXEMPT_FILES = {
    "tools/validate_repo.py",
    "engine/report_checker.py",
    "tests/test_engine_report_checker.py",
    "CONTRIBUTING.md",
    "skills/fe-lint-gate/RULES.md",
    "skills/fe-lint-gate/SKILL.md",
    "skills/fe-cdc-rdc-review/RULES.md",
    "skills/fe-review-handoff/RULES.md",
    "skills/fe-review-handoff/SKILL.md",
}

# Patterns that should never appear as license headers in repo source files.
FORBIDDEN_LICENSE_HEADERS = [
    re.compile(r"SPDX-License-Identifier:\s*(BSL-1\.1|GPL-|AGPL-|LGPL-)", re.IGNORECASE),
    re.compile(r"Business Source License 1\.1", re.IGNORECASE),
]

STDLIB_MODULES: Set[str] = set(getattr(sys, "stdlib_module_names", ()))
LOCAL_PACKAGE_NAMES = {"engine", "tools", "install"}

RULE_ID_RE = re.compile(r"^\s*[-*]\s+\*\*([A-Z][A-Z0-9]*-[A-Z0-9]+-\d{3})\b")
MD_LINK_RE = re.compile(r"\[[^\]]+\]\(([^)#]+)(?:#[^)]*)?\)")
FENCE_RE = re.compile(r"^\s*```")


def parse_frontmatter(text: str) -> Tuple[Dict[str, object], str, List[str]]:
    """Minimal stdlib YAML frontmatter parser for SKILL.md files."""
    errors: List[str] = []
    if not text.startswith("---\n"):
        return {}, text, ["missing opening YAML frontmatter delimiter '---'"]
    end_idx = text.find("\n---\n", 4)
    if end_idx == -1:
        return {}, text, ["missing closing YAML frontmatter delimiter '---'"]

    raw_yaml = text[4:end_idx]
    body = text[end_idx + 5 :]
    data: Dict[str, object] = {}
    current_list_key: str | None = None

    for lineno, raw_line in enumerate(raw_yaml.splitlines(), start=2):
        line = raw_line.rstrip()
        if not line or line.lstrip().startswith("#"):
            continue
        if line.startswith("  - ") or line.startswith("- "):
            if current_list_key is None:
                errors.append(f"line {lineno}: list item without parent key: {line}")
                continue
            item = line.split("-", 1)[1].strip().strip('"').strip("'")
            assert isinstance(data[current_list_key], list)
            data[current_list_key].append(item)
            continue

        if ":" not in line:
            errors.append(f"line {lineno}: invalid frontmatter entry: {line}")
            continue
        key, val = line.split(":", 1)
        key = key.strip()
        val = val.strip()
        if not key:
            errors.append(f"line {lineno}: empty frontmatter key")
            continue
        if val == "":
            data[key] = []
            current_list_key = key
        elif val.startswith("[") and val.endswith("]"):
            inner = val[1:-1].strip()
            if not inner:
                data[key] = []
            else:
                data[key] = [
                    x.strip().strip('"').strip("'") for x in inner.split(",") if x.strip()
                ]
            current_list_key = None
        else:
            data[key] = val.strip('"').strip("'")
            current_list_key = None

    return data, body, errors


def check_rules_file(rules_path: Path, seen_ids: Dict[str, Path]) -> List[str]:
    errors: List[str] = []
    text = rules_path.read_text(encoding="utf-8")
    lines = text.splitlines()
    rule_blocks: List[Tuple[str, str]] = []
    current_id: str | None = None
    current_buf: List[str] = []

    for line in lines:
        m = RULE_ID_RE.match(line)
        if m:
            if current_id is not None:
                rule_blocks.append((current_id, "\n".join(current_buf)))
            current_id = m.group(1)
            current_buf = [line]
        elif current_id is not None:
            if line.startswith("## ") or (line.startswith("- **") and not m):
                rule_blocks.append((current_id, "\n".join(current_buf)))
                current_id = None
                current_buf = []
            else:
                current_buf.append(line)

    if current_id is not None:
        rule_blocks.append((current_id, "\n".join(current_buf)))

    if not rule_blocks:
        errors.append(f"{rules_path.relative_to(ROOT)}: no numbered rules (e.g. FE-XXX-001) found")
        return errors

    for rid, block in rule_blocks:
        if rid in seen_ids:
            errors.append(
                f"{rules_path.relative_to(ROOT)}: duplicate rule ID '{rid}' "
                f"(already defined in {seen_ids[rid].relative_to(ROOT)})"
            )
        else:
            seen_ids[rid] = rules_path

        if "MUST" not in block:
            errors.append(f"{rules_path.relative_to(ROOT)}: rule {rid} missing MUST / MUST NOT")
        if "Why" not in block and "原因" not in block:
            errors.append(f"{rules_path.relative_to(ROOT)}: rule {rid} missing Why clause")
        if "Check" not in block and "检查" not in block:
            errors.append(f"{rules_path.relative_to(ROOT)}: rule {rid} missing Check clause")

    return errors


def check_skill_dir(skill_dir: Path, seen_ids: Dict[str, Path]) -> List[str]:
    errors: List[str] = []
    rel = skill_dir.relative_to(ROOT)
    name = skill_dir.name

    if not SKILL_NAME_RE.fullmatch(name):
        errors.append(
            f"{rel}: skill directory name '{name}' must be kebab-case (DSH/OpenCode requirement)"
        )

    tokens = set(re.split(r"[-_]", name.lower()))
    bad = tokens & FORBIDDEN_SKILL_TOKENS
    if bad:
        errors.append(f"{rel}: out-of-scope skill token(s) {sorted(bad)}")

    skill_md = skill_dir / "SKILL.md"
    rules_md = skill_dir / "RULES.md"
    refs_dir = skill_dir / "references"
    tpl_dir = skill_dir / "templates"

    nested_skill_mds = [
        p.relative_to(ROOT).as_posix()
        for p in sorted(skill_dir.rglob("SKILL.md"))
        if p != skill_md
    ]
    if nested_skill_mds:
        errors.append(
            f"{rel}: nested SKILL.md not supported by DSH/OpenCode flat bundle discovery: "
            f"{nested_skill_mds}"
        )

    if not skill_md.is_file():
        errors.append(f"{rel}: missing SKILL.md")
    else:
        content = skill_md.read_text(encoding="utf-8")
        line_count = len(content.splitlines())
        if line_count > MAX_SKILL_LINES:
            errors.append(f"{rel}/SKILL.md: {line_count} lines exceeds limit {MAX_SKILL_LINES}")

        fm, body, fm_errs = parse_frontmatter(content)
        for e in fm_errs:
            errors.append(f"{rel}/SKILL.md: frontmatter: {e}")

        for key in REQUIRED_FRONTMATTER_KEYS:
            if key not in fm:
                errors.append(f"{rel}/SKILL.md: missing frontmatter key '{key}'")

        desc = str(fm.get("description", ""))
        if len(desc) >= MAX_DESCRIPTION_LEN:
            errors.append(
                f"{rel}/SKILL.md: description length {len(desc)} >= {MAX_DESCRIPTION_LEN} "
                f"(DSH catalogDescriptionMaxLength limit)"
            )

        if fm.get("name") != name:
            errors.append(
                f"{rel}/SKILL.md: frontmatter name '{fm.get('name')}' != dir name '{name}'"
            )

        mode = fm.get("mode")
        if mode not in ("read-only", "read-write"):
            errors.append(f"{rel}/SKILL.md: invalid mode '{mode}' (expected read-only|read-write)")
        if name in READ_ONLY_SKILLS and mode != "read-only":
            errors.append(f"{rel}/SKILL.md: skill '{name}' MUST declare mode: read-only")

        if "Use when" not in body and "何时使用" not in body:
            errors.append(f"{rel}/SKILL.md: missing 'Use when' trigger section")
        if "Do NOT use when" not in body and "何时不使用" not in body:
            errors.append(f"{rel}/SKILL.md: missing 'Do NOT use when' boundary section")

    if not rules_md.is_file():
        errors.append(f"{rel}: missing RULES.md")
    else:
        errors.extend(check_rules_file(rules_md, seen_ids))

    if not refs_dir.is_dir() or not any(refs_dir.iterdir()):
        errors.append(f"{rel}: missing or empty references/ directory")
    if not tpl_dir.is_dir() or not any(tpl_dir.iterdir()):
        errors.append(f"{rel}: missing or empty templates/ directory")

    return errors


def check_markdown_links(md_path: Path) -> List[str]:
    errors: List[str] = []
    text = md_path.read_text(encoding="utf-8")
    in_fence = False
    for lineno, line in enumerate(text.splitlines(), start=1):
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for m in MD_LINK_RE.finditer(line):
            target = m.group(1).strip()
            if not target or target.startswith(("http://", "https://", "mailto:", "file://", "#")):
                continue
            if any(ch in target for ch in ("<", ">", "*", "{", "}")):
                continue
            resolved = (md_path.parent / target).resolve()
            if not resolved.exists():
                errors.append(
                    f"{md_path.relative_to(ROOT)}:{lineno}: broken link '{target}'"
                )
    return errors


def check_stdlib_only(py_path: Path) -> List[str]:
    errors: List[str] = []
    source = py_path.read_text(encoding="utf-8")
    try:
        tree = ast.parse(source, filename=str(py_path))
    except SyntaxError as exc:
        return [f"{py_path.relative_to(ROOT)}: syntax error: {exc}"]

    for node in ast.walk(tree):
        top_mod: str | None = None
        if isinstance(node, ast.Import):
            for alias in node.names:
                top_mod = alias.name.split(".")[0]
                if top_mod not in STDLIB_MODULES and top_mod not in LOCAL_PACKAGE_NAMES:
                    errors.append(
                        f"{py_path.relative_to(ROOT)}:{node.lineno}: "
                        f"non-stdlib import '{alias.name}'"
                    )
        elif isinstance(node, ast.ImportFrom):
            if node.level > 0 or not node.module:
                continue
            top_mod = node.module.split(".")[0]
            if top_mod not in STDLIB_MODULES and top_mod not in LOCAL_PACKAGE_NAMES:
                errors.append(
                    f"{py_path.relative_to(ROOT)}:{node.lineno}: "
                    f"non-stdlib import 'from {node.module} import ...'"
                )
    return errors


def check_placeholders_and_licenses(path: Path) -> List[str]:
    errors: List[str] = []
    rel = path.relative_to(ROOT).as_posix()
    text = path.read_text(encoding="utf-8", errors="ignore")

    for pat in FORBIDDEN_LICENSE_HEADERS:
        if pat.search(text):
            errors.append(f"{rel}: forbidden license header match: {pat.pattern}")

    if rel in PLACEHOLDER_EXEMPT_FILES:
        return errors
    if rel.startswith("tests/fixtures/"):
        return errors

    for lineno, line in enumerate(text.splitlines(), start=1):
        for pat in PLACEHOLDER_PATTERNS:
            if pat.search(line):
                errors.append(
                    f"{rel}:{lineno}: leftover placeholder marker ({pat.pattern}): {line.strip()}"
                )
    return errors


def iter_repo_files(extensions: Tuple[str, ...]) -> List[Path]:
    result: List[Path] = []
    for p in sorted(ROOT.rglob("*")):
        if not p.is_file():
            continue
        parts = set(p.relative_to(ROOT).parts)
        if parts & GENERATED_DIRS:
            continue
        if p.suffix in extensions:
            result.append(p)
    return result


def check_evals_yaml(evals_path: Path, expected_skills: List[str]) -> List[str]:
    """Minimal stdlib parser validating evals/cases.yaml coverage across all skills."""
    errors: List[str] = []
    if not evals_path.is_file():
        return [f"missing eval suite file: {evals_path.relative_to(ROOT)}"]

    cases: List[Dict[str, str]] = []
    current: Dict[str, str] | None = None
    for raw_line in evals_path.read_text(encoding="utf-8").splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("- id:"):
            if current is not None:
                cases.append(current)
            current = {"id": stripped.split(":", 1)[1].strip()}
        elif current is not None and ":" in stripped:
            k, v = stripped.split(":", 1)
            current[k.strip()] = v.strip().strip('"').strip("'")
    if current is not None:
        cases.append(current)

    seen_case_ids: Set[str] = set()
    by_skill: Dict[str, Set[str]] = {s: set() for s in expected_skills}
    for c in cases:
        cid = c.get("id", "")
        if not cid or cid in seen_case_ids:
            errors.append(f"evals/cases.yaml: missing or duplicate case id '{cid}'")
        seen_case_ids.add(cid)
        sk = c.get("skill", "")
        kind = c.get("kind", "")
        if sk not in by_skill:
            errors.append(f"evals/cases.yaml: case '{cid}' references unknown skill '{sk}'")
        else:
            by_skill[sk].add(kind)
        if not c.get("prompt"):
            errors.append(f"evals/cases.yaml: case '{cid}' missing prompt")

    for sk in expected_skills:
        kinds = by_skill[sk]
        if "positive" not in kinds:
            errors.append(f"evals/cases.yaml: skill '{sk}' missing 'positive' case")
        if "reject_out_of_scope" not in kinds:
            errors.append(f"evals/cases.yaml: skill '{sk}' missing 'reject_out_of_scope' case")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate ic-skills repository invariants.")
    parser.add_argument(
        "--require-all-skills",
        action="store_true",
        help="Fail unless all 13 expected FE skills exist under skills/.",
    )
    args = parser.parse_args()

    errors: List[str] = []

    for rel in REQUIRED_ROOT_FILES + REQUIRED_SHARED_FILES:
        if not (ROOT / rel).is_file():
            errors.append(f"missing required file: {rel}")

    lic_path = ROOT / "LICENSE"
    if lic_path.is_file():
        lic_text = lic_path.read_text(encoding="utf-8")
        if "Apache License" not in lic_text or "Version 2.0" not in lic_text:
            errors.append("LICENSE must be Apache License Version 2.0")

    skills_root = ROOT / "skills"
    seen_ids: Dict[str, Path] = {}
    found_skills: List[str] = []
    if skills_root.is_dir():
        for entry in sorted(skills_root.iterdir()):
            if entry.is_dir() and not entry.name.startswith("."):
                found_skills.append(entry.name)
                errors.extend(check_skill_dir(entry, seen_ids))

    if args.require_all_skills:
        missing = [s for s in EXPECTED_SKILLS if s not in found_skills]
        if missing:
            errors.append(f"missing expected skill(s): {missing}")
        errors.extend(check_evals_yaml(ROOT / "evals" / "cases.yaml", EXPECTED_SKILLS))
    elif (ROOT / "evals" / "cases.yaml").is_file():
        errors.extend(check_evals_yaml(ROOT / "evals" / "cases.yaml", EXPECTED_SKILLS))

    # Validate Python files (stdlib-only for engine/, tools/, and skill scripts).
    for py_path in iter_repo_files((".py",)):
        rel = py_path.relative_to(ROOT).as_posix()
        if rel.startswith(("engine/", "tools/", "skills/")) or rel == "install.py":
            errors.extend(check_stdlib_only(py_path))
        elif rel.startswith("tests/"):
            errors.extend(check_stdlib_only(py_path))

    # Validate markdown links & placeholders/licenses.
    for md_path in iter_repo_files((".md",)):
        errors.extend(check_markdown_links(md_path))
        errors.extend(check_placeholders_and_licenses(md_path))

    for src_path in iter_repo_files((".py", ".sv", ".sh", ".json", ".yml", ".yaml", ".sdc", ".upf", ".rdl")):
        errors.extend(check_placeholders_and_licenses(src_path))

    if errors:
        print(f"VALIDATION FAILED ({len(errors)} error(s)):")
        for err in errors:
            print(f"  - {err}")
        return 1

    print(
        f"VALIDATION PASSED: {len(found_skills)} skill(s) checked, "
        f"{len(seen_ids)} unique rule ID(s), 0 errors."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
