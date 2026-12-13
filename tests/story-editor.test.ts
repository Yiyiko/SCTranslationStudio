import { describe, expect, it } from 'vitest';
import { lintStoryCsv, normalizeStoryCsv, stageSubmissionFile } from '../src/lib/lint-core';
import {
  applyDraftToDoc,
  applyLineEdit,
  buildDraftFromDoc,
  buildDraftKey,
  countModifiedLines,
  createEditableStory,
  evaluateEditorSubmitPermission,
  extractAiReferenceMap,
  hasModifiedExistingNonEmptyLine,
  isDocDirty,
  resolveAiReferenceForLine,
  revertLineEdit,
  serializeEditableStory,
  updateDocTranslator,
} from '../src/lib/story-editor';
import type { CatalogStoryEntry } from '../src/types/catalog';

const mockStory = (overrides: Partial<CatalogStoryEntry> = {}): CatalogStoryEntry => ({
  infoPath: 'produce_events/200401901.json',
  storyId: '200401901',
  cat: 'produce_events',
  unitId: 'lantica',
  charId: 'kogane',
  charNameJp: '月岡恋鐘',
  charNameZh: '月冈恋钟',
  subCategory: 'p_card',
  typeLabel: '角色剧情',
  chapterKey: 'pe:kogane:【純雪エモーショナル】月岡恋鐘',
  cardOrEventName: '【純雪エモーショナル】月岡恋鐘',
  title: 'いざ雪国へ',
  titleZh: '',
  part: '01',
  releaseDate: '2025-01-09',
  timelineOrder: 100,
  totalLines: 3,
  suggestedPath: 'data/story/月岡恋鐘/【純雪エモーショナル】月岡恋鐘/01_いざ雪国へ_200401901.csv',
  status: 'untranslated',
  coveragePct: 0,
  translatedLines: 0,
  translator: '',
  ownerGithubId: null,
  ownerGithubLogin: null,
  ownershipSource: 'none',
  dataRelPath: null,
  aiRelPath: 'ai/story/produce_events/200401901.csv',
  hasTemplate: true,
  ...overrides,
});

describe('story-editor lossless editing, drafts, and overwrite protection', () => {
  it('round-trips an unedited CSV byte-identically to normalizeStoryCsv', () => {
    const rawCsv = [
      '\uFEFFid,name,text,trans',
      '2004019010001,恋鐘,おはよう\\n今日も頑張るばい,早上好\\n今天也要加油',
      'select,,はい,好的',
      '0000000000000,プロデューサー,行くぞ,出发吧',
      'info,produce_events/200401901.json,,',
      '译者,恋钟推,,',
    ].join('\r\n');

    const doc = createEditableStory(rawCsv);
    expect(isDocDirty(doc)).toBe(false);
    expect(countModifiedLines(doc)).toBe(0);

    const out = serializeEditableStory(doc, { preserveExtraColumns: false });
    expect(out).toBe(normalizeStoryCsv(rawCsv));
  });

  it('edits only trans column, encodes newlines, preserves extra columns on local export, and passes lint on normalized export', () => {
    const templateWithExtra = [
      'id,name,text,trans,note',
      '2004019010001,恋鐘,おはよう\\n今日も頑張るばい,,开场白',
      'select,,はい,,分支1',
      '0000000000000,プロデューサー,わかった,,回应',
      'info,produce_events/200401901.json,,,',
      '译者,,,,',
    ].join('\n');

    let doc = createEditableStory(templateWithExtra, { fallbackTranslator: '真乃推' });
    expect(doc.extraColumns).toEqual(['note']);
    expect(doc.translator).toBe('真乃推');

    doc = applyLineEdit(doc, 0, '早上好\n今天也要加油！');
    doc = applyLineEdit(doc, 1, '好的');
    doc = applyLineEdit(doc, 2, '明白了');

    expect(countModifiedLines(doc)).toBe(3);
    expect(isDocDirty(doc)).toBe(true);
    expect(doc.lines[0].id).toBe('2004019010001');
    expect(doc.lines[0].speaker).toBe('恋鐘');
    expect(doc.lines[0].textRaw).toBe('おはよう\\n今日も頑張るばい');

    // Local export keeps unknown `note` column intact
    const localOut = serializeEditableStory(doc, { preserveExtraColumns: true });
    expect(localOut).toContain('id,name,text,trans,note');
    expect(localOut).toContain('早上好\\n今天也要加油！,开场白');

    // Submission export outputs canonical 4-column CSV with 0 lint errors
    const submitOut = serializeEditableStory(doc, { preserveExtraColumns: false });
    expect(submitOut).toContain('早上好\\n今天也要加油！');
    expect(submitOut).toContain('info,produce_events/200401901.json,,');
    expect(submitOut).toContain('译者,真乃推,,');
    const issues = lintStoryCsv(submitOut, 'test.csv');
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(0);

    // Single-line revert restores exact baseline
    const reverted = revertLineEdit(doc, 1);
    expect(reverted.lines[1].trans).toBe('');
    expect(countModifiedLines(reverted)).toBe(2);
  });

  it('builds and restores sparse drafts accurately and ignores clean docs', () => {
    const csv = [
      'id,name,text,trans',
      '2004019010001,恋鐘,おはよう,',
      '2004019010002,プロデューサー,行くぞ,',
      'info,produce_events/200401901.json,,',
      '译者,,,',
    ].join('\n');

    const base = createEditableStory(csv);
    const key = buildDraftKey(base.infoPath, 'fallback.csv');
    expect(key).toBe('produce_events/200401901.json');
    expect(buildDraftFromDoc(base, key, '01.csv')).toBeNull();

    let edited = applyLineEdit(base, 0, '早上好');
    edited = updateDocTranslator(edited, '恋钟推');
    const draft = buildDraftFromDoc(edited, key, '01.csv', '2026-12-13T04:30:00.000Z');
    expect(draft).not.toBeNull();
    expect(draft!.edits).toEqual({ 0: '早上好' });
    expect(draft!.translatedLines).toBe(1);
    expect(draft!.totalLines).toBe(2);

    const restored = applyDraftToDoc(base, draft!);
    expect(restored.lines[0].trans).toBe('早上好');
    expect(restored.lines[1].trans).toBe('');
    expect(restored.translator).toBe('恋钟推');
  });

  it('extracts AI reference lines by ID with sequence fallback', () => {
    const aiCsv = [
      'id,name,text,trans',
      '2004019010001,恋鐘,おはよう,早上好（AI）',
      'select,,はい,好的（AI）',
      'info,produce_events/200401901.json,,',
      '译者,AI(deepseek-v4.1-flash),,',
    ].join('\n');

    const aiMap = extractAiReferenceMap(aiCsv);
    expect(resolveAiReferenceForLine(aiMap, { id: '2004019010001', index: 0 })).toBe('早上好（AI）');
    expect(resolveAiReferenceForLine(aiMap, { id: 'select', index: 1 })).toBe('好的（AI）');
    expect(resolveAiReferenceForLine(aiMap, { id: 'missing', index: 99 })).toBeNull();
  });

  it('strictly blocks non-admins from overwriting other translators while allowing admins, claims, self-updates, and blank-only legacy patches', () => {
    // 1. Untranslated & AI-only -> allowed
    expect(
      evaluateEditorSubmitPermission({
        story: mockStory({ status: 'untranslated' }),
        currentUserId: 2002,
        isAdmin: false,
        modifiedExistingNonEmptyLine: false,
      }).allowed,
    ).toBe(true);

    expect(
      evaluateEditorSubmitPermission({
        story: mockStory({ status: 'ai_only' }),
        currentUserId: 2002,
        isAdmin: false,
        modifiedExistingNonEmptyLine: true,
      }).code,
    ).toBe('allowed_claim');

    // 2. Owned by another translator -> BLOCKED for non-admin, allowed for admin
    const ownedByOther = mockStory({
      status: 'human_full',
      ownershipSource: 'human',
      translator: '原译者',
      ownerGithubId: 1001,
      ownerGithubLogin: 'ownerA',
      dataRelPath: 'data/story/x.csv',
    });
    const blockedOwner = evaluateEditorSubmitPermission({
      story: ownedByOther,
      currentUserId: 2002,
      isAdmin: false,
      modifiedExistingNonEmptyLine: true,
    });
    expect(blockedOwner.allowed).toBe(false);
    expect(blockedOwner.code).toBe('blocked_other_owner');
    expect(blockedOwner.contactAdminHint).toBe(true);
    expect(blockedOwner.message).toContain('联系管理员开放权限');

    // Self-update -> allowed
    expect(
      evaluateEditorSubmitPermission({
        story: ownedByOther,
        currentUserId: 1001,
        isAdmin: false,
        modifiedExistingNonEmptyLine: true,
      }).code,
    ).toBe('allowed_self_update');

    // Admin override -> allowed
    expect(
      evaluateEditorSubmitPermission({
        story: ownedByOther,
        currentUserId: 9999,
        isAdmin: true,
        modifiedExistingNonEmptyLine: true,
      }).code,
    ).toBe('allowed_admin');

    // 3. Legacy human_full without ownerGithubId -> BLOCKED for non-admin
    const legacyFull = mockStory({
      status: 'human_full',
      ownershipSource: 'legacy',
      translator: '历史译者',
      ownerGithubId: null,
      ownerGithubLogin: null,
      dataRelPath: 'data/story/legacy.csv',
    });
    const blockedLegacy = evaluateEditorSubmitPermission({
      story: legacyFull,
      currentUserId: 2002,
      isAdmin: false,
      modifiedExistingNonEmptyLine: true,
    });
    expect(blockedLegacy.allowed).toBe(false);
    expect(blockedLegacy.code).toBe('blocked_legacy_human');
    expect(blockedLegacy.contactAdminHint).toBe(true);

    // 4. Legacy human_partial: filling blanks only -> allowed; editing existing non-empty line -> BLOCKED
    const legacyPartial = mockStory({
      status: 'human_partial',
      ownershipSource: 'legacy',
      translator: '历史译者',
      dataRelPath: 'data/story/partial.csv',
    });
    const partialCsv = [
      'id,name,text,trans',
      '2004019010001,恋鐘,おはよう,早上好',
      '2004019010002,プロデューサー,行くぞ,',
      'info,produce_events/200401901.json,,',
      '译者,历史译者,,',
    ].join('\n');
    const partialDoc = createEditableStory(partialCsv);
    const blankOnly = applyLineEdit(partialDoc, 1, '出发吧');
    expect(hasModifiedExistingNonEmptyLine(blankOnly)).toBe(false);
    expect(
      evaluateEditorSubmitPermission({
        story: legacyPartial,
        currentUserId: 2002,
        isAdmin: false,
        modifiedExistingNonEmptyLine: hasModifiedExistingNonEmptyLine(blankOnly),
      }).code,
    ).toBe('allowed_legacy_patch');

    const overwrittenExisting = applyLineEdit(blankOnly, 0, '早安改写');
    expect(hasModifiedExistingNonEmptyLine(overwrittenExisting)).toBe(true);
    const blockedPartial = evaluateEditorSubmitPermission({
      story: legacyPartial,
      currentUserId: 2002,
      isAdmin: false,
      modifiedExistingNonEmptyLine: hasModifiedExistingNonEmptyLine(overwrittenExisting),
    });
    expect(blockedPartial.allowed).toBe(false);
    expect(blockedPartial.code).toBe('blocked_partial_overwrite');

    // 5. Live cloud conflict detected before submitting -> BLOCKED for non-admin
    const blockedConflict = evaluateEditorSubmitPermission({
      story: mockStory({ status: 'untranslated' }),
      currentUserId: 2002,
      isAdmin: false,
      modifiedExistingNonEmptyLine: false,
      liveCloudConflict: { translator: '抢先译者' },
    });
    expect(blockedConflict.allowed).toBe(false);
    expect(blockedConflict.code).toBe('blocked_cloud_conflict');

    // 6. stageSubmissionFile admin override check
    const byInfo = new Map([[ownedByOther.infoPath, ownedByOther]]);
    const byId = new Map([[ownedByOther.storyId, ownedByOther]]);
    const csv =
      'id,name,text,trans\n2004019010001,恋鐘,おはよう,早上好\ninfo,produce_events/200401901.json,,\n译者,管理员,,\n';
    const adminStaged = stageSubmissionFile({
      originalName: '1.csv',
      rawContent: csv,
      catalogByInfo: byInfo,
      catalogByStoryId: byId,
      currentUserId: 9999,
      currentUserLogin: 'adminUser',
      fallbackTranslatorName: '管理员',
      isAdmin: true,
    });
    expect(adminStaged.permissionStatus).toBe('allowed_admin_override');
  });
});
