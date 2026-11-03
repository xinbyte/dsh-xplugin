#!/bin/bash
set -u

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PLUGIN_DIR=$(cd "$SCRIPT_DIR/../.." && pwd)
REPO_ROOT=$(cd "$PLUGIN_DIR/../.." && pwd)
FIX="$SCRIPT_DIR/fixtures"

VERSION=$(node -p "require('$PLUGIN_DIR/package.json').version")
BUNDLE=${1:-"$REPO_ROOT/dist/dsh-content-guard-$VERSION.tgz"}

DSH_MODULES=${DSH_MODULES:-$(npm root -g 2>/dev/null || true)}
BIN="$DSH_MODULES/@deepseek-ai/dsh/lib/bin.js"
if [ ! -f "$BIN" ]; then
  echo "TARBALL_ACCEPT_FAIL: 找不到 DSH 运行时 $BIN"
  exit 1
fi
if [ ! -f "$BUNDLE" ]; then
  echo "TARBALL_ACCEPT_FAIL: 找不到 tarball $BUNDLE"
  exit 1
fi

BASE="/tmp/cg-tarball-$$"
HOME_DIR="$BASE/home"
USER_HOME="$BASE/user-home"
STORE="$BASE/pnpm-store"
PATCHE="$BASE/patches"
CWD="$BASE/cwd"
mkdir -p "$HOME_DIR" "$USER_HOME" "$STORE" "$PATCHE" "$CWD"
export HOME="$USER_HOME"
export DSH_HOME="$HOME_DIR"
export DSH_PERMISSION_MODE=workspace-write
export DSH_TELEMETRY_DISABLED=1
unset DSH_PROFILE DSH_SESSION_ID 2>/dev/null || true
cd "$CWD" || exit 1
run() { node --expose-internals "$BIN" "$@"; }

cat > "$PATCHE/base.yml" <<EOF
- id: agent-default-model
  config:
    provider: fake
    model: fake-e2e
- id: session-title-llm
  disabled: true
EOF
cat > "$PATCHE/block.yml" <<EOF
- id: content-guard
  config:
    mode: block
    timeoutMs: 5000
EOF
cat > "$PATCHE/ask-allow.yml" <<EOF
- id: content-guard
  config:
    mode: ask
    timeoutMs: 5000
- insert:
    - id: e2e-fake-answerer
      name: '$FIX/fake-answerer/index.js'
EOF

SENSITIVE='E2E tarball acceptance, not a real key: -----BEGIN RSA PRIVATE KEY----- MIIEowIBAAKCAQEAAbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/MIIEowIBAAKCAQEAe2eTarballSyntheticBody0123456789+/ -----END RSA PRIVATE KEY-----'
BENIGN='E2E tarball acceptance: reply with exactly FAKE_OK.'
FALSE_POSITIVE='E2E false-positive corpus: password: process.env.DB_PASSWORD ; cat ~/.ssh/config ; AKIAIOSFODNN7EXAMPLE ; cat README.md | grep id_rsa ; docs say -----BEGIN RSA PRIVATE KEY----- (body omitted)'

echo "### 0. inputs"
echo "bundle: $BUNDLE"
echo "dsh   : $BIN"

echo "### 1. create isolated profile"
run --profile tarball --from-default-profile headless --dump-config > /dev/null || { echo "PROFILE_FAIL"; exit 1; }
echo "profile ok: $DSH_HOME/profiles/tarball"

echo "### 2. install packed tarball + fake provider"
run plugin --profile tarball add "$BUNDLE" --store-dir "$STORE" || { echo "INSTALL_FAIL"; exit 1; }
run plugin --profile tarball add "$FIX/fake-provider" --store-dir "$STORE" || { echo "INSTALL_FAKE_FAIL"; exit 1; }
echo "installed:"; ls -1 "$HOME_DIR/profiles/tarball/node_modules" | grep -E 'content-guard|fake-provider' || true

echo "### 3. composed config row"
if run --profile tarball --dump-config | grep -q 'id: content-guard'; then
  echo "DUMP_OK: content-guard row present"
  run --profile tarball --dump-config | grep -A 3 'id: content-guard' | head -6
else
  echo "DUMP_FAIL: content-guard row missing"; exit 1
fi

echo "### 4. block scenario (mode=block): expect exit 1 + CONTENT_GUARD_BLOCKED, adapter not called"
OUT=$(run --profile tarball --patch "$PATCHE/base.yml" --patch "$PATCHE/block.yml" --json "$SENSITIVE" 2>&1)
CODE=$?
echo "$OUT" | tail -3
echo "exit=$CODE"
echo "$OUT" | grep -q 'CONTENT_GUARD_BLOCKED' || { echo "BLOCK_FAIL"; exit 1; }
[ "$CODE" -ne 0 ] || { echo "BLOCK_EXIT_FAIL"; exit 1; }
echo "BLOCK_OK"

echo "### 5. benign scenario: expect exit 0 + FAKE_OK"
OUT=$(run --profile tarball --patch "$PATCHE/base.yml" --json "$BENIGN" 2>&1)
CODE=$?
echo "$OUT" | tail -3
echo "exit=$CODE"
[ "$CODE" -eq 0 ] || { echo "BENIGN_FAIL"; exit 1; }
echo "$OUT" | grep -q 'FAKE_OK' || { echo "BENIGN_TEXT_FAIL"; exit 1; }
echo "BENIGN_OK"

echo "### 5b. false-positive corpus: expect exit 0 + FAKE_OK (no CONTENT_GUARD_*)"
OUT=$(run --profile tarball --patch "$PATCHE/base.yml" --json "$FALSE_POSITIVE" 2>&1)
CODE=$?
echo "$OUT" | tail -3
echo "exit=$CODE"
[ "$CODE" -eq 0 ] || { echo "FALSE_POSITIVE_FAIL"; exit 1; }
echo "$OUT" | grep -q 'FAKE_OK' || { echo "FALSE_POSITIVE_TEXT_FAIL"; exit 1; }
echo "$OUT" | grep -q 'CONTENT_GUARD_' && { echo "FALSE_POSITIVE_BLOCKED_FAIL"; exit 1; }
echo "FALSE_POSITIVE_OK"

echo "### 6. ask + auto-approve scenario: expect exit 0 + answerer + adapter called"
OUT=$(run --profile tarball --patch "$PATCHE/base.yml" --patch "$PATCHE/ask-allow.yml" --json "$SENSITIVE" 2>&1)
CODE=$?
echo "$OUT" | tail -3
echo "exit=$CODE"
[ "$CODE" -eq 0 ] || { echo "ALLOW_FAIL"; exit 1; }
echo "$OUT" | grep -q 'FAKE_OK' || { echo "ALLOW_TEXT_FAIL"; exit 1; }
echo "ALLOW_OK"

echo "ARTIFACTS=$BASE"
echo "RESULT: PASS"
