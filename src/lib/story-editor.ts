import Papa from 'papaparse';
import type { CatalogStoryEntry } from '../types/catalog';
import { idbDelete, idbGet, idbSet } from './data-service';
import {
  decodeCsvNewlines,
  encodeCsvNewlines,
  isPureAiTranslator,
  normalizeStoryCsv,
  normalizeStoryPath,
  stripBom,
  trimSpaces,
} from './lint-core';

const CORE_COLUMNS = ['id', 'name', 'text', 'trans'] as const;
const DRAFT_KEY_PREFIX = 'editor-draft:';

export interface EditableStoryLine {
  index: number;
  csvLineNo: number;
  id: string;
  speaker: string;
  isSelect: boolean;
  /** Raw `text` column as parsed from source CSV (used for lossless round-trip). */
  textRaw: string;
  /** Decoded Japanese source text with real `\n` newlines. */
  textJp: string;
  /** Raw `trans` column as parsed from source CSV. */
  baseTransRaw: string;
  /** Decoded baseline translation at load time (for dirty tracking & single-line revert). */
  baseTrans: string;
  /** Current edited translation with real `\n` newlines. */
  trans: string;
  /** Any extra non-standard columns preserved verbatim. */
  extraFields: Record<string, string>;
}

export interface EditableStoryDoc {
  columns: string[];
  extraColumns: string[];
  infoPath: string | null;
  baseTranslator: string;
  translator: string;
  lines: EditableStoryLine[];
  /** Lightweight deterministic fingerprint of original CSV to verify draft compatibility. */
  baseDigest: string;
}

export interface StoryEditorDraft {
  draftKey: string;
  infoPath: string | null;
  label: string;
  translator: string;
  edits: Record<number, string>;
  baseDigest: string;
  translatedLines: number;
  totalLines: number;
  savedAt: string;
}

export interface AiReferenceMap {
  byId: Map<string, string>;
  bySeq: string[];
}

export type EditorSubmitPermissionCode =
  | 'allowed_admin'
  | 'allowed_claim'
  | 'allowed_self_update'
  | 'allowed_legacy_patch'
  | 'allowed_unmatched_local'
  | 'blocked_other_owner'
  | 'blocked_legacy_human'
  | 'blocked_partial_overwrite'
  | 'blocked_cloud_conflict';

export interface EditorSubmitPermission {
  allowed: boolean;
  code: EditorSubmitPermissionCode;
  message: string;
  contactAdminHint: boolean;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function createEditableStory(
  csvText: string,
  options: { fallbackTranslator?: string } = {},
): EditableStoryDoc {
  const clean = stripBom(csvText);
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });

  const rawFields = (parsed.meta.fields ?? []).filter((f): f is string => Boolean(f));
  const extraColumns = rawFields.filter(
    (col) => !(CORE_COLUMNS as readonly string[]).includes(col),
  );
  const columns =
    rawFields.length > 0
      ? [
          ...CORE_COLUMNS.filter((c) => rawFields.includes(c)),
          ...CORE_COLUMNS.filter((c) => !rawFields.includes(c)),
          ...extraColumns,
        ]
      : [...CORE_COLUMNS];

  let infoPath: string | null = null;
  let baseTranslator = '';
  const lines: EditableStoryLine[] = [];

  parsed.data.forEach((row, idx) => {
    const csvLineNo = idx + 2;
    const id = trimSpaces(row.id);
    const name = trimSpaces(row.name);

    if (id === 'info') {
      if (name) infoPath = normalizeStoryPath(name);
      return;
    }
    if (id === '译者' || id === 'translator') {
      if (name) baseTranslator = name;
      return;
    }

    const textRaw = row.text ?? '';
    const baseTransRaw = row.trans ?? '';
    const textJp = decodeCsvNewlines(textRaw, true);
    const baseTrans = decodeCsvNewlines(baseTransRaw, true);
    if (!textJp && !baseTrans && !id) return;

    const extraFields: Record<string, string> = {};
    for (const col of extraColumns) {
      extraFields[col] = row[col] ?? '';
    }

    lines.push({
      index: lines.length,
      csvLineNo,
      id,
      speaker: name,
      isSelect: id === 'select',
      textRaw,
      textJp,
      baseTransRaw,
      baseTrans,
      trans: baseTrans,
      extraFields,
    });
  });

  const fallback = (options.fallbackTranslator ?? '').trim();
  const initialTranslator =
    baseTranslator && !isPureAiTranslator(baseTranslator) ? baseTranslator : fallback;

  const digestSource = [
    infoPath ?? '',
    String(lines.length),
    ...lines.map((l) => `${l.id}\u0001${l.textRaw}\u0001${l.baseTransRaw}`),
  ].join('\u0002');

  return {
    columns,
    extraColumns,
    infoPath,
    baseTranslator,
    translator: initialTranslator,
    lines,
    baseDigest: fnv1aHex(digestSource),
  };
}

/**
 * Pure immutable update of a single line's `trans` field only.
 * Never alters `id`, `speaker`, `textRaw`, `textJp`, or unknown columns.
 */
export function applyLineEdit(
  doc: EditableStoryDoc,
  lineIndex: number,
  nextTrans: string,
): EditableStoryDoc {
  const existing = doc.lines[lineIndex];
  if (!existing || existing.trans === nextTrans) return doc;
  const nextLines = doc.lines.slice();
  nextLines[lineIndex] = { ...existing, trans: nextTrans };
  return { ...doc, lines: nextLines };
}

export function revertLineEdit(doc: EditableStoryDoc, lineIndex: number): EditableStoryDoc {
  const existing = doc.lines[lineIndex];
  if (!existing || existing.trans === existing.baseTrans) return doc;
  return applyLineEdit(doc, lineIndex, existing.baseTrans);
}

export function updateDocTranslator(doc: EditableStoryDoc, translator: string): EditableStoryDoc {
  if (doc.translator === translator) return doc;
  return { ...doc, translator };
}

export function countModifiedLines(doc: EditableStoryDoc): number {
  let count = 0;
  for (const line of doc.lines) {
    if (line.trans !== line.baseTrans) count += 1;
  }
  return count;
}

export function getModifiedLineIndexSet(doc: EditableStoryDoc): Set<number> {
  const set = new Set<number>();
  for (const line of doc.lines) {
    if (line.trans !== line.baseTrans) set.add(line.index);
  }
  return set;
}

export function isDocDirty(doc: EditableStoryDoc): boolean {
  if (countModifiedLines(doc) > 0) return true;
  if (doc.translator.trim() !== doc.baseTranslator.trim() && doc.baseTranslator.trim() !== '') {
    return true;
  }
  return false;
}

/**
 * Returns true if the user edited any line that already had a non-empty translation at load time.
 * Used to prevent non-admins from overwriting existing translated lines in legacy `human_partial` stories.
 */
export function hasModifiedExistingNonEmptyLine(doc: EditableStoryDoc): boolean {
  for (const line of doc.lines) {
    if (line.baseTrans.trim() !== '' && line.trans !== line.baseTrans) {
      return true;
    }
  }
  return false;
}

/**
 * Serialize editable story back to CSV.
 * - Unedited lines emit their original `baseTransRaw` (via `encodeCsvNewlines`) so unedited docs
 *   round-trip byte-identically to `normalizeStoryCsv(originalCsv)`.
 * - Edited lines encode real `\n` to literal `\n`.
 * - When `preserveExtraColumns` is true (local export) and extra columns exist, they are preserved verbatim.
 * - When `preserveExtraColumns` is false (or no extra columns exist), output matches `normalizeStoryCsv`
 *   canonical 4-column (`id,name,text,trans`) LF format.
 */
export function serializeEditableStory(
  doc: EditableStoryDoc,
  options: {
    translator?: string;
    infoPath?: string;
    preserveExtraColumns?: boolean;
  } = {},
): string {
  const finalInfo = options.infoPath ? normalizeStoryPath(options.infoPath) : doc.infoPath ?? '';
  const finalTranslator =
    options.translator !== undefined ? options.translator.trim() : doc.translator.trim();
  const keepExtra = options.preserveExtraColumns !== false && doc.extraColumns.length > 0;
  const cols = keepExtra ? doc.columns : [...CORE_COLUMNS];

  const rows: Array<Record<string, string>> = doc.lines.map((line) => {
    const transOut =
      line.trans === line.baseTrans
        ? encodeCsvNewlines(line.baseTransRaw)
        : encodeCsvNewlines(line.trans);
    const row: Record<string, string> = {
      id: line.id,
      name: line.speaker,
      text: encodeCsvNewlines(line.textRaw),
      trans: transOut,
    };
    if (keepExtra) {
      for (const extraCol of doc.extraColumns) {
        row[extraCol] = line.extraFields[extraCol] ?? '';
      }
    }
    return row;
  });

  if (finalInfo) {
    const infoRow: Record<string, string> = { id: 'info', name: finalInfo, text: '', trans: '' };
    if (keepExtra) {
      for (const extraCol of doc.extraColumns) infoRow[extraCol] = '';
    }
    rows.push(infoRow);
  }

  const shouldIncludeTranslator =
    Boolean(finalTranslator) ||
    Boolean(doc.baseTranslator) ||
    options.translator !== undefined;
  if (shouldIncludeTranslator) {
    const trRow: Record<string, string> = {
      id: '译者',
      name: finalTranslator,
      text: '',
      trans: '',
    };
    if (keepExtra) {
      for (const extraCol of doc.extraColumns) trRow[extraCol] = '';
    }
    rows.push(trRow);
  }

  const raw = `${Papa.unparse(rows, { columns: cols, newline: '\n' })}\n`;
  if (!keepExtra) {
    return normalizeStoryCsv(raw, {
      infoPath: finalInfo || undefined,
      translator: shouldIncludeTranslator ? finalTranslator : undefined,
    });
  }
  return raw;
}

export function extractAiReferenceMap(aiCsvText: string): AiReferenceMap {
  const clean = stripBom(aiCsvText);
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });

  const byId = new Map<string, string>();
  const bySeq: string[] = [];

  for (const row of parsed.data) {
    const id = trimSpaces(row.id);
    if (id === 'info' || id === '译者' || id === 'translator') continue;
    const textJp = decodeCsvNewlines(row.text ?? '', true);
    const trans = decodeCsvNewlines(row.trans ?? '', true);
    if (!textJp && !trans && !id) continue;

    bySeq.push(trans);
    if (id && id !== 'select' && !/^0+$/.test(id) && trans.trim() && !byId.has(id)) {
      byId.set(id, trans);
    }
  }

  return { byId, bySeq };
}

export function resolveAiReferenceForLine(
  aiMap: AiReferenceMap | null,
  line: { id: string; index: number } | null,
): string | null {
  if (!aiMap || !line) return null;
  if (line.id && aiMap.byId.has(line.id)) {
    const hit = aiMap.byId.get(line.id)!;
    if (hit.trim()) return hit;
  }
  const seqHit = aiMap.bySeq[line.index];
  return seqHit && seqHit.trim() ? seqHit : null;
}

/**
 * Strict ownership protection for editor -> main repo submission:
 * Regular translators can NEVER overwrite another translator's work.
 * Only admins have maintenance override permission.
 */
export function evaluateEditorSubmitPermission(params: {
  story: CatalogStoryEntry | null;
  currentUserId: number | null;
  isAdmin: boolean;
  modifiedExistingNonEmptyLine: boolean;
  liveCloudConflict?: { translator: string | null } | null;
}): EditorSubmitPermission {
  const { story, currentUserId, isAdmin, modifiedExistingNonEmptyLine, liveCloudConflict } = params;

  if (liveCloudConflict && !isAdmin) {
    const who = liveCloudConflict.translator ? `（${liveCloudConflict.translator}）` : '';
    return {
      allowed: false,
      code: 'blocked_cloud_conflict',
      message: `云端已出现他人译文${who}，不可覆盖他人翻译；如需修改请联系管理员开放权限（你仍可下载本地 CSV 保存）`,
      contactAdminHint: true,
    };
  }

  if (!story) {
    return {
      allowed: true,
      code: 'allowed_unmatched_local',
      message: '本地文件将交由上传窗口自动匹配剧情目录并核验归属权限',
      contactAdminHint: false,
    };
  }

  if (isAdmin) {
    return {
      allowed: true,
      code: 'allowed_admin',
      message: '管理员权限：允许提交修订（将进入上传校验窗口确认）',
      contactAdminHint: false,
    };
  }

  if (story.status === 'untranslated' || story.status === 'ai_only') {
    return {
      allowed: true,
      code: 'allowed_claim',
      message:
        story.status === 'ai_only'
          ? '当前为纯 AI 参考译文，提交后将登记为你的译文'
          : '当前尚未翻译，提交后将登记为你的译文',
      contactAdminHint: false,
    };
  }

  if (story.ownerGithubId !== null && currentUserId !== null && story.ownerGithubId === currentUserId) {
    return {
      allowed: true,
      code: 'allowed_self_update',
      message: '本人已上传译文，允许直接更新修订',
      contactAdminHint: false,
    };
  }

  if (story.ownerGithubId !== null && story.ownerGithubId !== currentUserId) {
    const ownerLabel = story.ownerGithubLogin ? `@${story.ownerGithubLogin}` : story.translator || '其他译者';
    return {
      allowed: false,
      code: 'blocked_other_owner',
      message: `该剧情归属于译者 ${ownerLabel}，不可覆盖他人译文；如需修改请联系管理员开放权限（你仍可下载本地 CSV 保存）`,
      contactAdminHint: true,
    };
  }

  if (story.status === 'human_partial') {
    if (!modifiedExistingNonEmptyLine) {
      return {
        allowed: true,
        code: 'allowed_legacy_patch',
        message: '历史部分漏译剧情：当前仅补全空白行，允许提交（禁止改动他人已译行）',
        contactAdminHint: false,
      };
    }
    return {
      allowed: false,
      code: 'blocked_partial_overwrite',
      message:
        '检测到你修改了他人已翻译的非空台词，不可覆盖他人译文；请还原已有译文行，或联系管理员开放权限（你仍可下载本地 CSV 保存）',
      contactAdminHint: true,
    };
  }

  // Legacy `human_full` without `ownerGithubId`: owned by another historical translator -> block non-admin
  const who = story.translator ? `（${story.translator}）` : '';
  return {
    allowed: false,
    code: 'blocked_legacy_human',
    message: `该剧情已有他人人工译文${who}，不可覆盖他人译文；如需修改请联系管理员开放权限（你仍可下载本地 CSV 保存）`,
    contactAdminHint: true,
  };
}

export function buildDraftKey(infoPath: string | null, fallbackLabel: string): string {
  const clean = (infoPath ?? '').trim();
  if (clean) return normalizeStoryPath(clean);
  return `local:${fallbackLabel.trim() || 'untitled.csv'}`;
}

export function buildDraftFromDoc(
  doc: EditableStoryDoc,
  draftKey: string,
  label: string,
  savedAt = new Date().toISOString(),
): StoryEditorDraft | null {
  const edits: Record<number, string> = {};
  let editCount = 0;
  let translatedLines = 0;

  for (const line of doc.lines) {
    if (line.trans !== line.baseTrans) {
      edits[line.index] = line.trans;
      editCount += 1;
    }
    if (line.trans.trim() !== '') translatedLines += 1;
  }

  const translatorChanged =
    doc.translator.trim() !== doc.baseTranslator.trim() && doc.translator.trim() !== '';
  if (editCount === 0 && !translatorChanged) return null;

  return {
    draftKey,
    infoPath: doc.infoPath,
    label,
    translator: doc.translator,
    edits,
    baseDigest: doc.baseDigest,
    translatedLines,
    totalLines: doc.lines.length,
    savedAt,
  };
}

export function applyDraftToDoc(doc: EditableStoryDoc, draft: StoryEditorDraft): EditableStoryDoc {
  const nextLines = doc.lines.map((line) => {
    if (Object.prototype.hasOwnProperty.call(draft.edits, line.index)) {
      return { ...line, trans: draft.edits[line.index] };
    }
    return line;
  });
  return {
    ...doc,
    translator: draft.translator || doc.translator,
    lines: nextLines,
  };
}

export async function saveEditorDraft(draft: StoryEditorDraft): Promise<void> {
  await idbSet(`${DRAFT_KEY_PREFIX}${draft.draftKey}`, draft);
}

export async function loadEditorDraft(draftKey: string): Promise<StoryEditorDraft | null> {
  return idbGet<StoryEditorDraft>(`${DRAFT_KEY_PREFIX}${draftKey}`);
}

export async function deleteEditorDraft(draftKey: string): Promise<void> {
  await idbDelete(`${DRAFT_KEY_PREFIX}${draftKey}`);
}
