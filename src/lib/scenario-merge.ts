import type { CatalogStoryEntry } from '../types/catalog';

export type RawScenarioTrack = Record<string, unknown>;

export interface MergeableTranslationLine {
  index: number;
  id: string;
  isSelect: boolean;
  textJp: string;
  trans: string;
}

export interface MergedScenarioResult {
  tracks: RawScenarioTrack[];
  lineToTrackIndex: Map<number, number>;
  trackToLineIndex: Map<number, number>;
  totalDialogueTracks: number;
  matchedCount: number;
  unmatchedTrackCount: number;
  untranslatedCount: number;
}

export interface ScenarioPopupMeta {
  cardId?: string;
  name: string;
  catIcon: 'idol' | 'support' | 'produce' | 'after';
}

function isNonZeroTrackId(rawId: unknown): string | null {
  if (rawId === undefined || rawId === null) return null;
  const s = String(rawId).trim();
  if (!s || s === 'select' || /^0+$/.test(s)) return null;
  return s;
}

function hasTrackText(track: RawScenarioTrack): boolean {
  return typeof track.text === 'string' && track.text.trim() !== '';
}

function hasTrackSelect(track: RawScenarioTrack): boolean {
  if (typeof track.select === 'string') return track.select.trim() !== '';
  if (Array.isArray(track.select)) return track.select.length > 0;
  if (track.select && typeof track.select === 'object') {
    const t = (track.select as { text?: unknown }).text;
    return typeof t === 'string' && t.trim() !== '';
  }
  return false;
}

/**
 * Injects Studio CSV translations (`trans`) into raw official enza scenario tracks
 * as `text_cn` / `select_cn` (understood natively by ShinyScenarioViewer `language=cn`),
 * while preserving original Japanese `speaker` (required for log speaker avatars) and
 * annotating `_sczhLineIdx` for bidirectional sidebar sync & live text patching.
 */
export function mergeScenarioTracksWithLines(
  rawTracks: readonly RawScenarioTrack[],
  lines: readonly MergeableTranslationLine[],
): MergedScenarioResult {
  const byId = new Map<string, MergeableTranslationLine>();
  for (const line of lines) {
    const validId = isNonZeroTrackId(line.id);
    if (validId && !byId.has(validId)) {
      byId.set(validId, line);
    }
  }

  const lineToTrackIndex = new Map<number, number>();
  const trackToLineIndex = new Map<number, number>();
  const usedLineIndices = new Set<number>();

  let totalDialogueTracks = 0;
  let matchedCount = 0;
  let unmatchedTrackCount = 0;
  let untranslatedCount = 0;
  let seqCursor = 0;

  const consumeNextSequential = (expectSelect: boolean): MergeableTranslationLine | null => {
    // Advance past already-claimed indices
    while (seqCursor < lines.length && usedLineIndices.has(lines[seqCursor].index)) {
      seqCursor += 1;
    }
    if (seqCursor >= lines.length) return null;
    if (lines[seqCursor].isSelect === expectSelect) {
      return lines[seqCursor++];
    }
    // Small lookahead window (up to 3 rows) to stay aligned around select/text boundaries
    for (let look = seqCursor + 1; look < Math.min(lines.length, seqCursor + 4); look += 1) {
      if (!usedLineIndices.has(lines[look].index) && lines[look].isSelect === expectSelect) {
        return lines[look];
      }
    }
    return lines[seqCursor++];
  };

  const merged: RawScenarioTrack[] = rawTracks.map((raw, trackIdx) => {
    if (!raw || typeof raw !== 'object') return raw;
    const next: RawScenarioTrack = { ...raw };
    const isText = hasTrackText(raw);
    const isSelect = hasTrackSelect(raw);
    if (!isText && !isSelect) {
      return next;
    }

    totalDialogueTracks += 1;

    // 1. Exact ID match first (highest accuracy even when official script edits happen)
    let matched: MergeableTranslationLine | null = null;
    const trackId = isNonZeroTrackId(raw.id);
    if (trackId && byId.has(trackId)) {
      matched = byId.get(trackId)!;
    } else if (isSelect && Array.isArray(raw.select)) {
      // Multi-select array inside a single track
      const translatedItems: unknown[] = [];
      let firstMatchedIdx: number | null = null;
      for (const item of raw.select) {
        const subLine = consumeNextSequential(true);
        if (subLine) {
          usedLineIndices.add(subLine.index);
          if (firstMatchedIdx === null) firstMatchedIdx = subLine.index;
          if (!lineToTrackIndex.has(subLine.index)) {
            lineToTrackIndex.set(subLine.index, trackIdx);
          }
          const zh = subLine.trans.trim();
          if (zh) {
            if (typeof item === 'string') {
              translatedItems.push(zh);
            } else if (item && typeof item === 'object') {
              translatedItems.push({ ...(item as Record<string, unknown>), text: zh });
            } else {
              translatedItems.push(item);
            }
          } else {
            untranslatedCount += 1;
            translatedItems.push(item);
          }
        } else {
          translatedItems.push(item);
        }
      }
      if (firstMatchedIdx !== null) {
        matchedCount += 1;
        next._sczhLineIdx = firstMatchedIdx;
        trackToLineIndex.set(trackIdx, firstMatchedIdx);
        next.select = translatedItems;
      } else {
        unmatchedTrackCount += 1;
      }
      return next;
    } else {
      matched = consumeNextSequential(isSelect && !isText);
    }

    if (!matched) {
      unmatchedTrackCount += 1;
      return next;
    }

    usedLineIndices.add(matched.index);
    matchedCount += 1;
    next._sczhLineIdx = matched.index;
    if (!lineToTrackIndex.has(matched.index)) {
      lineToTrackIndex.set(matched.index, trackIdx);
    }
    trackToLineIndex.set(trackIdx, matched.index);

    const trans = matched.trans;
    if (!trans.trim()) {
      untranslatedCount += 1;
      return next;
    }

    if (isSelect) {
      if (typeof raw.select === 'string') {
        next.select_cn = trans;
      } else if (raw.select && typeof raw.select === 'object' && !Array.isArray(raw.select)) {
        next.select = { ...(raw.select as Record<string, unknown>), text: trans };
      }
    }
    if (isText) {
      next.text_cn = trans;
    }

    return next;
  });

  return {
    tracks: merged,
    lineToTrackIndex,
    trackToLineIndex,
    totalDialogueTracks,
    matchedCount,
    unmatchedTrackCount,
    untranslatedCount,
  };
}

export function parseEventTypeAndId(
  infoPath: string | null | undefined,
): { eventType: string; eventId: string } | null {
  if (!infoPath) return null;
  const clean = infoPath.replace(/^\/+/, '').replace(/\.json$/i, '');
  const slashIdx = clean.indexOf('/');
  if (slashIdx <= 0) return null;
  const eventType = clean.slice(0, slashIdx);
  const eventId = clean.slice(slashIdx + 1);
  if (!eventType || !eventId) return null;
  return { eventType, eventId };
}

export function buildScenarioPopupMeta(
  story: CatalogStoryEntry | null,
  fallbackTitle: string,
): ScenarioPopupMeta | null {
  const name = story?.titleZh || story?.title || fallbackTitle;
  if (!name) return null;

  let catIcon: ScenarioPopupMeta['catIcon'] = 'produce';
  if (story?.subCategory === 's_card') catIcon = 'support';
  else if (story?.subCategory === 'p_card') catIcon = 'idol';

  return {
    cardId: story?.cardCode ?? undefined,
    name,
    catIcon,
  };
}
