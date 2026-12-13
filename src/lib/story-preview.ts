import Papa from 'papaparse';
import type { CharacterDef } from '../types/catalog';
import {
  DIALOGUE_LINE_MAX_LEN,
  SELECT_LINE_MAX_LEN,
  decodeCsvNewlines,
  lintStoryCsv,
  measureVisualWidth,
  normalizeStoryPath,
  stripBom,
  trimSpaces,
  type LintIssue,
} from './lint-core';

export const DIALOGUE_HARD_OVERFLOW_LEN = 24;
export const SELECT_HARD_OVERFLOW_LEN = 14;
export const DIALOGUE_MAX_LINES = 3;

export interface PreviewLineItem {
  index: number;
  csvLineNo: number;
  id: string;
  speaker: string;
  isSelect: boolean;
  textJp: string;
  transZh: string;
  jpLines: string[];
  zhLines: string[];
  lineWidths: number[];
  maxLineWidth: number;
  maxRecommendedWidth: number;
  hardOverflowWidth: number;
  isUntranslated: boolean;
  isOverRecommended: boolean;
  isHardOverflow: boolean;
  isTooManyLines: boolean;
  issues: LintIssue[];
}

export interface ParsedStoryPreview {
  infoPath: string | null;
  translator: string;
  lines: PreviewLineItem[];
  allIssues: LintIssue[];
  stats: {
    totalLines: number;
    translatedLines: number;
    missingCount: number;
    overRecommendedCount: number;
    hardOverflowCount: number;
    tooManyLinesCount: number;
    warningLineCount: number;
    errorCount: number;
  };
}

export function parseStoryCsvForPreview(csvText: string, fileLabel = 'preview.csv'): ParsedStoryPreview {
  const clean = stripBom(csvText);
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });

  const allIssues = lintStoryCsv(clean, fileLabel);
  const issuesByCsvLine = new Map<number, LintIssue[]>();
  for (const iss of allIssues) {
    const arr = issuesByCsvLine.get(iss.line);
    if (arr) arr.push(iss);
    else issuesByCsvLine.set(iss.line, [iss]);
  }

  let infoPath: string | null = null;
  let translator = '';
  const lines: PreviewLineItem[] = [];

  parsed.data.forEach((row, idx) => {
    const csvLineNo = idx + 2;
    const id = trimSpaces(row.id);
    const name = trimSpaces(row.name);

    if (id === 'info') {
      if (name) infoPath = normalizeStoryPath(name);
      return;
    }
    if (id === '译者' || id === 'translator') {
      if (name) translator = name;
      return;
    }

    const textJp = decodeCsvNewlines(row.text ?? '', true);
    const transZh = decodeCsvNewlines(row.trans ?? '', true);
    if (!textJp && !transZh && !id) return;

    const isSelect = id === 'select';
    const jpLines = textJp ? textJp.split('\n') : [];
    const zhLines = transZh ? transZh.split('\n') : [];
    const lineWidths = zhLines.map((l) => measureVisualWidth(l));
    const maxLineWidth = lineWidths.length > 0 ? Math.max(...lineWidths) : 0;
    const maxRecommendedWidth = isSelect ? SELECT_LINE_MAX_LEN : DIALOGUE_LINE_MAX_LEN;
    const hardOverflowWidth = isSelect ? SELECT_HARD_OVERFLOW_LEN : DIALOGUE_HARD_OVERFLOW_LEN;
    const isUntranslated = Boolean(textJp.trim()) && !transZh.trim();
    const isOverRecommended = maxLineWidth > maxRecommendedWidth;
    const isHardOverflow = maxLineWidth > hardOverflowWidth;
    const isTooManyLines = !isSelect && zhLines.length > DIALOGUE_MAX_LINES;

    lines.push({
      index: lines.length,
      csvLineNo,
      id,
      speaker: name,
      isSelect,
      textJp,
      transZh,
      jpLines,
      zhLines,
      lineWidths,
      maxLineWidth,
      maxRecommendedWidth,
      hardOverflowWidth,
      isUntranslated,
      isOverRecommended,
      isHardOverflow,
      isTooManyLines,
      issues: issuesByCsvLine.get(csvLineNo) ?? [],
    });
  });

  const translatedLines = lines.filter((l) => !l.isUntranslated && l.transZh.trim() !== '').length;
  const missingCount = lines.filter((l) => l.isUntranslated).length;
  const overRecommendedCount = lines.filter((l) => l.isOverRecommended).length;
  const hardOverflowCount = lines.filter((l) => l.isHardOverflow).length;
  const tooManyLinesCount = lines.filter((l) => l.isTooManyLines).length;
  const warningLineCount = lines.filter(
    (l) => l.issues.length > 0 || l.isUntranslated || l.isTooManyLines,
  ).length;
  const errorCount = allIssues.filter((i) => i.severity === 'error').length;

  return {
    infoPath,
    translator,
    lines,
    allIssues,
    stats: {
      totalLines: lines.length,
      translatedLines,
      missingCount,
      overRecommendedCount,
      hardOverflowCount,
      tooManyLinesCount,
      warningLineCount,
      errorCount,
    },
  };
}

const BUILTIN_EXTRA_SPEAKERS: readonly CharacterDef[] = [
  {
    id: 'shacho',
    gameCode: '92',
    unitId: 'other',
    nameJp: '天井努',
    nameZh: '天井努（社长）',
    aliases: ['社長', '社长', '天井社長', '天井社长', '天井'],
    color: '#64748B',
    order: 30,
    portraitFile: 'idol_92_shacho.webp',
  },
];

export function resolveSpeakerCharacter(
  speaker: string,
  characters: readonly CharacterDef[],
): CharacterDef | null {
  const clean = speaker.trim().replace(/\s+/g, '');
  if (!clean) return null;
  for (const list of [characters, BUILTIN_EXTRA_SPEAKERS]) {
    for (const ch of list) {
      if (
        ch.nameJp === clean ||
        ch.nameZh === clean ||
        ch.id === clean.toLowerCase() ||
        ch.aliases.some((a) => a === clean)
      ) {
        return ch;
      }
    }
  }
  return null;
}
