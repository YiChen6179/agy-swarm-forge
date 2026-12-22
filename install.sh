#!/usr/bin/env bash
set -euo pipefail

# Install or symlink Swarm Forge into Antigravity's global plugins directory
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="${SWARM_FORGE_TARGET_DIR:-${HOME}/.gemini/config/plugins/swarm-forge}"
while [[ "$TARGET_DIR" != "/" && "$TARGET_DIR" == */ ]]; do
  TARGET_DIR="${TARGET_DIR%/}"
done

if [[ "$TARGET_DIR" == "/" ]]; then
  echo "[Swarm Forge] Refusing to install into root directory /" >&2
  exit 1
fi

MODE="copy"
if [[ $# -eq 1 ]]; then
  case "$1" in
    --link)
      MODE="link"
      ;;
    --help|-h)
      echo "Usage: ./install.sh [--link]"
      echo "  (default)  Copy plugin files into $TARGET_DIR"
      echo "  --link     Symlink $TARGET_DIR -> $REPO_DIR"
      exit 0
      ;;
    *)
      echo "[Swarm Forge] Unknown argument: $1 (usage: ./install.sh [--link])" >&2
      exit 1
      ;;
  esac
elif [[ $# -gt 1 ]]; then
  echo "[Swarm Forge] Too many arguments (usage: ./install.sh [--link])" >&2
  exit 1
fi

mkdir -p "$(dirname "$TARGET_DIR")"

if [[ ! -L "$TARGET_DIR" && -d "$TARGET_DIR" ]]; then
  REPO_REAL="$(cd "$REPO_DIR" && pwd -P)"
  TARGET_REAL="$(cd "$TARGET_DIR" && pwd -P)"
  if [[ "$REPO_REAL" == "$TARGET_REAL" ]]; then
    if [[ "$MODE" == "link" ]]; then
      echo "[Swarm Forge] Refusing to replace $TARGET_DIR with a symlink to itself ($REPO_REAL)" >&2
      exit 1
    fi
    chmod +x "$TARGET_DIR/scripts/session_start.sh" \
             "$TARGET_DIR/skills/repo-wiki/scripts/init_forge_profile.mjs" \
             "$TARGET_DIR/skills/strict-review/scripts/review_with_codex.mjs" \
             "$TARGET_DIR/skills/arch-best-practices/scripts/find_gold_repos.mjs"
    echo "[Swarm Forge] Source and target are the same directory ($TARGET_REAL); ensured executable permissions in place"
    exit 0
  fi
fi

if [[ "$MODE" == "link" ]]; then
  rm -rf "$TARGET_DIR"
  ln -s "$REPO_DIR" "$TARGET_DIR"
  echo "[Swarm Forge] Symlinked $TARGET_DIR -> $REPO_DIR"
else
  rm -rf "$TARGET_DIR"
  mkdir -p "$TARGET_DIR"
  cp -R "$REPO_DIR/plugin.json" "$REPO_DIR/hooks.json" "$REPO_DIR/LICENSE" \
        "$REPO_DIR/README.md" "$REPO_DIR/README.zh-CN.md" \
        "$REPO_DIR/assets" "$REPO_DIR/rules" "$REPO_DIR/scripts" "$REPO_DIR/skills" \
        "$TARGET_DIR/"
  chmod +x "$TARGET_DIR/scripts/session_start.sh" \
           "$TARGET_DIR/skills/repo-wiki/scripts/init_forge_profile.mjs" \
           "$TARGET_DIR/skills/strict-review/scripts/review_with_codex.mjs" \
           "$TARGET_DIR/skills/arch-best-practices/scripts/find_gold_repos.mjs"
  echo "[Swarm Forge] Installed to $TARGET_DIR"
fi
