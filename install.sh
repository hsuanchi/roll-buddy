#!/usr/bin/env sh
set -eu

APP_NAME="roll-buddy"
INSTALL_ROOT="${ROLL_BUDDY_HOME:-$HOME/.local/share/$APP_NAME}"
BIN_DIR="${ROLL_BUDDY_BIN_DIR:-$HOME/.local/bin}"
LAUNCHER_PATH="$BIN_DIR/$APP_NAME"

info() {
  printf '[%s] %s\n' "$APP_NAME" "$1"
}

fail() {
  printf '[%s] ERROR: %s\n' "$APP_NAME" "$1" >&2
  exit 1
}

# ─── Verify source is a local checkout ────────────────────────────────
# This installer only works from a local git clone.
# It does NOT download anything from the internet (except Bun if missing).
# This avoids the curl|bash remote code execution risk.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

[ -f "$SCRIPT_DIR/buddy.mjs" ] || fail "buddy.mjs not found in $SCRIPT_DIR. Run this script from the project directory."

# ─── Verify buddy.mjs is the expected file ───────────────────────────

# Basic sanity check: the file should start with our shebang
head -1 "$SCRIPT_DIR/buddy.mjs" | grep -q '^#!/usr/bin/env bun' || fail "buddy.mjs does not look like a valid Roll Buddy script."

# ─── Ensure Bun is available ─────────────────────────────────────────

ensure_bun() {
  if command -v bun >/dev/null 2>&1; then
    BUN_BIN="$(command -v bun)"
    info "Found Bun at $BUN_BIN"
    return
  fi

  BUN_HOME="${BUN_INSTALL:-$HOME/.bun}"
  if [ -x "$BUN_HOME/bin/bun" ]; then
    BUN_BIN="$BUN_HOME/bin/bun"
    info "Found Bun at $BUN_BIN"
    return
  fi

  printf '\n'
  printf 'Bun is required but not found.\n'
  printf 'Install it with:\n'
  printf '  curl -fsSL https://bun.sh/install | bash\n'
  printf '\n'
  printf 'Then re-run this installer.\n'
  fail "Bun not found."
}

# ─── Install ─────────────────────────────────────────────────────────

install_files() {
  mkdir -p "$INSTALL_ROOT"

  # Copy only the known files — never blindly copy everything
  cp "$SCRIPT_DIR/buddy.mjs" "$INSTALL_ROOT/buddy.mjs"
  cp "$SCRIPT_DIR/README.md" "$INSTALL_ROOT/README.md"

  chmod 644 "$INSTALL_ROOT/buddy.mjs"
  chmod 644 "$INSTALL_ROOT/README.md"

  info "Installed app to $INSTALL_ROOT"
}

write_launcher() {
  mkdir -p "$BIN_DIR"

  cat >"$LAUNCHER_PATH" <<LAUNCHER
#!/usr/bin/env sh
set -eu
export ROLL_BUDDY_LAUNCHER="$APP_NAME"

if [ -x "$BUN_BIN" ]; then
  exec "$BUN_BIN" "$INSTALL_ROOT/buddy.mjs" "\$@"
fi

if command -v bun >/dev/null 2>&1; then
  exec "\$(command -v bun)" "$INSTALL_ROOT/buddy.mjs" "\$@"
fi

echo "$APP_NAME: bun not found. Install Bun first: curl -fsSL https://bun.sh/install | bash" >&2
exit 1
LAUNCHER

  chmod +x "$LAUNCHER_PATH"
  info "Wrote launcher to $LAUNCHER_PATH"
}

show_finish() {
  printf '\n'
  info "Install complete."
  printf '\n'
  printf 'Usage:\n'
  printf '  %s guide\n' "$APP_NAME"
  printf '  %s hunt --species dragon --rarity legendary --shiny\n' "$APP_NAME"
  printf '  %s inspect\n' "$APP_NAME"
  printf '\n'
  printf 'Installed files:\n'
  printf '  app:      %s\n' "$INSTALL_ROOT"
  printf '  launcher: %s\n' "$LAUNCHER_PATH"
  printf '\n'

  case ":$PATH:" in
    *":$BIN_DIR:"*)
      ;;
    *)
      printf 'Your PATH does not include %s.\n' "$BIN_DIR"
      printf 'Add it by running:\n'
      printf '  export PATH="%s:$PATH"\n' "$BIN_DIR"
      printf '\n'
      ;;
  esac
}

ensure_bun
install_files
write_launcher
show_finish
