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

GEN_NOTE=""
if [ -d "$WS/.agents/wiki/_generated" ]; then
  GEN_NOTE="（另检测到 _generated/ 可选图谱索引）"
fi

if [ "$HAS_FORGE" -eq 1 ] && [ "$HAS_WIKI" -eq 1 ]; then
  MSG="[Swarm Forge] 当前工作区已初始化项目画像与知识库 ($WS/.agents/forge.json、.agents/wiki/INDEX.md、SYSTEM_PATTERNS.md、PITFALLS.md)${GEN_NOTE}。功能开发、修改或 Review 前请优先读取它们，复用既有抽象并按 forge.json 执行有界验证。"
  emit_msg "$MSG"
  exit 0
fi

if [ "$HAS_FORGE" -eq 0 ] && [ "$HAS_WIKI" -eq 1 ]; then
  MSG="[Swarm Forge] 检测到已有旧版知识库 ($WS/.agents/wiki/INDEX.md)${GEN_NOTE}，但缺少项目画像 .agents/forge.json。请先激活 repo-wiki 技能运行 init_forge_profile.mjs 补齐 forge.json（会完整保留既有 Wiki 文档）。"
  emit_msg "$MSG"
  exit 0
fi

if [ "$HAS_FORGE" -eq 1 ] && [ "$HAS_WIKI" -eq 0 ]; then
  MSG="[Swarm Forge] 检测到已有项目画像 ($WS/.agents/forge.json)，但缺少 .agents/wiki/INDEX.md。请激活 repo-wiki 技能运行 init_forge_profile.mjs 初始化语义 Wiki 骨架（不会覆盖已有 forge.json）。"
  emit_msg "$MSG"
  exit 0
fi

if [ -f "$WS/pom.xml" ] || [ -f "$WS/build.gradle" ] || [ -f "$WS/build.gradle.kts" ] || \
   [ -f "$WS/go.mod" ] || [ -f "$WS/pyproject.toml" ] || [ -f "$WS/requirements.txt" ] || \
   [ -f "$WS/Cargo.toml" ] || [ -f "$WS/tsconfig.json" ] || [ -f "$WS/package.json" ] || \
   [ -f "$WS/Makefile" ] || [ -f "$WS/CMakeLists.txt" ]; then
  MSG="[Swarm Forge] 检测到当前工作区为工程项目，但尚未初始化 .agents/forge.json 与 .agents/wiki/。在首次执行跨文件功能开发或重构前，请激活 repo-wiki 技能运行 init_forge_profile.mjs 建立项目画像与知识库骨架。"
  emit_msg "$MSG"
  exit 0
fi

printf '{}\n'
