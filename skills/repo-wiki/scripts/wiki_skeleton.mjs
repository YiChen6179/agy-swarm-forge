/**
 * wiki_skeleton.mjs
 * Shared initializer for `.agents/wiki/` semantic skeleton files (`INDEX.md`, `SYSTEM_PATTERNS.md`, `PITFALLS.md`).
 * Used by both `init_forge_profile.mjs` and `scan_ts_graph.mjs` so templates never diverge.
 */

import fs from 'node:fs';
import path from 'node:path';

const START_MARKER = '<!-- GENERATED_LINKS_START -->';
const END_MARKER = '<!-- GENERATED_LINKS_END -->';
const LEGACY_PLACEHOLDER_LINE =
  '- _（若项目启用 TS/JS AST 增强，运行 `scan_ts_graph.mjs` 后会在此出现 `_generated/` 链接；非 TS 仓库默认使用 `rg` 检索调用方评估爆炸半径）_';
const LEGACY_GENERATED_LINK_RE =
  /^-\s+\[[^\]]+\]\(\.\/_generated\/(?:COMPONENT_INDEX\.md|MODULE_GRAPH\.md|graph-viewer\.html)\)(?:\s|$)/;

function migrateLegacyIndexContent(existing, generatedBlock) {
  const normalized = existing.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const sec1Idx = lines.findIndex((line) => /^##\s+1\./.test(line.trim()));
  const anyHeadingIdx = lines.findIndex((line) => /^##\s+/.test(line.trim()));
  let scopeStart = 0;
  let scopeEnd = lines.length;
  if (sec1Idx !== -1) {
    scopeStart = sec1Idx + 1;
    const nextRel = lines.slice(scopeStart).findIndex((line) => /^##\s+/.test(line.trim()));
    if (nextRel !== -1) scopeEnd = scopeStart + nextRel;
  } else if (anyHeadingIdx !== -1) {
    scopeEnd = anyHeadingIdx;
  }

  const legacyIndices = [];
  for (let i = scopeStart; i < scopeEnd; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === LEGACY_PLACEHOLDER_LINE || LEGACY_GENERATED_LINK_RE.test(trimmed)) {
      legacyIndices.push(i);
    }
  }

  let outLines;
  if (legacyIndices.length > 0) {
    const legacySet = new Set(legacyIndices);
    const firstIdx = legacyIndices[0];
    outLines = [];
    for (let i = 0; i < lines.length; i++) {
      if (i === firstIdx) {
        outLines.push(generatedBlock);
      } else if (!legacySet.has(i)) {
        outLines.push(lines[i]);
      }
    }
  } else {
    const pitfallsIdx = lines.findIndex((line) => line.includes('./PITFALLS.md'));
    if (pitfallsIdx !== -1) {
      outLines = [...lines.slice(0, pitfallsIdx + 1), generatedBlock, ...lines.slice(pitfallsIdx + 1)];
    } else {
      const sec1Idx = lines.findIndex((line) => /^##\s+1\./.test(line.trim()));
      const nextHeadingRelIdx = sec1Idx !== -1
        ? lines.slice(sec1Idx + 1).findIndex((line) => /^##\s+/.test(line.trim()))
        : -1;
      if (sec1Idx !== -1 && nextHeadingRelIdx !== -1) {
        const insertAt = sec1Idx + 1 + nextHeadingRelIdx;
        outLines = [...lines.slice(0, insertAt), generatedBlock, '', ...lines.slice(insertAt)];
      } else {
        outLines = [...lines.filter((line, idx) => idx < lines.length - 1 || line !== ''), '', generatedBlock];
      }
    }
  }

  return `${outLines.join('\n').replace(/\n*$/, '\n')}`;
}

function renderGeneratedLinksBlock(hasGeneratedDir) {
  const lines = hasGeneratedDir
    ? [
        `- [组件变体与符号索引](./_generated/COMPONENT_INDEX.md) — TS/JS 自动提取（可选增强）`,
        `- [模块依赖图谱](./_generated/MODULE_GRAPH.md) — TS/JS 自动生成拓扑与核心枢纽`,
        `- [交互式可视化架构看板](./_generated/graph-viewer.html) — 离线 L1 拓扑 / L2 爆炸半径 / L3 组件变体库`
      ]
    : [
        `- _（若项目启用 TS/JS AST 增强，运行 \`scan_ts_graph.mjs\` 后会在此出现 \`_generated/\` 链接；非 TS 仓库默认使用 \`rg\` 检索调用方评估爆炸半径）_`
      ];
  return [START_MARKER, ...lines, END_MARKER].join('\n');
}

export function ensureWikiSkeleton({ targetRoot, wikiDir, stackSummary = '', buildTool = '' }) {
  fs.mkdirSync(wikiDir, { recursive: true });
  const createdWikiFiles = [];
  const hasGeneratedDir = fs.existsSync(path.join(wikiDir, '_generated'));
  const generatedBlock = renderGeneratedLinksBlock(hasGeneratedDir);

  const indexPath = path.join(wikiDir, 'INDEX.md');
  if (!fs.existsSync(indexPath)) {
    fs.writeFileSync(
      indexPath,
      [
        `# 项目架构与知识图谱总索引（Wiki Index）`,
        ``,
        `> 本目录由 **Swarm Forge** 维护：结合项目画像 [forge.json](../forge.json) 与增量编译型语义词条，消除跨会话失忆与重复造轮子。`,
        ``,
        `## 1. 结构与复用必查索引`,
        `- [项目技术画像与验证契约](../forge.json) — 技术栈、受影响构建/测试命令模板与 \`reviewGuardrails\` 红线`,
        `- [系统技术约定与设计模式](./SYSTEM_PATTERNS.md) — 分层边界、既有复用资产、数据/错误处理规范`,
        `- [高频踩坑与错题本](./PITFALLS.md) — **编码与 Review 前必读，防止重犯历史扣分项**`,
        generatedBlock,
        ``,
        `## 2. 核心高危模块 / High-Impact Modules（修改前必查爆炸半径）`,
        `| 模块 / 文件路径 | 职责说明 | 主要上游调用方（可用 \`rg\` 核查） |`,
        `| :--- | :--- | :--- |`,
        `| _待补充_ | _例如：公共认证、分布式锁、全局错误码、基础 UI 原语_ | _待补充_ |`,
        ``,
        `## 3. 业务域词条（Domains）`,
        `_随着功能迭代在 \`./domains/\` 下按模块沉淀，原位更新当前设计，不记流水账。_`,
        ``
      ].join('\n'),
      'utf8'
    );
    createdWikiFiles.push('INDEX.md');
  } else {
    const existing = fs.readFileSync(indexPath, 'utf8');
    const startIdx = existing.indexOf(START_MARKER);
    const endIdx = existing.indexOf(END_MARKER);
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      const updated =
        existing.slice(0, startIdx) +
        generatedBlock +
        existing.slice(endIdx + END_MARKER.length);
      if (updated !== existing) {
        fs.writeFileSync(indexPath, updated, 'utf8');
      }
    } else {
      const migrated = migrateLegacyIndexContent(existing, generatedBlock);
      if (migrated !== existing) {
        fs.writeFileSync(indexPath, migrated, 'utf8');
      }
    }
  }

  const patternsPath = path.join(wikiDir, 'SYSTEM_PATTERNS.md');
  if (!fs.existsSync(patternsPath)) {
    const stackNote = stackSummary
      ? `探测技术栈：\`${stackSummary}\`${buildTool ? `（构建工具：\`${buildTool}\`）` : ''}。`
      : '';

    fs.writeFileSync(
      patternsPath,
      [
        `# 系统技术约定与复用模式（System Patterns）`,
        ``,
        `> ${stackNote}待首次任务或 \`repo-wiki\` 技能结合源码补全（原位精炼更新，控制在 150 行以内）：`,
        ``,
        `## 1. 架构分层与模块边界约定（Architecture & Layering）`,
        `- **目录与分层结构**：_待补充（如 Controller / Domain Service / Repository 或模块边界）_`,
        `- **单向依赖规则**：_待补充_`,
        ``,
        `## 2. 可复用核心抽象（Services / Components / Utils / DTOs）`,
        `- **既有共享服务与工具包**：_待补充（新增 Helper/Util/Service/Component 前先查此处与 \`rg\`）_`,
        `- **扩展约定**（如 UI \`variant/slot\` 或后端策略/适配器扩展方式）：_待补充_`,
        ``,
        `## 3. 数据访问、状态流转与错误处理约定`,
        `- **数据库/事务/缓存规范**：_待补充_`,
        `- **统一异常、错误码与外部调用超时**：_待补充_`,
        ``,
        `## 4. 项目红线与增量开发禁区`,
        `- 严禁绕过既有基础设施封装重复造轮子；重构时必须同批清理旧入口，禁止留下“同一件事两套并存写法”。`,
        `- 建议将最硬性的红线同步写入 \`.agents/forge.json\` 的 \`reviewGuardrails\` 数组中，供每次 Review 强制核查。`,
        ``
      ].join('\n'),
      'utf8'
    );
    createdWikiFiles.push('SYSTEM_PATTERNS.md');
  }

  const pitfallsPath = path.join(wikiDir, 'PITFALLS.md');
  if (!fs.existsSync(pitfallsPath)) {
    fs.writeFileSync(
      pitfallsPath,
      [
        `# 项目高频踩坑与错题本（Pitfalls & Guardrails）`,
        ``,
        `> **写入铁律**：只记「为什么被打回（机制根因）」，严禁记「哪次被打回（日期日志）」。`,
        `> **格式**：\`- **[domain/topic]** Why: <机制根因> | Rule: <禁止 X -> 必须 Y>\``,
        `> **防冲突裁剪**：同 \`[domain/topic]\` 主键必须整条覆写（只留最新权威说法）；超过 **20 条**触发一次全量裁剪（合并近似项、淘汰已被架构/类型/Lint/门禁锁死的条目，硬上限 **30 条**）。`,
        ``,
        `- _暂无历史打回记录；首次发生 Review 返修后由 \`wiki\` 节点按上述主键根因格式沉淀。_`,
        ``
      ].join('\n'),
      'utf8'
    );
    createdWikiFiles.push('PITFALLS.md');
  }

  return createdWikiFiles;
}
