#!/usr/bin/env tsx
/**
 * SC Translation Studio — 独立命令行快捷投稿辅助脚本
 *
 * 用法：
 *   $env:GITHUB_TOKEN = "ghp_xxxx"
 *   pnpm run cli:submit -- "D:\path\to\【纯雪】恋钟.zip" --translator="你的署名" [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DEFAULT_SETTINGS, fetchWithMirrorFallback, isUserAllowlisted } from '../src/lib/data-service';
import { fetchGitHubUser } from '../src/lib/github-auth';
import { submitTranslationsToGitHub } from '../src/lib/github-submit';
import { stageSubmissionFile, type StagedSubmissionFile } from '../src/lib/lint-core';
import type { AllowlistConfig, CatalogStatusIndex, CatalogStoryEntry } from '../src/types/catalog';

async function readInputs(paths: string[]): Promise<Array<{ name: string; content: string }>> {
  const results: Array<{ name: string; content: string }> = [];
  for (const p of paths) {
    const abs = path.resolve(p);
    if (!fs.existsSync(abs)) {
      throw new Error(`找不到输入文件：${abs}`);
    }
    const lower = abs.toLowerCase();
    if (lower.endsWith('.zip')) {
      const zip = await JSZip.loadAsync(fs.readFileSync(abs));
      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (entry.dir || !entryName.toLowerCase().endsWith('.csv') || entryName.includes('__MACOSX')) {
          continue;
        }
        results.push({ name: `${path.basename(abs)}/${entryName}`, content: await entry.async('string') });
      }
    } else if (lower.endsWith('.csv')) {
      results.push({ name: path.basename(abs), content: fs.readFileSync(abs, 'utf8') });
    } else {
      throw new Error(`仅支持 .zip 整卡压缩包或 .csv 文件：${abs}`);
    }
  }
  return results;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const translatorArg = args.find((a) => a.startsWith('--translator='))?.slice('--translator='.length) ?? '';
  const proxyTranslatorArg =
    args.find((a) => a.startsWith('--proxy-translator='))?.slice('--proxy-translator='.length)?.trim() ?? '';
  const files = args.filter((a) => !a.startsWith('--'));

  if (files.length === 0) {
    console.error(
      '用法: pnpm run cli:submit -- <card.zip|story.csv...> [--translator=你的昵称] [--proxy-translator=被代传译者] [--dry-run]',
    );
    process.exit(2);
  }

  const token = process.env.GITHUB_TOKEN?.trim() || '';
  if (!token && !dryRun) {
    console.error('请先通过环境变量 GITHUB_TOKEN 提供具备 public_repo 权限的 GitHub Token（或追加 --dry-run 仅作本地重命名/规范体检）。');
    process.exit(2);
  }

  console.info('[sczh-submit] 正在拉取最新 SCTranslationData-zh 目录索引...');
  const { text: catText } = await fetchWithMirrorFallback('meta/catalog-status.json', DEFAULT_SETTINGS, true);
  const catalog = JSON.parse(catText) as CatalogStatusIndex;

  const catalogByInfo = new Map<string, CatalogStoryEntry>(catalog.stories.map((s) => [s.infoPath, s]));
  const catalogByStoryId = new Map<string, CatalogStoryEntry>(catalog.stories.map((s) => [s.storyId, s]));

  const user = token ? await fetchGitHubUser(token) : null;
  let allowlist: AllowlistConfig | null = null;
  try {
    const { text: alText } = await fetchWithMirrorFallback('meta/allowlist.json', DEFAULT_SETTINGS, true);
    allowlist = JSON.parse(alText) as AllowlistConfig;
  } catch {
    allowlist = null;
  }

  if (user && allowlist && !isUserAllowlisted(allowlist, user, DEFAULT_SETTINGS)) {
    if (allowlist.mode === 'strict' && !dryRun) {
      console.error(
        `❌ 账号 @${user.login} 尚未加入译者白名单（当前为严格模式）。请先向仓库提交「申请加入译者白名单」Issue 或联系管理员添加。`,
      );
      process.exit(1);
    }
    console.warn(`⚠️ 账号 @${user.login} 不在白名单内，当前为 ${allowlist.mode} 模式。`);
  }

  const displayName = (translatorArg || user?.name || user?.login || '本地测试译者').trim();
  const rawItems = await readInputs(files);

  const staged: StagedSubmissionFile[] = rawItems.map((item) =>
    stageSubmissionFile({
      originalName: item.name,
      rawContent: item.content,
      catalogByInfo,
      catalogByStoryId,
      currentUserId: user?.id ?? null,
      currentUserLogin: user?.login ?? null,
      fallbackTranslatorName: displayName,
      overrideTranslatorName: proxyTranslatorArg || undefined,
    }),
  );

  console.info(`\n=== 智能重命名与校验报告（共 ${staged.length} 份）===`);
  let hasBlocker = false;
  for (const s of staged) {
    console.info(`- ${s.originalName}`);
    console.info(`  ➔ 规范路径: ${s.suggestedRepoPath ?? '未匹配'}`);
    console.info(`  ➔ 归属状态: ${s.permissionMessage}`);
    console.info(`  ➔ 校验结果: ${s.errorCount} 错误, ${s.warningCount} 警告`);
    if (
      s.errorCount > 0 ||
      s.permissionStatus === 'blocked_other_owner' ||
      s.permissionStatus === 'unmatched'
    ) {
      hasBlocker = true;
      for (const iss of s.issues.filter((i) => i.severity === 'error')) {
        console.error(`    [ERROR] L${iss.line} (${iss.rule}) ${iss.message}`);
      }
    }
  }

  if (hasBlocker) {
    console.error('\n❌ 存在校验错误或权限拦截项，已中止上传。');
    process.exit(1);
  }

  if (dryRun) {
    console.info('\n✅ --dry-run 校验通过，未执行远程提交。');
    return;
  }

  const res = await submitTranslationsToGitHub({
    files: staged,
    session: {
      token,
      user: user!,
      translatorDisplayName: displayName,
      authMode: 'pat',
    },
    settings: DEFAULT_SETTINGS,
    titleSummary: staged[0].matchedStory?.cardOrEventName || path.basename(files[0]),
    proxyTranslatorName: proxyTranslatorArg || undefined,
    onProgress: (ev) => console.info(`[${ev.step}] ${ev.message}`),
  });

  console.info(`\n🎉 PR #${res.prNumber} (${res.state}): ${res.prUrl}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
