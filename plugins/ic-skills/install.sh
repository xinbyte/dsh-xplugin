#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Zero-Python POSIX shell installer for https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills
#
# Natively installs synchronized skill bundles into user-level or project-level
# directories for DeepSeek Harness (dsh), OpenCode (opencode), shared Agent
# Skills (agents), Claude Code (claude), and Cursor (cursor).
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
SKILLS_SRC="${SCRIPT_DIR}/skills"

TARGET_ARG="all"
DEST_ROOT=""
INSTALL_MODE="copy"
DRY_RUN=0
UNINSTALL=0
LIST_ONLY=0
SKILL_FILTERS=""

usage() {
  cat <<'EOF'
Usage: sh install.sh [OPTIONS]

Zero-Python POSIX installer for ic-skills.

Options:
  --target TARGET    Target agent(s): dsh | opencode | agents | claude | cursor | cursor-skills | all
                     Also accepts comma-separated list, e.g. --target dsh,opencode,cursor-skills
                     (default: all)
  --skill NAME       Install/uninstall only the specified skill (repeatable)
  --copy             Copy skill files into target directories (default)
  --link, --symlink  Symlink skill directories/files to this checkout so git pull
                     updates installed skills automatically
  --dest-root DIR    Install into project-level DIR/.<target>/... instead of user home
  --list             List available skills, read/write mode, and file count
  --dry-run          Preview planned operations without modifying disk
  --uninstall        Remove installed skills (handles both copies and symlinks)
  -h, --help         Show this help message and exit

User-level default paths (respecting environment overrides):
  dsh            ${DSH_HOME:-$HOME/.dsh}/skills/<name>
  opencode       ${XDG_CONFIG_HOME:-$HOME/.config}/opencode/skills/<name>
  agents         ${DSH_AGENTS_HOME:-$HOME/.agents}/skills/<name>
  claude         $HOME/.claude/skills/<name>
  cursor         $HOME/.cursor/rules/<name>.mdc
  cursor-skills  $HOME/.cursor/skills/<name>

Project-level paths (when --dest-root DIR is set):
  dsh            DIR/.dsh/skills/<name>
  opencode       DIR/.opencode/skills/<name>
  agents         DIR/.agents/skills/<name>
  claude         DIR/.claude/skills/<name>
  cursor         DIR/.cursor/rules/<name>.mdc
  cursor-skills  DIR/.cursor/skills/<name>
EOF
}

die() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

is_valid_skill_name() {
  case "$1" in
    ''|*[!a-z0-9-]*|-*|*-|*--*) return 1 ;;
    *) return 0 ;;
  esac
}

strip_trailing_slash() {
  _val="$1"
  while [ "$_val" != "/" ] && [ "${_val%/}" != "$_val" ]; do
    _val="${_val%/}"
  done
  printf '%s' "$_val"
}

resolve_dest_root() {
  _raw="$1"
  [ -n "$_raw" ] || die "--dest-root cannot be empty"
  if [ -d "$_raw" ]; then
    (CDPATH= cd -- "$_raw" && pwd)
  else
    _clean="$(strip_trailing_slash "$_raw")"
    case "$_clean" in
      /*) printf '%s' "$_clean" ;;
      *)  printf '%s/%s' "$(pwd)" "${_clean#./}" ;;
    esac
  fi
}

source_dir_for_target() {
  case "$1" in
    dsh)
      if [ -d "${SCRIPT_DIR}/.dsh/skills" ]; then
        printf '%s' "${SCRIPT_DIR}/.dsh/skills"
      else
        printf '%s' "$SKILLS_SRC"
      fi
      ;;
    opencode)
      if [ -d "${SCRIPT_DIR}/.opencode/skills" ]; then
        printf '%s' "${SCRIPT_DIR}/.opencode/skills"
      else
        printf '%s' "$SKILLS_SRC"
      fi
      ;;
    agents)
      if [ -d "${SCRIPT_DIR}/.agents/skills" ]; then
        printf '%s' "${SCRIPT_DIR}/.agents/skills"
      else
        printf '%s' "$SKILLS_SRC"
      fi
      ;;
    claude)
      if [ -d "${SCRIPT_DIR}/.claude/skills" ]; then
        printf '%s' "${SCRIPT_DIR}/.claude/skills"
      else
        printf '%s' "$SKILLS_SRC"
      fi
      ;;
    cursor)
      if [ -d "${SCRIPT_DIR}/.cursor/rules" ]; then
        printf '%s' "${SCRIPT_DIR}/.cursor/rules"
      else
        printf '%s' "$SKILLS_SRC"
      fi
      ;;
    cursor-skills)
      printf '%s' "$SKILLS_SRC"
      ;;
    *)
      die "Unsupported target '$1'"
      ;;
  esac
}

dest_dir_for_target() {
  _target="$1"
  if [ -n "$DEST_ROOT" ]; then
    _base="$(strip_trailing_slash "$DEST_ROOT")"
    [ "$_base" = "/" ] && _base=""
    case "$_target" in
      dsh)           printf '%s/.dsh/skills' "$_base" ;;
      opencode)      printf '%s/.opencode/skills' "$_base" ;;
      agents)        printf '%s/.agents/skills' "$_base" ;;
      claude)        printf '%s/.claude/skills' "$_base" ;;
      cursor)        printf '%s/.cursor/rules' "$_base" ;;
      cursor-skills) printf '%s/.cursor/skills' "$_base" ;;
      *)             die "Unsupported target '$_target'" ;;
    esac
  else
    _home="${HOME:-}"
    [ -n "$_home" ] || die "HOME is not set; pass --dest-root DIR explicitly"
    _home="$(strip_trailing_slash "$_home")"
    case "$_target" in
      dsh)
        _dsh_home="${DSH_HOME:-${_home}/.dsh}"
        printf '%s/skills' "$(strip_trailing_slash "$_dsh_home")"
        ;;
      opencode)
        _xdg_cfg="${XDG_CONFIG_HOME:-${_home}/.config}"
        printf '%s/opencode/skills' "$(strip_trailing_slash "$_xdg_cfg")"
        ;;
      agents)
        _agents_home="${DSH_AGENTS_HOME:-${_home}/.agents}"
        printf '%s/skills' "$(strip_trailing_slash "$_agents_home")"
        ;;
      claude)
        printf '%s/.claude/skills' "$_home"
        ;;
      cursor)
        printf '%s/.cursor/rules' "$_home"
        ;;
      cursor-skills)
        printf '%s/.cursor/skills' "$_home"
        ;;
      *)
        die "Unsupported target '$_target'"
        ;;
    esac
  fi
}

list_source_root() {
  if [ -d "$SKILLS_SRC" ]; then
    printf '%s' "$SKILLS_SRC"
  elif [ -d "${SCRIPT_DIR}/.agents/skills" ]; then
    printf '%s' "${SCRIPT_DIR}/.agents/skills"
  elif [ -d "${SCRIPT_DIR}/.claude/skills" ]; then
    printf '%s' "${SCRIPT_DIR}/.claude/skills"
  else
    printf ''
  fi
}

collect_available_skills() {
  _root="$(list_source_root)"
  [ -n "$_root" ] || return 0
  _avail=""
  for _entry in "$_root"/*; do
    [ -d "$_entry" ] || continue
    [ -f "$_entry/SKILL.md" ] || continue
    _name="$(basename -- "$_entry")"
    case "$_name" in
      .*) continue ;;
    esac
    if [ -z "$_avail" ]; then
      _avail="$_name"
    else
      _avail="$_avail $_name"
    fi
  done
  printf '%s' "$_avail"
}

in_word_list() {
  _needle="$1"
  _haystack="$2"
  for _w in $_haystack; do
    if [ "$_w" = "$_needle" ]; then
      return 0
    fi
  done
  return 1
}

resolve_targets() {
  _raw="$1"
  [ -n "$_raw" ] || die "--target cannot be empty"
  if [ "$_raw" = "all" ]; then
    printf 'claude cursor agents dsh opencode'
    return 0
  fi
  _old_ifs="$IFS"
  IFS=','
  set -f
  set -- $_raw
  set +f
  IFS="$_old_ifs"
  _resolved=""
  for _t in "$@"; do
    case "$_t" in
      dsh|opencode|agents|claude|cursor|cursor-skills)
        if ! in_word_list "$_t" "$_resolved"; then
          if [ -z "$_resolved" ]; then
            _resolved="$_t"
          else
            _resolved="$_resolved $_t"
          fi
        fi
        ;;
      all)
        for _a in claude cursor agents dsh opencode; do
          if ! in_word_list "$_a" "$_resolved"; then
            if [ -z "$_resolved" ]; then
              _resolved="$_a"
            else
              _resolved="$_resolved $_a"
            fi
          fi
        done
        ;;
      *)
        die "Unsupported target '$_t'. Choose: dsh|opencode|agents|claude|cursor|cursor-skills|all"
        ;;
    esac
  done
  [ -n "$_resolved" ] || die "No valid target specified"
  printf '%s' "$_resolved"
}

print_skills_list() {
  _root="$(list_source_root)"
  if [ -z "$_root" ]; then
    printf 'No skills found under %s/skills.\n' "$SCRIPT_DIR"
    return 0
  fi
  _avail="$(collect_available_skills)"
  if [ -z "$_avail" ]; then
    printf 'No skills found under %s.\n' "$_root"
    return 0
  fi
  _total=0
  for _n in $_avail; do
    _total=$((_total + 1))
  done
  printf 'Available skills (%s):\n' "$_total"
  for _n in $_avail; do
    _sdir="$_root/$_n"
    _mode="$(awk '
      NR==1 && $0=="---" { in_fm=1; next }
      in_fm && $0=="---" { exit }
      in_fm && /^mode:/ {
        sub(/^mode:[[:space:]]*/, "")
        gsub(/^["\047]|["\047]$/, "")
        print
        exit
      }
    ' "$_sdir/SKILL.md")"
    [ -n "$_mode" ] || _mode="unknown"
    _count="$(find "$_sdir" -type f ! -path '*/__pycache__/*' ! -name '*.pyc' ! -name '*.pyo' | wc -l | tr -d '[:space:]')"
    printf '  - %-22s %-11s %s file(s)\n' "$_n" "$_mode" "$_count"
  done
}

rel_from_root() {
  _p="$1"
  case "$_p" in
    "${SCRIPT_DIR}/"*) printf '%s' "${_p#${SCRIPT_DIR}/}" ;;
    *) printf '%s' "$_p" ;;
  esac
}

remove_existing_path() {
  _p="$1"
  if [ -L "$_p" ]; then
    rm -f -- "$_p"
  elif [ -d "$_p" ]; then
    rm -rf -- "$_p"
  elif [ -e "$_p" ]; then
    rm -f -- "$_p"
  fi
}

install_dir_entry() {
  _src="$1"
  _dst="$2"
  _label="$(rel_from_root "$_src")"
  if [ "$INSTALL_MODE" = "link" ]; then
    printf '%sLINK     %s -> %s\n' "$PREFIX" "$_label" "$_dst"
    if [ "$DRY_RUN" -eq 0 ]; then
      mkdir -p -- "$(dirname -- "$_dst")"
      remove_existing_path "$_dst"
      ln -s -- "$_src" "$_dst"
    fi
  else
    printf '%sINSTALL  %s -> %s\n' "$PREFIX" "$_label" "$_dst"
    if [ "$DRY_RUN" -eq 0 ]; then
      mkdir -p -- "$(dirname -- "$_dst")"
      remove_existing_path "$_dst"
      cp -R -- "$_src" "$_dst"
      find "$_dst" -type d -name '__pycache__' -prune -exec rm -rf -- {} +
      find "$_dst" -type f \( -name '*.pyc' -o -name '*.pyo' \) -exec rm -f -- {} +
    fi
  fi
}

install_file_entry() {
  _src="$1"
  _dst="$2"
  _label="$(rel_from_root "$_src")"
  if [ "$INSTALL_MODE" = "link" ]; then
    printf '%sLINK     %s -> %s\n' "$PREFIX" "$_label" "$_dst"
    if [ "$DRY_RUN" -eq 0 ]; then
      mkdir -p -- "$(dirname -- "$_dst")"
      remove_existing_path "$_dst"
      ln -s -- "$_src" "$_dst"
    fi
  else
    printf '%sINSTALL  %s -> %s\n' "$PREFIX" "$_label" "$_dst"
    if [ "$DRY_RUN" -eq 0 ]; then
      mkdir -p -- "$(dirname -- "$_dst")"
      remove_existing_path "$_dst"
      cp -p -- "$_src" "$_dst"
    fi
  fi
}

render_cursor_mdc_entry() {
  _skill_dir="$1"
  _skill_name="$2"
  _dst="$3"
  _skill_md="${_skill_dir}/SKILL.md"
  _label="$(rel_from_root "$_skill_md")"
  printf '%sINSTALL  %s -> %s\n' "$PREFIX" "$_label" "$_dst"
  if [ "$DRY_RUN" -eq 0 ]; then
    mkdir -p -- "$(dirname -- "$_dst")"
    remove_existing_path "$_dst"
    _has_rules=0
    [ -f "${_skill_dir}/RULES.md" ] && _has_rules=1
    awk -v sname="$_skill_name" -v has_rules="$_has_rules" '
      BEGIN { in_fm=0; fm_done=0; desc=""; mode="read-write"; ver="1.0.0"; body=""; started=0 }
      NR==1 && $0=="---" { in_fm=1; next }
      in_fm && $0=="---" { in_fm=0; fm_done=1; next }
      in_fm {
        if ($0 ~ /^description:/) {
          val=$0; sub(/^description:[[:space:]]*/, "", val)
          gsub(/^["\047]|["\047]$/, "", val)
          gsub(/"/, "\047", val)
          desc=val
        } else if ($0 ~ /^mode:/) {
          val=$0; sub(/^mode:[[:space:]]*/, "", val)
          gsub(/^["\047]|["\047]$/, "", val)
          mode=val
        } else if ($0 ~ /^version:/) {
          val=$0; sub(/^version:[[:space:]]*/, "", val)
          gsub(/^["\047]|["\047]$/, "", val)
          ver=val
        }
        next
      }
      fm_done {
        if (!started && $0 ~ /^[[:space:]]*$/) next
        started=1
        body = (body == "" ? $0 : body "\n" $0)
      }
      END {
        printf "---\n"
        printf "description: \"%s\"\n", desc
        printf "globs: \"**/*.{sv,v,svh,rdl,sdc,upf,f}\"\n"
        printf "alwaysApply: false\n"
        printf "---\n\n"
        printf "<!-- GENERATED BY install.sh FROM skills/%s/ — DO NOT EDIT DIRECTLY -->\n\n", sname
        printf "# Authority Notice\n"
        if (has_rules == 1) {
          printf "- Source of truth: `skills/%s/SKILL.md` and `skills/%s/RULES.md` (highest authority).\n", sname, sname
        } else {
          printf "- Source of truth: `skills/%s/SKILL.md`.\n", sname
        }
        printf "- Mode: `%s` | Version: `%s`\n\n", mode, ver
        printf "%s\n", body
      }
    ' "$_skill_md" > "$_dst"
  fi
}

remove_entry() {
  _dst="$1"
  if [ -e "$_dst" ] || [ -L "$_dst" ]; then
    _state="PRESENT"
  else
    _state="ABSENT"
  fi
  printf '%sREMOVE   %s (%s)\n' "$PREFIX" "$_dst" "$_state"
  if [ "$DRY_RUN" -eq 0 ] && [ "$_state" = "PRESENT" ]; then
    remove_existing_path "$_dst"
  fi
}

# Parse command-line arguments.
while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      [ $# -ge 2 ] || die "--target requires a value"
      TARGET_ARG="$2"
      shift 2
      ;;
    --target=*)
      TARGET_ARG="${1#--target=}"
      shift
      ;;
    --skill)
      [ $# -ge 2 ] || die "--skill requires a skill name"
      _sk="$2"
      is_valid_skill_name "$_sk" || die "Invalid skill name '$_sk'"
      if ! in_word_list "$_sk" "$SKILL_FILTERS"; then
        if [ -z "$SKILL_FILTERS" ]; then
          SKILL_FILTERS="$_sk"
        else
          SKILL_FILTERS="$SKILL_FILTERS $_sk"
        fi
      fi
      shift 2
      ;;
    --skill=*)
      _sk="${1#--skill=}"
      is_valid_skill_name "$_sk" || die "Invalid skill name '$_sk'"
      if ! in_word_list "$_sk" "$SKILL_FILTERS"; then
        if [ -z "$SKILL_FILTERS" ]; then
          SKILL_FILTERS="$_sk"
        else
          SKILL_FILTERS="$SKILL_FILTERS $_sk"
        fi
      fi
      shift
      ;;
    --dest-root)
      [ $# -ge 2 ] || die "--dest-root requires a directory path"
      DEST_ROOT="$2"
      shift 2
      ;;
    --dest-root=*)
      DEST_ROOT="${1#--dest-root=}"
      shift
      ;;
    --copy)
      INSTALL_MODE="copy"
      shift
      ;;
    --link|--symlink)
      INSTALL_MODE="link"
      shift
      ;;
    --mode)
      [ $# -ge 2 ] || die "--mode requires copy or link"
      case "$2" in
        copy|link) INSTALL_MODE="$2" ;;
        symlink)   INSTALL_MODE="link" ;;
        *) die "Invalid --mode '$2' (expected copy|link)" ;;
      esac
      shift 2
      ;;
    --mode=*)
      _m="${1#--mode=}"
      case "$_m" in
        copy|link) INSTALL_MODE="$_m" ;;
        symlink)   INSTALL_MODE="link" ;;
        *) die "Invalid --mode '$_m' (expected copy|link)" ;;
      esac
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --list)
      LIST_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1 (use --help for usage)"
      ;;
  esac
done

if [ "$LIST_ONLY" -eq 1 ]; then
  print_skills_list
  exit 0
fi

TARGETS="$(resolve_targets "$TARGET_ARG")"

if [ -n "$DEST_ROOT" ]; then
  DEST_ROOT="$(resolve_dest_root "$DEST_ROOT")"
fi

if [ -n "$SKILL_FILTERS" ]; then
  AVAILABLE="$(collect_available_skills)"
  [ -n "$AVAILABLE" ] || die "No skills found under ${SCRIPT_DIR}/skills (or mirrors)"
  _unknown=""
  for _req in $SKILL_FILTERS; do
    if ! in_word_list "$_req" "$AVAILABLE"; then
      if [ -z "$_unknown" ]; then
        _unknown="$_req"
      else
        _unknown="${_unknown}, ${_req}"
      fi
    fi
  done
  if [ -n "$_unknown" ]; then
    _known=""
    for _a in $AVAILABLE; do
      if [ -z "$_known" ]; then
        _known="$_a"
      else
        _known="${_known}, ${_a}"
      fi
    done
    die "Unknown skill(s): ${_unknown}. Available: ${_known}"
  fi
fi

if [ "$DRY_RUN" -eq 1 ]; then
  PREFIX="[DRY-RUN] "
else
  PREFIX=""
fi

COUNT=0
TARGET_LIST=""

for TARGET in $TARGETS; do
  if [ -z "$TARGET_LIST" ]; then
    TARGET_LIST="$TARGET"
  else
    TARGET_LIST="${TARGET_LIST}, ${TARGET}"
  fi

  SRC_BASE="$(source_dir_for_target "$TARGET")"
  DST_BASE="$(dest_dir_for_target "$TARGET")"

  if [ ! -d "$SRC_BASE" ]; then
    die "Source directory missing: ${SRC_BASE}. Run 'python3 tools/sync_targets.py' in the repo first."
  fi

  if [ "$TARGET" = "cursor" ]; then
    if [ "$SRC_BASE" = "${SCRIPT_DIR}/.cursor/rules" ]; then
      for ITEM in "$SRC_BASE"/*.mdc; do
        [ -f "$ITEM" ] || continue
        _base="$(basename -- "$ITEM")"
        _name="${_base%.mdc}"
        is_valid_skill_name "$_name" || continue
        if [ -n "$SKILL_FILTERS" ] && ! in_word_list "$_name" "$SKILL_FILTERS"; then
          continue
        fi
        if [ "$UNINSTALL" -eq 1 ]; then
          remove_entry "${DST_BASE}/${_base}"
        else
          install_file_entry "$ITEM" "${DST_BASE}/${_base}"
        fi
        COUNT=$((COUNT + 1))
      done
    else
      for ITEM in "$SRC_BASE"/*; do
        [ -d "$ITEM" ] || continue
        [ -f "$ITEM/SKILL.md" ] || continue
        _name="$(basename -- "$ITEM")"
        is_valid_skill_name "$_name" || continue
        if [ -n "$SKILL_FILTERS" ] && ! in_word_list "$_name" "$SKILL_FILTERS"; then
          continue
        fi
        if [ "$UNINSTALL" -eq 1 ]; then
          remove_entry "${DST_BASE}/${_name}.mdc"
        else
          render_cursor_mdc_entry "$ITEM" "$_name" "${DST_BASE}/${_name}.mdc"
        fi
        COUNT=$((COUNT + 1))
      done
    fi
  else
    for ITEM in "$SRC_BASE"/*; do
      [ -d "$ITEM" ] || continue
      [ -f "$ITEM/SKILL.md" ] || continue
      _name="$(basename -- "$ITEM")"
      is_valid_skill_name "$_name" || continue
      if [ -n "$SKILL_FILTERS" ] && ! in_word_list "$_name" "$SKILL_FILTERS"; then
        continue
      fi
      if [ "$UNINSTALL" -eq 1 ]; then
        remove_entry "${DST_BASE}/${_name}"
      else
        install_dir_entry "$ITEM" "${DST_BASE}/${_name}"
      fi
      COUNT=$((COUNT + 1))
    done
  fi
done

if [ "$UNINSTALL" -eq 1 ]; then
  VERB="uninstalled"
elif [ "$INSTALL_MODE" = "link" ]; then
  VERB="linked"
else
  VERB="installed"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  MODE_DESC="planned (dry-run, mode=${INSTALL_MODE})"
else
  MODE_DESC="$VERB"
fi

printf 'DONE: %s item(s) %s for target(s): %s.\n' "$COUNT" "$MODE_DESC" "$TARGET_LIST"
