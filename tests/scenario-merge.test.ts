import { describe, expect, it } from 'vitest';
import {
  buildScenarioPopupMeta,
  mergeScenarioTracksWithLines,
  parseEventTypeAndId,
  type MergeableTranslationLine,
  type RawScenarioTrack,
} from '../src/lib/scenario-merge';
import type { CatalogStoryEntry } from '../src/types/catalog';

describe('scenario-merge (CSV translation injection for ShinyScenarioViewer)', () => {
  it('injects text_cn/select_cn by ID priority + sequence fallback, preserves JP speaker, and builds bidirectional index maps', () => {
    const rawTracks: RawScenarioTrack[] = [
      { bg: '00101', bgm: 'bgm001' }, // non-dialogue track
      { id: '2004019010001', speaker: '恋鐘', text: 'おはよう\\n今日も頑張るばい' },
      { id: '0000000000000', speaker: 'プロデューサー', text: '行くぞ' },
      { select: 'はい', nextLabel: 'A' },
      { select: 'ちょっと待って', nextLabel: 'B' },
      { id: '2004019010004', speaker: '恋鐘', text: '未翻訳テスト' },
    ];

    const lines: MergeableTranslationLine[] = [
      { index: 0, id: '2004019010001', isSelect: false, textJp: 'おはよう\n今日も頑張るばい', trans: '早上好\n今天也要加油' },
      { index: 1, id: '0000000000000', isSelect: false, textJp: '行くぞ', trans: '出发吧' },
      { index: 2, id: 'select', isSelect: true, textJp: 'はい', trans: '好的' },
      { index: 3, id: 'select', isSelect: true, textJp: 'ちょっと待って', trans: '等一下' },
      { index: 4, id: '2004019010004', isSelect: false, textJp: '未翻訳テスト', trans: '' },
    ];

    const res = mergeScenarioTracksWithLines(rawTracks, lines);
    expect(res.totalDialogueTracks).toBe(5);
    expect(res.matchedCount).toBe(5);
    expect(res.unmatchedTrackCount).toBe(0);
    expect(res.untranslatedCount).toBe(1);

    // Track 0 untouched
    expect(res.tracks[0]._sczhLineIdx).toBeUndefined();
    // Track 1: text_cn injected, JP speaker untouched!
    expect(res.tracks[1].text_cn).toBe('早上好\n今天也要加油');
    expect(res.tracks[1].speaker).toBe('恋鐘');
    expect(res.tracks[1]._sczhLineIdx).toBe(0);
    // Track 2: sequential match for 0000000000000
    expect(res.tracks[2].text_cn).toBe('出发吧');
    expect(res.tracks[2].speaker).toBe('プロデューサー');
    // Track 3 & 4: select_cn injected
    expect(res.tracks[3].select_cn).toBe('好的');
    expect(res.tracks[4].select_cn).toBe('等一下');
    // Track 5: untranslated -> no text_cn so player falls back to original JP
    expect(res.tracks[5].text_cn).toBeUndefined();
    expect(res.tracks[5]._sczhLineIdx).toBe(4);

    // Bidirectional index maps
    expect(res.lineToTrackIndex.get(0)).toBe(1);
    expect(res.lineToTrackIndex.get(3)).toBe(4);
    expect(res.trackToLineIndex.get(5)).toBe(4);
  });

  it('handles array-form multi-select tracks and reports unmatched tracks cleanly', () => {
    const rawTracks: RawScenarioTrack[] = [
      { select: [{ text: '選択肢1', nextLabel: 'L1' }, { text: '選択肢2', nextLabel: 'L2' }] },
      { id: '9999999990001', speaker: '真乃', text: '余分な行' },
    ];
    const lines: MergeableTranslationLine[] = [
      { index: 0, id: 'select', isSelect: true, textJp: '選択肢1', trans: '选项一' },
      { index: 1, id: 'select', isSelect: true, textJp: '選択肢2', trans: '选项二' },
    ];

    const res = mergeScenarioTracksWithLines(rawTracks, lines);
    expect(res.matchedCount).toBe(1);
    expect(res.unmatchedTrackCount).toBe(1);
    expect(res.tracks[0].select).toEqual([
      { text: '选项一', nextLabel: 'L1' },
      { text: '选项二', nextLabel: 'L2' },
    ]);
    expect(res.tracks[1].text_cn).toBeUndefined();
  });

  it('parses eventType/eventId from infoPath and builds chapter title popup metadata', () => {
    expect(parseEventTypeAndId('produce_events/200302201.json')).toEqual({
      eventType: 'produce_events',
      eventId: '200302201',
    });
    expect(parseEventTypeAndId('support_skills/001/promise_recover.json')).toEqual({
      eventType: 'support_skills',
      eventId: '001/promise_recover',
    });
    expect(parseEventTypeAndId('')).toBeNull();

    const pMeta = buildScenarioPopupMeta(
      {
        subCategory: 'p_card',
        cardCode: '1040010040',
        title: '秋香る',
        titleZh: '秋香浮动',
      } as CatalogStoryEntry,
      'fallback',
    );
    expect(pMeta).toEqual({
      cardId: '1040010040',
      name: '秋香浮动',
      catIcon: 'idol',
    });

    const sMeta = buildScenarioPopupMeta(
      {
        subCategory: 's_card',
        cardCode: '2040010040',
        title: 'サポート話',
        titleZh: '',
      } as CatalogStoryEntry,
      'fallback',
    );
    expect(sMeta?.catIcon).toBe('support');
    expect(sMeta?.name).toBe('サポート話');
  });
});
