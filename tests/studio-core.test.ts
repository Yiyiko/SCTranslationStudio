import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, isUserAdmin, isUserAllowlisted } from '../src/lib/data-service';
import {
  R2_SYNC_TRIGGER_FILE,
  fetchPluginSyncStatus,
  isCommitSynced,
  triggerPluginSync,
  triggerScViewerCardSync,
} from '../src/lib/github-plugin-sync';
import { buildDeleteTreeItem, canRetractStory } from '../src/lib/github-submit';
import { lintStoryCsv, stageSubmissionFile } from '../src/lib/lint-core';
import { parseStoryCsvForPreview } from '../src/lib/story-preview';
import { importTxtIntoCsv, normalizeImportedLine } from '../src/lib/txt-import';
import type { AllowlistConfig, AuthSession, CatalogStoryEntry, GitHubUser } from '../src/types/catalog';

const mockStory = (overrides: Partial<CatalogStoryEntry> = {}): CatalogStoryEntry => ({
  infoPath: 'produce_events/200401901.json',
  storyId: '200401901',
  cat: 'produce_events',
  unitId: 'lantica',
  charId: 'kogane',
  charNameJp: '月岡恋鐘',
  charNameZh: '月冈恋钟',
  subCategory: 'p_card',
  typeLabel: '角色剧情',
  chapterKey: 'pe:kogane:【純雪エモーショナル】月岡恋鐘',
  cardOrEventName: '【純雪エモーショナル】月岡恋鐘',
  title: 'いざ雪国へ',
  titleZh: '',
  part: '01',
  releaseDate: '2025-01-09',
  timelineOrder: 100,
  totalLines: 2,
  suggestedPath: 'data/story/月岡恋鐘/【純雪エモーショナル】月岡恋鐘/01_いざ雪国へ_200401901.csv',
  status: 'ai_only',
  coveragePct: 100,
  translatedLines: 2,
  translator: 'AI(deepseek-v4.1-flash)',
  ownerGithubId: null,
  ownerGithubLogin: null,
  ownershipSource: 'ai',
  dataRelPath: null,
  aiRelPath: 'ai/story/produce_events/200401901.csv',
  hasTemplate: true,
  ...overrides,
});

describe('SCTranslationStudio lint & staging engine', () => {
  it('auto-resolves missing info row from filename storyId and suggests canonical rename', () => {
    const s = mockStory();
    const byInfo = new Map([[s.infoPath, s]]);
    const byId = new Map([[s.storyId, s]]);

    // Excel-saved CSV with BOM, CRLF, loosely named, and missing info/translator rows
    const raw =
      '\uFEFFid,name,text,trans\r\n2004019010001,恋鐘,おはよう,早上好\r\n2004019010002,プロデューサー,行くぞ,出发吧\r\n';

    const staged = stageSubmissionFile({
      originalName: '恋钟新卡.zip/第1话_200401901.csv',
      rawContent: raw,
      catalogByInfo: byInfo,
      catalogByStoryId: byId,
      currentUserId: 999,
      currentUserLogin: 'koganeFan',
      fallbackTranslatorName: '恋钟推',
    });

    expect(staged.infoPath).toBe('produce_events/200401901.json');
    expect(staged.suggestedRepoPath).toBe(s.suggestedPath);
    expect(staged.permissionStatus).toBe('allowed_claim');
    expect(staged.errorCount).toBe(0);
    expect(staged.normalizedContent).toContain('info,produce_events/200401901.json,,');
    expect(staged.normalizedContent).toContain('译者,恋钟推,,');
    expect(staged.normalizedContent.startsWith('\uFEFF')).toBe(false);
  });

  it('blocks uploading over another translator owned story while allowing self-update', () => {
    const owned = mockStory({
      status: 'human_full',
      ownershipSource: 'human',
      translator: '原译者',
      ownerGithubId: 1001,
      ownerGithubLogin: 'ownerA',
      dataRelPath: 'data/story/月岡恋鐘/【純雪エモーショナル】月岡恋鐘/01_いざ雪国へ_200401901.csv',
    });
    const byInfo = new Map([[owned.infoPath, owned]]);
    const byId = new Map([[owned.storyId, owned]]);
    const csv =
      'id,name,text,trans\n2004019010001,恋鐘,おはよう,早上好\ninfo,produce_events/200401901.json,,\n译者,路人B,,\n';

    const blocked = stageSubmissionFile({
      originalName: '1.csv',
      rawContent: csv,
      catalogByInfo: byInfo,
      catalogByStoryId: byId,
      currentUserId: 2002,
      currentUserLogin: 'otherB',
      fallbackTranslatorName: '路人B',
    });
    expect(blocked.permissionStatus).toBe('blocked_other_owner');

    const allowedSelf = stageSubmissionFile({
      originalName: '1.csv',
      rawContent: csv.replace('路人B', '原译者'),
      catalogByInfo: byInfo,
      catalogByStoryId: byId,
      currentUserId: 1001,
      currentUserLogin: 'ownerA',
      fallbackTranslatorName: '原译者',
    });
    expect(allowedSelf.permissionStatus).toBe('allowed_self_update');
  });

  it('rejects AI translator label inside human submission channel', () => {
    const csv =
      'id,name,text,trans\n2004019010001,恋鐘,おはよう,早上好\ninfo,produce_events/200401901.json,,\n译者,AI(deepseek-v4.1-flash),,\n';
    const issues = lintStoryCsv(csv, 'test.csv');
    expect(issues.some((i) => i.rule === 'ai-in-human-tier' && i.severity === 'error')).toBe(true);
  });

  it('imports TXT lines 1-to-1 into CSV trans column with punctuation normalization and alignment detection', () => {
    const templateCsv = [
      'id,name,text,trans',
      '2004019010001,恋鐘,おはよう\\n今日も頑張るばい,',
      'select,,はい,',
      '0000000000000,プロデューサー,わかった,',
      'info,produce_events/200401901.json,,',
      '译者,,,',
    ].join('\n');

    const alignedTxt = [
      '早上好,制作人!\\n今天也要加油~...',
      '好的',
      '『明白』--出发吧',
    ].join('\n');

    const ok = importTxtIntoCsv({
      templateCsvText: templateCsv,
      rawTxt: alignedTxt,
      translatorName: '恋钟推',
      autoPunctuation: true,
    });

    expect(ok.aligned).toBe(true);
    expect(ok.csvRowCount).toBe(3);
    expect(ok.txtLineCount).toBe(3);
    expect(ok.newlineDiffCount).toBe(0);
    expect(ok.outputCsv).toContain('早上好，制作人！\\n今天也要加油～……');
    expect(ok.outputCsv).toContain('“明白”——出发吧');
    expect(ok.outputCsv).toContain('译者,恋钟推,,');

    // Misaligned TXT (only 2 lines for 3 CSV rows) must flag aligned=false & missing_txt
    const bad = importTxtIntoCsv({
      templateCsvText: templateCsv,
      rawTxt: '早上好\\n今天加油\n好的',
      translatorName: '恋钟推',
    });
    expect(bad.aligned).toBe(false);
    expect(bad.diffCount).toBe(-1);
    expect(bad.previewRows[2].status).toBe('missing_txt');
    expect(normalizeImportedLine('测试...~')).toBe('测试……～');
  });

  it('overrides CSV translator row when proxy upload mode specifies another translator and rejects AI names', () => {
    const s = mockStory();
    const byInfo = new Map([[s.infoPath, s]]);
    const byId = new Map([[s.storyId, s]]);
    const csvWithSelf =
      'id,name,text,trans\n2004019010001,恋鐘,おはよう,早上好\ninfo,produce_events/200401901.json,,\n译者,代传者本人,,\n';

    const proxied = stageSubmissionFile({
      originalName: '1.csv',
      rawContent: csvWithSelf,
      catalogByInfo: byInfo,
      catalogByStoryId: byId,
      currentUserId: 361829602,
      currentUserLogin: 'Yiyiko',
      fallbackTranslatorName: 'Yiyiko',
      overrideTranslatorName: '真乃推',
    });

    expect(proxied.translator).toBe('真乃推');
    expect(proxied.errorCount).toBe(0);
    expect(proxied.normalizedContent).toContain('译者,真乃推,,');
    expect(proxied.normalizedContent).not.toContain('译者,代传者本人,,');

    const badAiProxy = stageSubmissionFile({
      originalName: '1.csv',
      rawContent: csvWithSelf,
      catalogByInfo: byInfo,
      catalogByStoryId: byId,
      currentUserId: 361829602,
      currentUserLogin: 'Yiyiko',
      fallbackTranslatorName: 'Yiyiko',
      overrideTranslatorName: 'AI(gpt-5)',
    });
    expect(badAiProxy.errorCount).toBeGreaterThan(0);
    expect(badAiProxy.issues.some((i) => i.rule === 'ai-in-human-tier')).toBe(true);
  });

  it('checks admin and allowlist membership by immutable GitHub numeric ID and enabled flag', () => {
    const al: AllowlistConfig = {
      version: 1,
      mode: 'strict',
      updatedAt: '2026-12-01T00:00:00Z',
      admins: [
        {
          id: 361829602,
          login: 'Yiyiko',
          displayName: 'Yiyiko',
          enabled: true,
          addedAt: '2026-12-01T00:00:00Z',
          addedBy: 'system',
        },
      ],
      translators: [
        {
          id: 777001,
          login: 'old_handle',
          displayName: '授权译者',
          enabled: true,
          addedAt: '2026-12-01T00:00:00Z',
          addedBy: 'Yiyiko',
        },
        {
          id: 777002,
          login: 'revoked_user',
          displayName: '已停用',
          enabled: false,
          addedAt: '2026-12-01T00:00:00Z',
          addedBy: 'Yiyiko',
        },
      ],
    };

    const adminUser: GitHubUser = { id: 361829602, login: 'Yiyiko', name: 'Yiyiko', avatar_url: '', html_url: 'https://github.com/Yiyiko' };
    const renamedTranslator: GitHubUser = { id: 777001, login: 'new_handle', name: '改名译者', avatar_url: '', html_url: 'https://github.com/new_handle' };
    const disabledUser: GitHubUser = { id: 777002, login: 'revoked_user', name: null, avatar_url: '', html_url: 'https://github.com/revoked_user' };
    const stranger: GitHubUser = { id: 999999, login: 'stranger', name: null, avatar_url: '', html_url: 'https://github.com/stranger' };

    expect(isUserAdmin(al, adminUser, DEFAULT_SETTINGS)).toBe(true);
    expect(isUserAllowlisted(al, adminUser, DEFAULT_SETTINGS)).toBe(true);
    expect(isUserAdmin(al, renamedTranslator, DEFAULT_SETTINGS)).toBe(false);
    expect(isUserAllowlisted(al, renamedTranslator, DEFAULT_SETTINGS)).toBe(true);
    expect(isUserAllowlisted(al, disabledUser, DEFAULT_SETTINGS)).toBe(false);
    expect(isUserAllowlisted(al, stranger, DEFAULT_SETTINGS)).toBe(false);
  });

  it('compares plugin sync commits and cascades workflow_dispatch -> repository_dispatch -> trigger_file fallback', async () => {
    expect(isCommitSynced('fbdc7a9d80c8', 'fbdc7a9d')).toBe(true);
    expect(isCommitSynced('fbdc7a9d', '74709b17')).toBe(false);
    expect(isCommitSynced(null, '74709b17')).toBe(false);

    const adminSession: AuthSession = {
      token: 'ghp_test_token',
      user: { id: 361829602, login: 'Yiyiko', name: 'Yiyiko', avatar_url: '', html_url: '' },
      translatorDisplayName: 'Yiyiko',
      authMode: 'pat',
    };

    // 1. Direct workflow_dispatch succeeds on first try
    const mockFetch1 = vi.fn(async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
    const res1 = await triggerPluginSync({
      session: adminSession,
      settings: DEFAULT_SETTINGS,
      fetchImpl: mockFetch1,
    });
    expect(res1.method).toBe('workflow_dispatch');
    expect(mockFetch1).toHaveBeenCalledTimes(1);

    // 2. Falls back to repository_dispatch when workflow_dispatch returns 403
    let calls2 = 0;
    const mockFetch2 = vi.fn(async () => {
      calls2 += 1;
      return calls2 === 1
        ? new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 })
        : new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const res2 = await triggerPluginSync({
      session: adminSession,
      settings: DEFAULT_SETTINGS,
      fetchImpl: mockFetch2,
    });
    expect(res2.method).toBe('repository_dispatch');
    expect(calls2).toBe(2);

    // 3. Falls back to Contents API data/sync-trigger.json when both dispatches return 403
    const urls3: string[] = [];
    const mockFetch3 = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls3.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('/dispatches')) {
        return new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 });
      }
      if (url.includes('/contents/data/sync-trigger.json') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ sha: 'prev_sha_123' }), { status: 200 });
      }
      if (url.includes('/contents/data/sync-trigger.json') && init?.method === 'PUT') {
        return new Response(JSON.stringify({ content: { sha: 'next_sha_456' } }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const res3 = await triggerPluginSync({
      session: adminSession,
      settings: DEFAULT_SETTINGS,
      fetchImpl: mockFetch3,
    });
    expect(res3.method).toBe('trigger_file');
    expect(urls3.some((u) => u.startsWith('PUT ') && u.includes('data/sync-trigger.json'))).toBe(true);

    // 4. fetchPluginSyncStatus correctly flags behind vs up-to-date
    const mockStatusFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('manifest.json')) {
        return new Response(
          JSON.stringify({
            version: '0.3.18',
            generatedAt: '2026-12-08T20:49:40Z',
            upstreamCommit: 'fbdc7a9d80c8',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/commits/main')) {
        return new Response(
          JSON.stringify({
            sha: '74709b179999',
            commit: { message: 'feat(story): new translation', committer: { date: '2026-12-09T14:20:00Z' } },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const status = await fetchPluginSyncStatus(DEFAULT_SETTINGS, 'ghp_test', undefined, mockStatusFetch);
    expect(status.pluginVersion).toBe('0.3.18');
    expect(status.isUpToDate).toBe(false);
    expect(status.dataLatestCommit).toBe('74709b179999');
  });

  it('uses relaxed 20-char dialogue & 12-char select thresholds and parses lines for 16:9 story preview', () => {
    const line19 = '一二三四五六七八九十一二三四五六七八九';
    const line20 = `${line19}十`;
    const line25 = `${line20}一二三四五`;
    const csv = [
      'id,name,text,trans',
      `2004019010001,恋鐘,おはよう,${line20}`,
      `2004019010002,恋鐘,長いセリフ,${line25}`,
      '2004019010003,プロデューサー,未翻訳,',
      'select,,はい,一二三四五六七八九十一二',
      '2004019010004,恋鐘,四行テスト,一行目\\n二行目\\n三行目\\n四行目',
      'info,produce_events/200401901.json,,',
      '译者,フォーラ,,',
    ].join('\n');

    const preview = parseStoryCsvForPreview(csv, 'test.csv');
    expect(preview.translator).toBe('フォーラ');
    expect(preview.lines).toHaveLength(5);
    expect(preview.lines[0].isOverRecommended).toBe(false);
    expect(preview.lines[0].issues).toHaveLength(0);
    expect(preview.lines[1].isOverRecommended).toBe(true);
    expect(preview.lines[1].isHardOverflow).toBe(true);
    expect(preview.lines[2].isUntranslated).toBe(true);
    expect(preview.lines[3].isSelect).toBe(true);
    expect(preview.lines[3].isOverRecommended).toBe(false);
    expect(preview.lines[4].isTooManyLines).toBe(true);
    expect(preview.stats.missingCount).toBe(1);
    expect(preview.stats.hardOverflowCount).toBe(1);
    expect(preview.stats.tooManyLinesCount).toBe(1);
  });

  it('restricts story retraction strictly to solo owner or admin and builds Git Tree delete item', () => {
    const owned = mockStory({
      status: 'human_full',
      ownershipSource: 'human',
      translator: '原译者',
      ownerGithubId: 1001,
      ownerGithubLogin: 'ownerA',
      dataRelPath: 'data/story/x.csv',
    });
    const legacy = mockStory({
      status: 'human_full',
      ownershipSource: 'legacy',
      translator: '老译者',
      ownerGithubId: null,
      ownerGithubLogin: null,
      dataRelPath: 'data/story/legacy.csv',
    });
    const aiOnly = mockStory({ status: 'ai_only', dataRelPath: null });

    expect(canRetractStory(owned, 1001, false)).toBe(true);
    expect(canRetractStory(owned, 2002, false)).toBe(false);
    expect(canRetractStory(owned, null, false)).toBe(false);
    expect(canRetractStory(owned, 9999, true)).toBe(true);
    expect(canRetractStory(legacy, 1001, false)).toBe(false);
    expect(canRetractStory(legacy, 9999, true)).toBe(true);
    expect(canRetractStory(aiOnly, 1001, true)).toBe(false);

    expect(buildDeleteTreeItem('data/story/x.csv')).toEqual({
      path: 'data/story/x.csv',
      mode: '100644',
      type: 'blob',
      sha: null,
    });
  });

  it('triggers R2 catalog sync via workflow_dispatch and falls back to meta/r2-sync-trigger.json on 403', async () => {
    const adminSession: AuthSession = {
      token: 'ghp_admin_token',
      translatorDisplayName: 'Yiyiko',
      authMode: 'pat',
      user: {
        id: 1,
        login: 'Yiyiko',
        name: 'Yiyiko',
        avatar_url: '',
        html_url: 'https://github.com/Yiyiko',
      },
    };

    const directFetch = vi.fn(async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
    const directRes = await triggerScViewerCardSync({
      session: adminSession,
      settings: DEFAULT_SETTINGS,
      fetchImpl: directFetch,
    });
    expect(directRes.method).toBe('workflow_dispatch');

    const fallbackCalls: Array<{ url: string; method: string }> = [];
    const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      fallbackCalls.push({ url, method });
      if (url.includes('/dispatches')) {
        return new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), {
          status: 403,
        });
      }
      if (url.includes(`/contents/${R2_SYNC_TRIGGER_FILE}`) && method === 'GET') {
        return new Response(JSON.stringify({ sha: 'oldsha123' }), { status: 200 });
      }
      if (url.includes(`/contents/${R2_SYNC_TRIGGER_FILE}`) && method === 'PUT') {
        return new Response(JSON.stringify({ content: { sha: 'newsha456' } }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const fallbackRes = await triggerScViewerCardSync({
      session: adminSession,
      settings: DEFAULT_SETTINGS,
      fetchImpl: fallbackFetch,
    });
    expect(fallbackRes.method).toBe('trigger_file');
    expect(fallbackCalls.some((c) => c.method === 'PUT' && c.url.includes(R2_SYNC_TRIGGER_FILE))).toBe(true);
  });
});
