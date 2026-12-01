import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, isUserAdmin, isUserAllowlisted } from '../src/lib/data-service';
import { lintStoryCsv, stageSubmissionFile } from '../src/lib/lint-core';
import { importTxtIntoCsv, normalizeImportedLine } from '../src/lib/txt-import';
import type { AllowlistConfig, CatalogStoryEntry, GitHubUser } from '../src/types/catalog';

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
});
