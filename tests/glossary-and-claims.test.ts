import { describe, expect, it } from 'vitest';
import {
  analyzeLineGlossary,
  applyGlossaryReplacement,
  collectGlossaryWarningIndices,
} from '../src/lib/glossary-hints';
import {
  buildClaimIssueBody,
  canClaimStory,
  canManageClaim,
  formatRemainingClaimDays,
  parseClaimIssueClient,
  type RawGitHubIssue,
} from '../src/lib/claims-service';
import { formatBytesCompact } from '../src/lib/desktop-asset-cache';
import type { CatalogStoryEntry, StoryClaimRecord } from '../src/types/catalog';
import type { PreviewLineItem } from '../src/lib/story-preview';

function makeLine(overrides: Partial<PreviewLineItem>): PreviewLineItem {
  return {
    index: 0,
    csvLineNo: 2,
    id: '001',
    speaker: '真乃',
    textJp: 'プロデューサーさん、283プロのレッスンですね！',
    transZh: '制片人先生，是283制片厂的课程呢！',
    isSelect: false,
    isUntranslated: false,
    zhLines: ['制片人先生，是283制片厂的课程呢！'],
    jpLines: ['プロデューサーさん、283プロのレッスンですね！'],
    lineWidths: [18],
    maxLineWidth: 18,
    maxRecommendedWidth: 20,
    hardOverflowWidth: 24,
    isOverRecommended: false,
    isHardOverflow: false,
    isTooManyLines: false,
    issues: [],
    ...overrides,
  };
}

function makeStory(overrides: Partial<CatalogStoryEntry>): CatalogStoryEntry {
  return {
    infoPath: 'produce_events/100100101.json',
    storyId: '100100101',
    cat: 'produce_events',
    unitId: 'illumination_stars',
    charId: 'mano',
    charNameJp: '櫻木真乃',
    charNameZh: '樱木真乃',
    subCategory: 'p_card',
    typeLabel: 'P卡剧情',
    chapterKey: 'ch-1',
    cardOrEventName: 'テストカード',
    title: '第1话',
    titleZh: '第1话',
    part: '1',
    releaseDate: '2026-12-01',
    timelineOrder: 1,
    totalLines: 20,
    suggestedPath: 'data/story/test.csv',
    status: 'ai_only',
    coveragePct: 0,
    translatedLines: 0,
    translator: 'AI',
    ownerGithubId: null,
    ownerGithubLogin: null,
    ownershipSource: 'ai',
    dataRelPath: null,
    aiRelPath: 'ai/story/test.csv',
    hasTemplate: true,
    ...overrides,
  };
}

describe('glossary-hints engine', () => {
  it('detects built-in mistranslations, original term refs, and speaker tone hints', () => {
    const line = makeLine({});
    const analysis = analyzeLineGlossary(line);

    expect(analysis.warnings.map((w) => w.wrong)).toContain('制片人');
    expect(analysis.warnings.map((w) => w.wrong)).toContain('283制片厂');
    expect(analysis.termRefs.map((t) => t.zh)).toContain('制作人');
    expect(analysis.termRefs.map((t) => t.zh)).toContain('283事务所');
    expect(analysis.speakerHint?.label).toBe('樱木真乃');
  });

  it('supports custom glossary rules and one-click replacement', () => {
    const line = makeLine({ transZh: '大家一起加油吧，小雾！' });
    const custom = [{ id: 'c1', wrong: '小雾', suggested: '雾子' }];
    const analysis = analyzeLineGlossary(line, custom);
    expect(analysis.warnings).toHaveLength(1);
    expect(analysis.warnings[0].suggested).toBe('雾子');

    const fixed = applyGlossaryReplacement(line.transZh, '小雾', '雾子');
    expect(fixed).toBe('大家一起加油吧，雾子！');

    const indices = collectGlossaryWarningIndices([line, makeLine({ index: 1, transZh: '正常译文' })], custom);
    expect(Array.from(indices)).toEqual([0]);
  });
});

describe('claims-service helpers', () => {
  it('parses valid open [CLAIM] issues and ignores expired ones', () => {
    const body = buildClaimIssueBody({
      infoPath: 'produce_events/100100101.json',
      storyId: '100100101',
      title: '测试卡 #1',
      translatorName: '真乃推',
      expiresAt: '2026-12-27T00:00:00.000Z',
      expiresDays: 14,
      note: '周末交稿',
    });
    const issue: RawGitHubIssue = {
      number: 55,
      title: '[CLAIM] produce_events/100100101.json',
      body,
      state: 'open',
      html_url: 'https://github.com/Yiyiko/SCTranslationData-zh/issues/55',
      created_at: '2026-12-13T00:00:00.000Z',
      updated_at: '2026-12-13T00:00:00.000Z',
      user: { id: 777, login: 'manofan' },
    };

    const active = parseClaimIssueClient(issue, Date.parse('2026-12-14T00:00:00.000Z'));
    expect(active).not.toBeNull();
    expect(active?.claimerDisplayName).toBe('真乃推');
    expect(active?.note).toBe('周末交稿');
    expect(formatRemainingClaimDays(active!.expiresAt, Date.parse('2026-12-14T00:00:00.000Z'))).toBe('剩余 13 天');

    const expired = parseClaimIssueClient(issue, Date.parse('2026-12-28T00:00:00.000Z'));
    expect(expired).toBeNull();
  });

  it('enforces claim eligibility and management permissions', () => {
    const aiStory = makeStory({ status: 'ai_only' });
    const fullStory = makeStory({ status: 'human_full' });
    const otherPartial = makeStory({ status: 'human_partial', ownerGithubId: 999 });
    const claim: StoryClaimRecord = {
      infoPath: aiStory.infoPath,
      storyId: aiStory.storyId,
      title: '测试',
      issueNumber: 55,
      issueUrl: 'https://example.com/55',
      claimerGithubId: 777,
      claimerLogin: 'manofan',
      claimerDisplayName: '真乃推',
      claimedAt: '2026-12-13T00:00:00.000Z',
      expiresAt: '2099-12-27T00:00:00.000Z',
      note: '',
    };

    expect(canClaimStory(aiStory, null, 111)).toBe(true);
    expect(canClaimStory(aiStory, claim, 111)).toBe(false);
    expect(canClaimStory(fullStory, null, 111)).toBe(false);
    expect(canClaimStory(otherPartial, null, 111)).toBe(false);
    expect(canClaimStory(otherPartial, null, 999)).toBe(true);

    expect(canManageClaim(claim, 777, false)).toBe(true);
    expect(canManageClaim(claim, 111, false)).toBe(false);
    expect(canManageClaim(claim, 111, true)).toBe(true);
  });

  it('formats byte sizes cleanly', () => {
    expect(formatBytesCompact(0)).toBe('0 B');
    expect(formatBytesCompact(2048)).toBe('2.0 KB');
    expect(formatBytesCompact(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});
