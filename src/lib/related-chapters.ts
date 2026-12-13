import type { AuthSession, CatalogChapterGroup, CatalogStoryEntry } from '../types/catalog';
import {
  evaluateVideoExportPermission,
  isAiTranslatedStory,
  type VideoExportPermission,
} from './offline-video-exporter';

export interface BatchExportEpisodeItem {
  story: CatalogStoryEntry;
  chapterKey: string;
  chapterTitle: string;
  permission: VideoExportPermission;
  isAi: boolean;
  isUntranslated: boolean;
  defaultSelected: boolean;
}

export interface BatchExportChapterGroup {
  chapter: CatalogChapterGroup;
  relationLabel: string;
  isAnchor: boolean;
  episodes: BatchExportEpisodeItem[];
  eligibleCount: number;
  defaultSelectedCount: number;
}

function parseReleaseDateMs(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

function diffDaysAbs(aMs: number | null, bMs: number | null): number | null {
  if (aMs === null || bMs === null) return null;
  return Math.round(Math.abs(aMs - bMs) / 86_400_000);
}

export function sortChapterStories(stories: readonly CatalogStoryEntry[]): CatalogStoryEntry[] {
  return [...stories].sort(
    (a, b) => a.part.localeCompare(b.part) || a.storyId.localeCompare(b.storyId),
  );
}

export interface RelatedChapterMatch {
  chapter: CatalogChapterGroup;
  relationLabel: string;
  sameUnit: boolean;
  dayGap: number;
}

/**
 * Discover related cards & event chapters for batch video/ASS export:
 * - Event chapter -> same-unit P/S cards within ±7 days + exact same-day cards
 * - P/S card -> same-unit event chapters & cards within ±7 days + exact same-day cards
 * - Other chapters -> same-unit chapters released within ±7 days
 */
export function findRelatedChapters(
  anchor: CatalogChapterGroup,
  allChapters: readonly CatalogChapterGroup[],
  storiesByChapter: ReadonlyMap<string, readonly CatalogStoryEntry[]>,
  maxResults = 12,
): RelatedChapterMatch[] {
  const anchorMs = parseReleaseDateMs(anchor.releaseDate);
  if (anchorMs === null) return [];

  const anchorIsCard = anchor.subCategory === 'p_card' || anchor.subCategory === 's_card';
  const anchorIsEvent = anchor.subCategory === 'event';
  const matches: RelatedChapterMatch[] = [];

  for (const ch of allChapters) {
    if (ch.chapterKey === anchor.chapterKey) continue;
    const eps = storiesByChapter.get(ch.chapterKey);
    if (!eps || eps.length === 0) continue;

    const chMs = parseReleaseDateMs(ch.releaseDate);
    const gap = diffDaysAbs(anchorMs, chMs);
    if (gap === null || gap > 7) continue;

    const sameUnit = Boolean(anchor.unitId && ch.unitId === anchor.unitId);
    const chIsCard = ch.subCategory === 'p_card' || ch.subCategory === 's_card';
    const chIsEvent = ch.subCategory === 'event';

    let relationLabel: string | null = null;
    if (anchorIsEvent) {
      if (chIsCard && sameUnit) {
        relationLabel = gap === 0 ? '同期活动关联卡' : '同期关联卡';
      } else if (chIsCard && gap === 0) {
        relationLabel = '同日实装卡';
      }
    } else if (anchorIsCard) {
      if (chIsEvent && sameUnit) {
        relationLabel = '同期关联活动';
      } else if (chIsCard && sameUnit) {
        relationLabel = gap === 0 ? '同池 / 同日关联卡' : '同期同组合关联卡';
      } else if (chIsCard && gap === 0) {
        relationLabel = '同日实装关联卡';
      }
    } else if (sameUnit && (chIsCard || chIsEvent || ch.subCategory === anchor.subCategory)) {
      relationLabel = gap === 0 ? '同日关联章节' : '同期关联章节';
    }

    if (!relationLabel) continue;
    matches.push({
      chapter: ch,
      relationLabel,
      sameUnit,
      dayGap: gap,
    });
  }

  const categoryPriority = (sub: CatalogChapterGroup['subCategory']): number => {
    if (sub === 'event') return 0;
    if (sub === 'p_card') return 1;
    if (sub === 's_card') return 2;
    return 3;
  };

  matches.sort((a, b) => {
    if (a.sameUnit !== b.sameUnit) return a.sameUnit ? -1 : 1;
    if (a.dayGap !== b.dayGap) return a.dayGap - b.dayGap;
    const pa = categoryPriority(a.chapter.subCategory);
    const pb = categoryPriority(b.chapter.subCategory);
    if (pa !== pb) return pa - pb;
    return a.chapter.title.localeCompare(b.chapter.title);
  });

  return matches.slice(0, maxResults);
}

export function buildBatchExportChapterGroup(params: {
  chapter: CatalogChapterGroup;
  stories: readonly CatalogStoryEntry[];
  relationLabel: string;
  isAnchor: boolean;
  session: AuthSession | null | undefined;
  isAdmin: boolean;
  ownerFeatureEnabled?: boolean;
}): BatchExportChapterGroup {
  const {
    chapter,
    stories,
    relationLabel,
    isAnchor,
    session,
    isAdmin,
    ownerFeatureEnabled = false,
  } = params;
  const sorted = sortChapterStories(stories);
  const episodes: BatchExportEpisodeItem[] = sorted.map((story) => {
    const isAi = isAiTranslatedStory(story, null);
    const isUntranslated = story.status === 'untranslated';
    const permission = evaluateVideoExportPermission({
      story,
      session,
      isAdmin,
      ownerFeatureEnabled,
      sourceKind: isAi ? 'ai' : undefined,
    });
    const defaultSelected = isAnchor && permission.allowed && !isUntranslated;
    return {
      story,
      chapterKey: chapter.chapterKey,
      chapterTitle: chapter.title,
      permission,
      isAi,
      isUntranslated,
      defaultSelected,
    };
  });

  return {
    chapter,
    relationLabel,
    isAnchor,
    episodes,
    eligibleCount: episodes.filter((e) => e.permission.allowed).length,
    defaultSelectedCount: episodes.filter((e) => e.defaultSelected).length,
  };
}
