import { describe, expect, it } from 'vitest';
import {
  escapeAssText,
  formatAssTimecode,
  generateAssSubtitle,
  hexRgbToAssBgr,
} from '../src/lib/ass-subtitle';
import { evaluateVideoExportPermission } from '../src/lib/offline-video-exporter';
import { findRelatedChapters } from '../src/lib/related-chapters';
import type { AuthSession, CatalogChapterGroup, CatalogStoryEntry } from '../src/types/catalog';

describe('Aegisub ASS subtitle generator', () => {
  it('formats frame timecodes and converts #RRGGBB to ASS BBGGRR', () => {
    expect(formatAssTimecode(0, 60)).toBe('0:00:00.00');
    expect(formatAssTimecode(90, 60)).toBe('0:00:01.50');
    expect(formatAssTimecode(3661 * 30, 30)).toBe('1:01:01.00');
    expect(hexRgbToAssBgr('#FFBAD6')).toBe('D6BAFF');
    expect(hexRgbToAssBgr('#50D0D0')).toBe('D0D050');
  });

  it('escapes braces, newlines, and generates official idol colors for zh/bilingual/blank modes', () => {
    expect(escapeAssText('你好{测试}\n下一行\\n原样')).toBe('你好｛测试｝\\N下一行＼n原样');

    const baseOpts = {
      title: 'テスト',
      mediaFilename: 'story_1080p60.mp4',
      encodedFrames: 600,
      fps: 60,
      subtitleChanges: [
        { frame: 30, index: 0, append: false, newline: false },
        { frame: 180, index: 1, append: false, newline: false },
        { frame: 360, index: null },
      ],
      trackLines: [
        { speaker: '真乃', textZh: '早上好，制作人！', textJp: 'おはようございます、プロデューサーさん！' },
        { speaker: 'プロデューサー', textZh: '早啊真乃。', textJp: 'おはよう、真乃。' },
      ],
      useCharacterColors: true,
    };

    const zh = generateAssSubtitle({ ...baseOpts, mode: 'zh' });
    expect(zh.eventCount).toBe(2);
    expect(zh.content.startsWith('\uFEFF[Script Info]')).toBe(true);
    expect(zh.content).toContain('Style: 真乃,Microsoft YaHei,126,&H00D6BAFF,');
    expect(zh.content).toContain('Dialogue: 0,0:00:00.50,0:00:03.00,真乃,真乃,0,0,0,,早上好，制作人！');
    expect(zh.content).toContain('Dialogue: 0,0:00:03.00,0:00:06.00,缺省,制作人,0,0,0,,早啊真乃。');

    const bi = generateAssSubtitle({ ...baseOpts, mode: 'bilingual' });
    expect(bi.content).toContain('早上好，制作人！\\N{\\fs82\\c&H00E2E8F0&}おはようございます、プロデューサーさん！');

    const blank = generateAssSubtitle({ ...baseOpts, mode: 'blank' });
    expect(blank.content).toContain('Dialogue: 0,0:00:00.50,0:00:03.00,真乃,真乃,0,0,0,,\r\n');
  });

  it('restricts Chinese video export to uploader/admin, blocks AI even for admins, and keeps Japanese raw open', () => {
    const story = {
      status: 'human_full',
      ownerGithubId: 1001,
      ownershipSource: 'human',
      translator: '译者甲',
    } as CatalogStoryEntry;
    const uploaderSession = { user: { id: 1001, login: 'a' } } as AuthSession;
    const otherSession = { user: { id: 2002, login: 'b' } } as AuthSession;

    const guestPerm = evaluateVideoExportPermission({ story, session: null, isAdmin: false });
    expect(guestPerm.allowed).toBe(false);
    expect(guestPerm.allowChineseTrans).toBe(false);
    expect(guestPerm.allowJapaneseRaw).toBe(true);

    const otherPerm = evaluateVideoExportPermission({ story, session: otherSession, isAdmin: false });
    expect(otherPerm.allowed).toBe(false);
    expect(otherPerm.allowJapaneseRaw).toBe(true);

    expect(evaluateVideoExportPermission({ story, session: uploaderSession, isAdmin: false }).allowed).toBe(true);
    expect(evaluateVideoExportPermission({ story, session: otherSession, isAdmin: true }).allowed).toBe(true);

    // AI translations are blocked from Chinese export EVEN for admins, while Japanese raw stays open
    const aiStory = { ...story, status: 'ai_only' as const, ownerGithubId: null, ownershipSource: 'ai' as const };
    const aiAdminPerm = evaluateVideoExportPermission({ story: aiStory, session: otherSession, isAdmin: true });
    expect(aiAdminPerm.allowed).toBe(false);
    expect(aiAdminPerm.allowChineseTrans).toBe(false);
    expect(aiAdminPerm.allowJapaneseRaw).toBe(true);

    const aiSourcePerm = evaluateVideoExportPermission({
      story,
      session: uploaderSession,
      isAdmin: true,
      sourceKind: 'ai',
    });
    expect(aiSourcePerm.allowed).toBe(false);
    expect(aiSourcePerm.allowJapaneseRaw).toBe(true);

    // Untranslated stories cannot export Chinese, but Japanese raw stays open
    const untranslated = { ...story, status: 'untranslated' as const, ownerGithubId: null, ownershipSource: 'none' as const };
    const untranPerm = evaluateVideoExportPermission({ story: untranslated, session: otherSession, isAdmin: true });
    expect(untranPerm.allowed).toBe(false);
    expect(untranPerm.allowJapaneseRaw).toBe(true);
  });

  it('discovers synchronous related cards & event chapters within 7 days', () => {
    const mkChapter = (overrides: Partial<CatalogChapterGroup>): CatalogChapterGroup => ({
      chapterKey: 'ch',
      unitId: 'illumination',
      charId: 'mano',
      charNameJp: '櫻木真乃',
      charNameZh: '樱木真乃',
      subCategory: 'p_card',
      typeLabel: 'P卡',
      title: 'Test',
      releaseDate: '2026-12-10',
      year: '2026',
      timelineOrder: 1,
      storyIds: ['1'],
      totalStories: 1,
      humanFullCount: 1,
      humanPartialCount: 0,
      aiOnlyCount: 0,
      untranslatedCount: 0,
      translators: [],
      ...overrides,
    });

    const eventCh = mkChapter({ chapterKey: 'ev1', subCategory: 'event', charId: null, title: '照明星活动', releaseDate: '2026-12-10' });
    const sameDayCard = mkChapter({ chapterKey: 'card1', subCategory: 's_card', title: '活动奖励S卡', releaseDate: '2026-12-10' });
    const plus3Card = mkChapter({ chapterKey: 'card2', subCategory: 'p_card', title: '同期卡池P卡', releaseDate: '2026-12-13' });
    const farCard = mkChapter({ chapterKey: 'card3', subCategory: 'p_card', title: '旧卡', releaseDate: '2026-10-01' });
    const otherUnitSameDay = mkChapter({ chapterKey: 'card4', unitId: 'alstroemeria', subCategory: 'p_card', title: '同日他团卡', releaseDate: '2026-12-10' });

    const dummyStory = { infoPath: 'x.json', storyId: '1', part: '1' } as CatalogStoryEntry;
    const map = new Map<string, CatalogStoryEntry[]>([
      ['ev1', [dummyStory]],
      ['card1', [dummyStory]],
      ['card2', [dummyStory]],
      ['card3', [dummyStory]],
      ['card4', [dummyStory]],
    ]);

    const matches = findRelatedChapters(eventCh, [eventCh, sameDayCard, plus3Card, farCard, otherUnitSameDay], map);
    expect(matches.map((m) => m.chapter.chapterKey)).toEqual(['card1', 'card2', 'card4']);
    expect(matches[0].relationLabel).toBe('同期活动关联卡');
  });
});
