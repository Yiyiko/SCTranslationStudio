import Papa from 'papaparse';
import type { CatalogStoryEntry } from '../types/catalog';

export const STORY_PATH_PREFIXES = [
  'produce_events/',
  'produce_communications/',
  'produce_communications_promises/',
  'produce_communication_promise_results/',
  'game_event_communications/',
  'special_communications/',
  'character_special_communications/',
  'mypage_communications/',
  'produce_communication_cheers/',
  'produce_communication_auditions/',
  'produce_communication_judges/',
  'produce_communication_televisions/',
  'business_unit_communication/',
  'poker_produce_events/',
  'support_skills/',
] as const;

export interface LintIssue {
  file: string;
  line: number;
  severity: 'error' | 'warning';
  rule: string;
  message: string;
}

export interface ParsedCsvInfo {
  infoPath: string | null;
  translator: string;
  totalLines: number;
  translatedLines: number;
  lineIds: string[];
}

export interface StagedSubmissionFile {
  originalName: string;
  originalContent: string;
  normalizedContent: string;
  infoPath: string | null;
  matchedStory: CatalogStoryEntry | null;
  suggestedRepoPath: string | null;
  acceptedRepoPath: string;
  translator: string;
  issues: LintIssue[];
  errorCount: number;
  warningCount: number;
  permissionStatus:
    | 'allowed_claim'
    | 'allowed_self_update'
    | 'allowed_legacy_patch'
    | 'allowed_admin_override'
    | 'admin_review'
    | 'blocked_other_owner'
    | 'unmatched';
  permissionMessage: string;
}

const UNTRANSLATED_NAME_PAIRS: ReadonlyArray<[string, string]> = [
  ['櫻木真乃', '樱木真乃'],
  ['風野灯織', '风野灯织'],
  ['八宮めぐる', '八宫巡'],
  ['月岡恋鐘', '月冈恋钟'],
  ['田中摩美々', '田中摩美美'],
  ['白瀬咲耶', '白濑咲耶'],
  ['三峰結華', '三峰结华'],
  ['幽谷霧子', '幽谷雾子'],
  ['小宮果穂', '小宫果穗'],
  ['園田智代子', '园田智代子'],
  ['西城樹里', '西城树里'],
  ['有栖川夏葉', '有栖川夏叶'],
  ['芹沢あさひ', '芹泽朝日'],
  ['黛冬優子', '黛冬优子'],
  ['浅倉透', '浅仓透'],
  ['樋口円香', '樋口圆香'],
  ['市川雛菜', '市川雏菜'],
  ['七草にちか', '七草日花'],
  ['緋田美琴', '绯田美琴'],
  ['斑鳩ルカ', '斑鸠路加'],
  ['鈴木羽那', '铃木羽那'],
  ['郁田はるき', '郁田春希'],
];

const HAS_MEANINGFUL_RE = /[\u3040-\u30ff\u3400-\u9fffA-Za-z0-9]/;

export const DIALOGUE_LINE_MAX_LEN = 20;
export const SELECT_LINE_MAX_LEN = 12;

export function measureVisualWidth(line: string): number {
  let width = 0;
  for (const ch of line) {
    width += ch.charCodeAt(0) <= 0x7f ? 0.5 : 1;
  }
  return Math.ceil(width);
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function trimSpaces(str: string | null | undefined): string {
  return str ? str.replace(/^[ ]+|[ ]+$/g, '') : '';
}

export function encodeCsvNewlines(str: string | null | undefined): string {
  if (!str) return '';
  return str.replace(/\r?\n/g, '\\n').replace(/\r/g, '\\n');
}

export function decodeCsvNewlines(str: string | null | undefined, preserveDouble = false): string {
  const decoded = trimSpaces(str)
    .replace(/(\\r)?\\n/g, '\n')
    .replace(/\\r/g, '\n');
  return preserveDouble ? decoded : decoded.replace(/\n{2,}/g, '\n');
}

export function normalizeStoryPath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^assets\/json\//, '');
}

export function isStoryPath(rawPath: string): boolean {
  const norm = normalizeStoryPath(rawPath);
  return STORY_PATH_PREFIXES.some((prefix) => norm.startsWith(prefix));
}

export function isPureAiTranslator(translator: string | null | undefined): boolean {
  const t = (translator ?? '').trim();
  if (!t) return false;
  if (/重译|校对|润色|精翻|人工/.test(t)) return false;
  if (/^AI(?:\(|$|\s)/i.test(t)) return true;
  if (/^(?:gpt-|qwen-|deepseek-|gemini-|claude-|o1-|o3-)/i.test(t)) return true;
  return false;
}

export function parseStoryCsvInfo(csvText: string): ParsedCsvInfo {
  const clean = stripBom(csvText);
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });

  let infoPath: string | null = null;
  let translator = '';
  let totalLines = 0;
  let translatedLines = 0;
  const lineIds: string[] = [];

  for (const row of parsed.data) {
    const id = trimSpaces(row.id);
    const name = trimSpaces(row.name);
    if (id === 'info') {
      if (name) infoPath = normalizeStoryPath(name);
      continue;
    }
    if (id === '译者' || id === 'translator') {
      if (name) translator = name;
      continue;
    }
    const text = decodeCsvNewlines(row.text ?? '', false);
    if (!text && !id) continue;
    if (id && id !== 'select' && !/^0+$/.test(id)) lineIds.push(id);
    if (HAS_MEANINGFUL_RE.test(text)) {
      totalLines += 1;
      if ((row.trans ?? '').trim()) translatedLines += 1;
    }
  }

  return { infoPath, translator, totalLines, translatedLines, lineIds };
}

export function normalizeStoryCsv(
  csvText: string,
  options: { infoPath?: string; translator?: string } = {},
): string {
  const clean = stripBom(csvText);
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });

  const rows: Array<{ id: string; name: string; text: string; trans: string }> = [];
  let detectedInfo = '';
  let detectedTranslator = '';

  for (const row of parsed.data) {
    const id = trimSpaces(row.id);
    const name = trimSpaces(row.name);
    if (id === 'info') {
      if (name) detectedInfo = normalizeStoryPath(name);
      continue;
    }
    if (id === '译者' || id === 'translator') {
      if (name) detectedTranslator = name;
      continue;
    }
    rows.push({
      id,
      name,
      text: encodeCsvNewlines(row.text ?? ''),
      trans: encodeCsvNewlines(row.trans ?? ''),
    });
  }

  const finalInfo = options.infoPath ? normalizeStoryPath(options.infoPath) : detectedInfo;
  const finalTranslator =
    options.translator !== undefined ? options.translator.trim() : detectedTranslator;

  if (finalInfo) rows.push({ id: 'info', name: finalInfo, text: '', trans: '' });
  if (finalTranslator || options.translator !== undefined) {
    rows.push({ id: '译者', name: finalTranslator, text: '', trans: '' });
  }

  return Papa.unparse(rows, { columns: ['id', 'name', 'text', 'trans'], newline: '\n' }) + '\n';
}

export function lintStoryCsv(csvText: string, fileLabel: string): LintIssue[] {
  const issues: LintIssue[] = [];
  const clean = stripBom(csvText);

  if (clean.includes('\uFFFD')) {
    issues.push({
      file: fileLabel,
      line: 1,
      severity: 'error',
      rule: 'utf8-encoding',
      message: '检测到损坏字符 (U+FFFD)，请确认文件为 UTF-8 编码',
    });
  }

  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });

  for (const err of parsed.errors.slice(0, 5)) {
    issues.push({
      file: fileLabel,
      line: (err.row ?? 0) + 2,
      severity: 'error',
      rule: 'csv-parse',
      message: `CSV 格式解析失败: ${err.message}`,
    });
  }

  const fields = parsed.meta.fields ?? [];
  for (const col of ['id', 'name', 'text', 'trans']) {
    if (!fields.includes(col)) {
      issues.push({
        file: fileLabel,
        line: 1,
        severity: 'error',
        rule: 'csv-columns',
        message: `缺少必需表头列 "${col}"`,
      });
    }
  }

  let hasInfo = false;
  let hasTranslator = false;
  let translatedLines = 0;

  parsed.data.forEach((row, idx) => {
    const lineNo = idx + 2;
    const id = trimSpaces(row.id);
    const name = trimSpaces(row.name);
    const transRaw = row.trans ?? '';

    if (id === 'info') {
      if (name && isStoryPath(name)) {
        hasInfo = true;
      } else {
        issues.push({
          file: fileLabel,
          line: lineNo,
          severity: 'error',
          rule: 'info-invalid',
          message: `info 逻辑路径缺失或前缀无效: "${name}"`,
        });
      }
      return;
    }

    if (id === '译者' || id === 'translator') {
      if (name) {
        hasTranslator = true;
        if (isPureAiTranslator(name)) {
          issues.push({
            file: fileLabel,
            line: lineNo,
            severity: 'error',
            rule: 'ai-in-human-tier',
            message: '人工译文提交通道禁止署名为纯 AI 模型，请确认已人工校对并填写本人昵称',
          });
        }
      }
      return;
    }

    if (!transRaw.trim()) return;
    translatedLines += 1;
    const trans = decodeCsvNewlines(transRaw, true);

    if (/[『』]/.test(trans)) {
      issues.push({ file: fileLabel, line: lineNo, severity: 'warning', rule: 'punct-quotes', message: '建议使用中文引号“”替代『』' });
    }
    if (trans.includes('~')) {
      issues.push({ file: fileLabel, line: lineNo, severity: 'warning', rule: 'punct-tilde', message: '建议使用全角波浪号（～）替代半角 (~)' });
    }
    if (/\.\.\./.test(trans) || /(?:^|[^…])…(?:[^…]|$)/.test(trans)) {
      issues.push({ file: fileLabel, line: lineNo, severity: 'warning', rule: 'punct-ellipsis', message: '建议使用双中文省略号（……）' });
    }
    if (/[\u4e00-\u9fff],[\u4e00-\u9fff]/.test(trans)) {
      issues.push({ file: fileLabel, line: lineNo, severity: 'warning', rule: 'punct-comma', message: '中文句间请使用全角逗号（，）' });
    }
    if (/[\u4e00-\u9fff](?:酱|桑)(?:[，。！？～…,~!?\s”」]|$)/.test(trans)) {
      issues.push({ file: fileLabel, line: lineNo, severity: 'warning', rule: 'honorific-style', message: '规范建议省略 ちゃん/さん，不译为“酱/桑”' });
    }
    for (const [jp, zh] of UNTRANSLATED_NAME_PAIRS) {
      if (trans.includes(jp)) {
        issues.push({ file: fileLabel, line: lineNo, severity: 'warning', rule: 'canonical-name', message: `检测到日文角色名 "${jp}"，规范译名为 "${zh}"` });
      }
    }

    const maxLen = id === 'select' ? SELECT_LINE_MAX_LEN : DIALOGUE_LINE_MAX_LEN;
    for (const line of trans.split('\n')) {
      const width = measureVisualWidth(line);
      if (width > maxLen) {
        issues.push({
          file: fileLabel,
          line: lineNo,
          severity: 'warning',
          rule: id === 'select' ? 'select-line-length' : 'text-line-length',
          message: `单行视觉宽度 ${width} 超过建议值 ${maxLen} 字，建议用 \\n 断行`,
        });
        break;
      }
    }
  });

  if (!hasInfo) {
    issues.push({ file: fileLabel, line: 1, severity: 'error', rule: 'missing-info', message: '缺少有效的 info 逻辑路径行' });
  }
  if (!hasTranslator) {
    issues.push({ file: fileLabel, line: 1, severity: 'error', rule: 'missing-translator', message: '缺少 译者 署名行' });
  }
  if (translatedLines === 0) {
    issues.push({ file: fileLabel, line: 1, severity: 'error', rule: 'empty-translation', message: '未检测到任何非空译文行 (trans 列全为空)' });
  }

  return issues;
}

/**
 * Resolve a staged CSV against the catalog, infer missing `info` via filename/lineId if needed,
 * generate canonical rename suggestion, normalize UTF-8/LF, run lint, and check ownership safety.
 */
export function stageSubmissionFile(params: {
  originalName: string;
  rawContent: string;
  catalogByInfo: Map<string, CatalogStoryEntry>;
  catalogByStoryId: Map<string, CatalogStoryEntry>;
  currentUserId: number | null;
  currentUserLogin: string | null;
  fallbackTranslatorName: string;
  overrideTranslatorName?: string;
  forcedStory?: CatalogStoryEntry | null;
  isAdmin?: boolean;
}): StagedSubmissionFile {
  const {
    originalName,
    rawContent,
    catalogByInfo,
    catalogByStoryId,
    currentUserId,
    currentUserLogin,
    fallbackTranslatorName,
    overrideTranslatorName,
    forcedStory,
    isAdmin = false,
  } = params;

  const parsed = parseStoryCsvInfo(rawContent);
  let matchedStory: CatalogStoryEntry | null = null;

  if (parsed.infoPath && catalogByInfo.has(parsed.infoPath)) {
    matchedStory = catalogByInfo.get(parsed.infoPath)!;
  } else if (forcedStory) {
    matchedStory = forcedStory;
  } else {
    // Try matching by 8-12 digit storyId inside filename
    const idMatches = originalName.match(/\d{8,12}/g) ?? [];
    for (const candidateId of idMatches) {
      if (catalogByStoryId.has(candidateId)) {
        matchedStory = catalogByStoryId.get(candidateId)!;
        break;
      }
    }
    // Try matching via prefix of first 13-digit line ID (storyId is usually first 9 digits)
    if (!matchedStory && parsed.lineIds.length > 0) {
      const prefix9 = parsed.lineIds[0].slice(0, 9);
      if (catalogByStoryId.has(prefix9)) {
        matchedStory = catalogByStoryId.get(prefix9)!;
      }
    }
  }

  const resolvedInfo = matchedStory?.infoPath ?? parsed.infoPath;
  const trimmedOverride = (overrideTranslatorName ?? '').trim();
  const resolvedTranslator = trimmedOverride
    ? trimmedOverride
    : parsed.translator && !isPureAiTranslator(parsed.translator)
      ? parsed.translator
      : fallbackTranslatorName || currentUserLogin || '';

  const normalizedContent = normalizeStoryCsv(rawContent, {
    infoPath: resolvedInfo ?? undefined,
    translator: resolvedTranslator,
  });

  const suggestedRepoPath = matchedStory
    ? matchedStory.dataRelPath ?? matchedStory.suggestedPath
    : null;

  const issues = lintStoryCsv(normalizedContent, suggestedRepoPath ?? originalName);
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  let permissionStatus: StagedSubmissionFile['permissionStatus'] = 'unmatched';
  let permissionMessage = '未能自动匹配到目录中的剧情 ID，请确认 CSV 末尾包含正确的 info 行';

  if (matchedStory) {
    if (matchedStory.status === 'untranslated' || matchedStory.status === 'ai_only') {
      permissionStatus = 'allowed_claim';
      permissionMessage =
        matchedStory.status === 'ai_only'
          ? '✅ 将替换现有纯 AI 机翻并登记为你的译文（校验通过后秒级自动合入）'
          : '✅ 新增未译剧情译文并登记归属（校验通过后秒级自动合入）';
    } else if (
      matchedStory.ownerGithubId !== null &&
      currentUserId !== null &&
      matchedStory.ownerGithubId === currentUserId
    ) {
      permissionStatus = 'allowed_self_update';
      permissionMessage = '✅ 本人上传的译文，允许直接更新修订';
    } else if (
      matchedStory.ownerGithubId !== null &&
      matchedStory.ownerGithubId !== currentUserId
    ) {
      if (isAdmin) {
        permissionStatus = 'allowed_admin_override';
        permissionMessage = `👑 管理员权限：允许修订译者 @${matchedStory.ownerGithubLogin ?? matchedStory.translator} 的已有译文`;
      } else {
        permissionStatus = 'blocked_other_owner';
        permissionMessage = `🔒 归属保护：该剧情由译者 @${matchedStory.ownerGithubLogin ?? matchedStory.translator} 拥有，不可覆盖或删除他人译文；如需修改请联系管理员开放权限`;
      }
    } else if (matchedStory.status === 'human_partial') {
      permissionStatus = 'allowed_legacy_patch';
      permissionMessage =
        '🟡 历史部分漏译剧情：仅补齐空白行将自动合入并追加联合署名；若修改已有译文行则转交管理员审核';
    } else if (isAdmin) {
      permissionStatus = 'allowed_admin_override';
      permissionMessage = `👑 管理员权限：允许修订已有历史人工译文（${matchedStory.translator}）`;
    } else {
      permissionStatus = 'admin_review';
      permissionMessage = `🛡️ 已有历史人工译文（${matchedStory.translator}）：提交后将进入管理员人工审批队列，不会自动覆盖`;
    }
  }

  return {
    originalName,
    originalContent: rawContent,
    normalizedContent,
    infoPath: resolvedInfo,
    matchedStory,
    suggestedRepoPath,
    acceptedRepoPath: suggestedRepoPath ?? '',
    translator: resolvedTranslator,
    issues,
    errorCount,
    warningCount,
    permissionStatus,
    permissionMessage,
  };
}
