import Papa from 'papaparse';
import { decodeCsvNewlines, encodeCsvNewlines, normalizeStoryPath, stripBom, trimSpaces } from './lint-core';

export interface CsvDialogueRow {
  rowIndex: number;
  id: string;
  name: string;
  text: string;
  existingTrans: string;
  originalNewlineCount: number;
}

export interface ParsedTemplateCsv {
  dialogueRows: CsvDialogueRow[];
  infoPath: string;
  translator: string;
}

export interface TxtImportPreviewRow {
  lineNumber: number;
  id: string;
  speaker: string;
  jpText: string;
  importedTrans: string;
  jpLineCount: number;
  zhLineCount: number;
  status: 'ok' | 'newline_diff' | 'missing_txt' | 'extra_txt' | 'empty_txt';
  note: string;
}

export interface TxtImportResult {
  aligned: boolean;
  csvRowCount: number;
  txtLineCount: number;
  diffCount: number;
  newlineDiffCount: number;
  emptyLineCount: number;
  previewRows: TxtImportPreviewRow[];
  outputCsv: string;
}

/**
 * Normalize punctuation & spacing for plain-text Chinese translations while preserving `\n` escapes.
 * Aims for natural, idiomatic Chinese punctuation matching ShinyColors community conventions.
 */
export function normalizeImportedLine(rawLine: string, enablePunctFix = true): string {
  // Trim outer spaces, keep internal literal `\n`
  let s = rawLine.replace(/^\uFEFF/, '').trim();
  if (!s) return '';

  // Normalize accidental double-escaped \\n into single literal \n
  s = s.replace(/\\\\n/g, '\\n');

  if (!enablePunctFix) return s;

  // Standardize ellipsis: ..., ……, or lone … -> ……
  s = s.replace(/\.{3,}/g, '……');
  s = s.replace(/(^|[^…])…([^…]|$)/g, '$1……$2');

  // Standardize dash: -- or ── or ─ (when surrounded by CJK) -> ——
  s = s.replace(/--+/g, '——');
  s = s.replace(/─+/g, '——');

  // Standardize tilde
  s = s.replace(/~/g, '～');

  // Replace Japanese corner quotes 『』 with Chinese “”
  s = s.replace(/『/g, '“').replace(/』/g, '”');

  // Replace half-width punctuation next to CJK characters with full-width Chinese punctuation
  s = s.replace(/([\u4e00-\u9fff\u3000-\u303f]),([\u4e00-\u9fff\u3000-\u303f“”《》\\])/g, '$1，$2');
  s = s.replace(/([\u4e00-\u9fff])!(?=\s|$|\\n|”|）|！|\?)/g, '$1！');
  s = s.replace(/([\u4e00-\u9fff])\?(?=\s|$|\\n|”|）|！|？)/g, '$1？');
  s = s.replace(/([\u4e00-\u9fff]);/g, '$1；');

  // Collapse accidental spaces immediately around `\n`
  s = s.replace(/[ \t]*\\n[ \t]*/g, '\\n');

  return s.trim();
}

export function parseCsvForTxtImport(csvText: string): ParsedTemplateCsv {
  const clean = stripBom(csvText);
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });

  const dialogueRows: CsvDialogueRow[] = [];
  let infoPath = '';
  let translator = '';

  for (const row of parsed.data) {
    const id = trimSpaces(row.id);
    const name = trimSpaces(row.name);
    const text = row.text ?? '';
    const trans = row.trans ?? '';

    if (id === 'info') {
      if (name) infoPath = normalizeStoryPath(name);
      continue;
    }
    if (id === '译者' || id === 'translator') {
      if (name) translator = name;
      continue;
    }
    if (!text.trim() && !id) continue;

    const decoded = decodeCsvNewlines(text, true);
    const originalNewlineCount = decoded.split('\n').length;

    dialogueRows.push({
      rowIndex: dialogueRows.length,
      id,
      name,
      text: encodeCsvNewlines(decoded),
      existingTrans: trans,
      originalNewlineCount,
    });
  }

  return { dialogueRows, infoPath, translator };
}

/**
 * Split raw TXT into logical translation lines.
 * Strips a single trailing EOF newline (and optionally ignores blank lines if requested).
 */
export function splitTxtLines(rawTxt: string, ignoreBlankLines = false): string[] {
  const normalizedEol = stripBom(rawTxt).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalizedEol.trim()) return [];
  const trimmedTrailing = normalizedEol.replace(/\n+$/, '');
  const lines = trimmedTrailing.split('\n');
  return ignoreBlankLines ? lines.filter((l) => l.trim().length > 0) : lines;
}

export function importTxtIntoCsv(params: {
  templateCsvText: string;
  rawTxt: string;
  translatorName?: string;
  infoPathOverride?: string;
  autoPunctuation?: boolean;
  ignoreBlankLines?: boolean;
}): TxtImportResult {
  const {
    templateCsvText,
    rawTxt,
    translatorName,
    infoPathOverride,
    autoPunctuation = true,
    ignoreBlankLines = false,
  } = params;

  const tpl = parseCsvForTxtImport(templateCsvText);
  const rawLines = splitTxtLines(rawTxt, ignoreBlankLines);
  const csvRowCount = tpl.dialogueRows.length;
  const txtLineCount = rawLines.length;
  const maxLen = Math.max(csvRowCount, txtLineCount);

  const previewRows: TxtImportPreviewRow[] = [];
  const outRows: Array<{ id: string; name: string; text: string; trans: string }> = [];
  let newlineDiffCount = 0;
  let emptyLineCount = 0;

  for (let i = 0; i < maxLen; i++) {
    const csvRow = tpl.dialogueRows[i];
    const hasTxt = i < txtLineCount;
    const importedTrans = hasTxt ? normalizeImportedLine(rawLines[i], autoPunctuation) : '';
    const zhLineCount = importedTrans ? importedTrans.split('\\n').length : 0;

    if (csvRow && hasTxt) {
      let status: TxtImportPreviewRow['status'] = 'ok';
      let note = '对齐';

      if (!importedTrans) {
        status = 'empty_txt';
        note = '该行译文为空';
        emptyLineCount += 1;
      } else if (zhLineCount !== csvRow.originalNewlineCount) {
        status = 'newline_diff';
        note = `换行数差异（原文 ${csvRow.originalNewlineCount} 行 / 译文 ${zhLineCount} 行）`;
        newlineDiffCount += 1;
      }

      previewRows.push({
        lineNumber: i + 1,
        id: csvRow.id,
        speaker: csvRow.id === 'select' ? '[选项]' : csvRow.name || '[旁白]',
        jpText: csvRow.text,
        importedTrans,
        jpLineCount: csvRow.originalNewlineCount,
        zhLineCount,
        status,
        note,
      });

      outRows.push({
        id: csvRow.id,
        name: csvRow.name,
        text: csvRow.text,
        trans: importedTrans,
      });
    } else if (csvRow && !hasTxt) {
      previewRows.push({
        lineNumber: i + 1,
        id: csvRow.id,
        speaker: csvRow.id === 'select' ? '[选项]' : csvRow.name || '[旁白]',
        jpText: csvRow.text,
        importedTrans: '',
        jpLineCount: csvRow.originalNewlineCount,
        zhLineCount: 0,
        status: 'missing_txt',
        note: 'TXT 缺少对应行',
      });
      outRows.push({
        id: csvRow.id,
        name: csvRow.name,
        text: csvRow.text,
        trans: csvRow.existingTrans,
      });
    } else if (!csvRow && hasTxt) {
      previewRows.push({
        lineNumber: i + 1,
        id: '-',
        speaker: '-',
        jpText: '',
        importedTrans,
        jpLineCount: 0,
        zhLineCount,
        status: 'extra_txt',
        note: 'TXT 多出多余行（超出 CSV 行数）',
      });
    }
  }

  const finalInfo = infoPathOverride ? normalizeStoryPath(infoPathOverride) : tpl.infoPath;
  const finalTranslator = (translatorName ?? tpl.translator ?? '').trim();
  if (finalInfo) {
    outRows.push({ id: 'info', name: finalInfo, text: '', trans: '' });
  }
  outRows.push({ id: '译者', name: finalTranslator, text: '', trans: '' });

  const outputCsv =
    Papa.unparse(outRows, { columns: ['id', 'name', 'text', 'trans'], newline: '\n' }) + '\n';

  return {
    aligned: csvRowCount > 0 && csvRowCount === txtLineCount,
    csvRowCount,
    txtLineCount,
    diffCount: txtLineCount - csvRowCount,
    newlineDiffCount,
    emptyLineCount,
    previewRows,
    outputCsv,
  };
}
