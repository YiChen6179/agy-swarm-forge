/**
 * wiki_skeleton.mjs
 * Language-agnostic initializer for `.agents/wiki/` semantic skeleton files
 * (`INDEX.md`, `SYSTEM_PATTERNS.md`, `PITFALLS.md`).
 * Always preserves existing semantic Wiki files without overwriting them.
 */

import fs from 'node:fs';
import path from 'node:path';

export function ensureWikiSkeleton({ wikiDir, stackSummary = '', buildTool = '' }) {
  fs.mkdirSync(wikiDir, { recursive: true });
  fs.mkdirSync(path.join(wikiDir, 'domains'), { recursive: true });
  const createdWikiFiles = [];

  const indexPath = path.join(wikiDir, 'INDEX.md');
  if (!fs.existsSync(indexPath)) {
    fs.writeFileSync(
      indexPath,
      [
        `# 项目知识索引`,
        ``,
        `## 1. 知识导航`,
        ``,
        `- [项目画像](../forge.json) — 技术栈、验证命令、审查策略与强制约束`,
        `- [系统约定](./SYSTEM_PATTERNS.md) — 架构边界、共享抽象与工程惯例`,
        `- [错误根因](./PITFALLS.md) — 尚未被工程机制消除的可复发问题`,
        ``,
        `## 2. 核心入口`,
        ``,
        `| 能力 | 路径与符号 | 职责与使用边界 |`,
        `| :--- | :--- | :--- |`,
        ``,
        `## 3. 高影响模块`,
        ``,
        `| 模块路径 | 职责 | 主要调用方 |`,
        `| :--- | :--- | :--- |`,
        ``,
        `## 4. 业务领域`,
        ``,
        `<!-- 链接 ./domains/<domain>.md，注明对应业务范围。 -->`,
        ``
      ].join('\n'),
      'utf8'
    );
    createdWikiFiles.push('INDEX.md');
  }

  const patternsPath = path.join(wikiDir, 'SYSTEM_PATTERNS.md');
  if (!fs.existsSync(patternsPath)) {
    const stackNote = stackSummary
      ? `探测技术栈：\`${stackSummary}\`${buildTool ? `（构建工具：\`${buildTool}\`）` : ''}。`
      : '';

    fs.writeFileSync(
      patternsPath,
      [
        `# 系统架构与工程约定`,
        ``,
        ...(stackNote ? [`> ${stackNote}`, ``] : []),
        `<!-- 仅记录经源码或测试确认的项目约定，引用真实路径与符号。 -->`,
        ``,
        `## 1. 架构边界`,
        ``,
        `- 模块职责与目录结构：_待补充_`,
        `- 依赖方向与跨模块契约：_待补充_`,
        ``,
        `## 2. 共享抽象`,
        ``,
        `| 抽象与入口 | 适用范围 | 复用与扩展方式 |`,
        `| :--- | :--- | :--- |`,
        ``,
        `## 3. 语言与框架惯例`,
        ``,
        `- 代码组织与扩展约定：_待补充_`,
        `- 版本相关约束：_待补充_`,
        ``,
        `## 4. 数据与错误处理`,
        ``,
        `- 数据访问与一致性边界：_待补充_`,
        `- 状态管理与资源生命周期：_待补充_`,
        `- 错误语义与外部依赖处理：_待补充_`,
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
        `# 错误根因与防范规则`,
        ``,
        `仅记录审查中发现、可能复发且尚无有效工程防护的机制根因。`,
        ``,
        `\`- **[domain/topic]** Why: <机制根因> | Rule: <禁止 X -> 必须 Y>\``,
        ``,
        `同键原位覆写，近义合并，冲突时保留当前有效结论。`,
        `超过 **20 条**时全量裁剪，删除过期、重复及已有工程防护的条目。`,
        `优先保留高影响、易复发的问题，硬上限 **30 条**。`,
        ``,
        `## 条目`,
        ``
      ].join('\n'),
      'utf8'
    );
    createdWikiFiles.push('PITFALLS.md');
  }

  return createdWikiFiles;
}
