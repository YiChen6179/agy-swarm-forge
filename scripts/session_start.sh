#!/bin/sh
# Fast (<10ms) SessionStart hook: detects .agents/forge.json, .agents/wiki/, or project manifests across languages.
PAYLOAD="$(cat 2>/dev/null || true)"
if [ -z "$PAYLOAD" ]; then
  printf '{}\n'
  exit 0
fi

WS=""
if command -v jq >/dev/null 2>&1; then
  WS="$(printf '%s' "$PAYLOAD" | jq -r '(.workspacePaths[0] // .cwd // "")' 2>/dev/null || true)"
elif command -v python3 >/dev/null 2>&1; then
  WS="$(printf '%s' "$PAYLOAD" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    paths = d.get("workspacePaths")
    if isinstance(paths, list) and paths and isinstance(paths[0], str) and paths[0]:
        print(paths[0])
    else:
        cwd = d.get("cwd")
        print(cwd if isinstance(cwd, str) else "")
except Exception:
    pass
' 2>/dev/null || true)"
fi

if [ -z "$WS" ] || [ ! -d "$WS" ]; then
  printf '{}\n'
  exit 0
fi

emit_msg() {
  if command -v jq >/dev/null 2>&1; then
    jq -cn --arg m "$1" '{injectSteps:[{systemMessage:{systemMessage:$m}}]}'
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json, sys; print(json.dumps({"injectSteps": [{"systemMessage": {"systemMessage": sys.argv[1]}}]}, ensure_ascii=False))' "$1"
  else
    printf '{}\n'
  fi
}

HAS_FORGE=0
HAS_WIKI=0
[ -f "$WS/.agents/forge.json" ] && HAS_FORGE=1
[ -f "$WS/.agents/wiki/INDEX.md" ] && HAS_WIKI=1

GEN_TAG=""
if [ -d "$WS/.agents/wiki/_generated" ]; then
  GEN_TAG=", _generated/"
fi

if [ "$HAS_FORGE" -eq 1 ] && [ "$HAS_WIKI" -eq 1 ]; then
  MSG="[Swarm Forge] Profile: .agents/forge.json | Wiki: .agents/wiki/INDEX.md, SYSTEM_PATTERNS.md, PITFALLS.md${GEN_TAG} | Read before editing & verify via forge.json."
  emit_msg "$MSG"
  exit 0
fi

if [ "$HAS_FORGE" -eq 0 ] && [ "$HAS_WIKI" -eq 1 ]; then
  MSG="[Swarm Forge] Legacy wiki (.agents/wiki/INDEX.md${GEN_TAG}) without .agents/forge.json | Run repo-wiki (init_forge_profile.mjs) to add forge.json without overwriting wiki."
  emit_msg "$MSG"
  exit 0
fi

if [ "$HAS_FORGE" -eq 1 ] && [ "$HAS_WIKI" -eq 0 ]; then
  MSG="[Swarm Forge] Profile (.agents/forge.json) without .agents/wiki/INDEX.md | Run repo-wiki (init_forge_profile.mjs) to scaffold wiki without overwriting forge.json."
  emit_msg "$MSG"
  exit 0
fi

if [ -f "$WS/pom.xml" ] || [ -f "$WS/build.gradle" ] || [ -f "$WS/build.gradle.kts" ] || \
   [ -f "$WS/go.mod" ] || [ -f "$WS/pyproject.toml" ] || [ -f "$WS/requirements.txt" ] || \
   [ -f "$WS/Cargo.toml" ] || [ -f "$WS/tsconfig.json" ] || [ -f "$WS/package.json" ] || \
   [ -f "$WS/Makefile" ] || [ -f "$WS/CMakeLists.txt" ]; then
  MSG="[Swarm Forge] Repo uninitialized (.agents/forge.json & .agents/wiki/ missing) | Run repo-wiki (init_forge_profile.mjs) before first multi-file task."
  emit_msg "$MSG"
  exit 0
fi

printf '{}\n'
