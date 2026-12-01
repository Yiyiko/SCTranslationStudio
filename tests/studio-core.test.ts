import { describe, expect, it } from 'vitest';
import { lintStoryCsv, stageSubmissionFile } from '../src/lib/lint-core';
import type { CatalogStoryEntry } from '../src/types/catalog';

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
});
