#!/bin/sh
# Fast SessionStart hook: inspects workspace(s) for .agents/forge.json, .agents/wiki/,
# or project manifests across languages (including common polyglot/monorepo subdirectories).
PAYLOAD="$(cat 2>/dev/null || true)"
if [ -z "$PAYLOAD" ]; then
  printf '{}\n'
  exit 0
fi

extract_workspaces() {
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$PAYLOAD" | jq -r '
      if (.workspacePaths | type) == "array" and (.workspacePaths | length) > 0 then
        .workspacePaths[] | select(type == "string" and length > 0)
      elif (.cwd | type) == "string" and (.cwd | length) > 0 then
        .cwd
      else
        empty
      end
    ' 2>/dev/null || true
  elif command -v python3 >/dev/null 2>&1; then
    printf '%s' "$PAYLOAD" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    paths = d.get("workspacePaths")
    if isinstance(paths, list) and paths:
        for p in paths:
            if isinstance(p, str) and p:
                print(p)
    else:
        cwd = d.get("cwd")
        if isinstance(cwd, str) and cwd:
            print(cwd)
except Exception:
    pass
' 2>/dev/null || true
  elif command -v node >/dev/null 2>&1; then
    printf '%s' "$PAYLOAD" | node -e '
const fs = require("fs");
try {
  const d = JSON.parse(fs.readFileSync(0, "utf8"));
  if (Array.isArray(d.workspacePaths) && d.workspacePaths.length > 0) {
    for (const p of d.workspacePaths) {
      if (typeof p === "string" && p) console.log(p);
    }
  } else if (typeof d.cwd === "string" && d.cwd) {
    console.log(d.cwd);
  }
} catch {}
' 2>/dev/null || true
  fi
}

emit_msg() {
  if command -v jq >/dev/null 2>&1; then
    jq -cn --arg m "$1" '{injectSteps:[{systemMessage:{systemMessage:$m}}]}'
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json, sys; print(json.dumps({"injectSteps": [{"systemMessage": {"systemMessage": sys.argv[1]}}]}, ensure_ascii=False))' "$1"
  elif command -v node >/dev/null 2>&1; then
    node -e 'console.log(JSON.stringify({injectSteps:[{systemMessage:{systemMessage:process.argv[1]}}]}))' "$1"
  else
    printf '{}\n'
  fi
}

has_manifest_in_dir() {
  d="$1"
  [ -f "$d/pom.xml" ] || [ -f "$d/build.gradle" ] || [ -f "$d/build.gradle.kts" ] || \
  [ -f "$d/go.mod" ] || [ -f "$d/pyproject.toml" ] || [ -f "$d/requirements.txt" ] || \
  [ -f "$d/Cargo.toml" ] || [ -f "$d/tsconfig.json" ] || [ -f "$d/package.json" ] || \
  [ -f "$d/Makefile" ] || [ -f "$d/CMakeLists.txt" ]
}

has_project_manifest() {
  root="$1"
  has_manifest_in_dir "$root" && return 0

  for sub in backend server api frontend web; do
    if [ -d "$root/$sub" ] && has_manifest_in_dir "$root/$sub"; then
      return 0
    fi
  done

  for container in apps packages services libs; do
    if [ -d "$root/$container" ]; then
      for child in "$root/$container"/*; do
        if [ -d "$child" ] && has_manifest_in_dir "$child"; then
          return 0
        fi
      done
    fi
  done

  return 1
}

WS_LIST="$(extract_workspaces)"
if [ -z "$WS_LIST" ]; then
  printf '{}\n'
  exit 0
fi

WS_COUNT=0
while IFS= read -r ws; do
  [ -n "$ws" ] && [ -d "$ws" ] && WS_COUNT=$((WS_COUNT + 1))
done <<EOF
$WS_LIST
EOF

if [ "$WS_COUNT" -eq 0 ]; then
  printf '{}\n'
  exit 0
fi

MESSAGES=""
NL='
'
while IFS= read -r WS; do
  [ -n "$WS" ] && [ -d "$WS" ] || continue

  PREFIX="[Swarm Forge]"
  if [ "$WS_COUNT" -gt 1 ]; then
    PREFIX="[Swarm Forge · $(basename "$WS")]"
  fi

  HAS_FORGE=0
  HAS_WIKI=0
  [ -f "$WS/.agents/forge.json" ] && HAS_FORGE=1
  [ -f "$WS/.agents/wiki/INDEX.md" ] && HAS_WIKI=1

  LINE=""
  if [ "$HAS_FORGE" -eq 1 ] && [ "$HAS_WIKI" -eq 1 ]; then
    LINE="${PREFIX} Profile: .agents/forge.json | Wiki: .agents/wiki/INDEX.md, SYSTEM_PATTERNS.md, PITFALLS.md | Read before editing & verify via forge.json."
  elif [ "$HAS_FORGE" -eq 0 ] && [ "$HAS_WIKI" -eq 1 ]; then
    LINE="${PREFIX} Legacy wiki (.agents/wiki/INDEX.md) without .agents/forge.json | Run repo-wiki (init_forge_profile.mjs) to add forge.json without overwriting wiki."
  elif [ "$HAS_FORGE" -eq 1 ] && [ "$HAS_WIKI" -eq 0 ]; then
    LINE="${PREFIX} Profile (.agents/forge.json) without .agents/wiki/INDEX.md | Run repo-wiki (init_forge_profile.mjs) to scaffold wiki without overwriting forge.json."
  elif has_project_manifest "$WS"; then
    LINE="${PREFIX} Repo uninitialized (.agents/forge.json & .agents/wiki/ missing) | Run repo-wiki (init_forge_profile.mjs) before first multi-file task."
  fi

  if [ -n "$LINE" ]; then
    if [ -z "$MESSAGES" ]; then
      MESSAGES="$LINE"
    else
      MESSAGES="${MESSAGES}${NL}${LINE}"
    fi
  fi
done <<EOF
$WS_LIST
EOF

if [ -n "$MESSAGES" ]; then
  emit_msg "$MESSAGES"
else
  printf '{}\n'
fi
