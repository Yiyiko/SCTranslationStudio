import { describe, expect, it } from 'vitest';
import {
  escapeAssText,
  formatAssTimecode,
  generateAssSubtitle,
  hexRgbToAssBgr,
} from '../src/lib/ass-subtitle';
import { evaluateVideoExportPermission } from '../src/lib/offline-video-exporter';
import type { AuthSession, CatalogStoryEntry } from '../src/types/catalog';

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

  it('restricts video export strictly to the story uploader or admins', () => {
    const story = {
      ownerGithubId: 1001,
      ownershipSource: 'human',
      translator: '译者甲',
    } as CatalogStoryEntry;
    const uploaderSession = { user: { id: 1001, login: 'a' } } as AuthSession;
    const otherSession = { user: { id: 2002, login: 'b' } } as AuthSession;

    expect(evaluateVideoExportPermission({ story, session: null, isAdmin: false }).allowed).toBe(false);
    expect(evaluateVideoExportPermission({ story, session: otherSession, isAdmin: false }).allowed).toBe(false);
    expect(evaluateVideoExportPermission({ story, session: uploaderSession, isAdmin: false }).allowed).toBe(true);
    expect(evaluateVideoExportPermission({ story, session: otherSession, isAdmin: true }).allowed).toBe(true);
    expect(
      evaluateVideoExportPermission({
        story: { ...story, ownerGithubId: null, ownershipSource: 'ai' },
        session: uploaderSession,
        isAdmin: false,
      }).allowed,
    ).toBe(false);
  });
});
