import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  applyGlossaryReplacement,
  type CustomGlossaryRule,
  type LineGlossaryAnalysis,
} from '../../lib/glossary-hints';
import { isPureAiTranslator } from '../../lib/lint-core';
import type { EditorSubmitPermission } from '../../lib/story-editor';
import { DIALOGUE_HARD_OVERFLOW_LEN, DIALOGUE_MAX_LINES, type PreviewLineItem } from '../../lib/story-preview';

interface LineEditorProps {
  line: PreviewLineItem;
  isLineModified: boolean;
  aiReference: string | null;
  translator: string;
  onChangeTrans: (nextTrans: string) => void;
  onRevertLine: () => void;
  onChangeTranslator: (nextTranslator: string) => void;
  onPrevLine: () => void;
  onNextLine: () => void;
  onNextUntranslated: () => void;
  onDownloadCsv: () => void;
  onSaveLocalFile: () => void;
  onSubmitToRepo: () => void;
  isTauri: boolean;
  localFilePath: string | null;
  modifiedCount: number;
  translatedLines: number;
  totalLines: number;
  draftSavedTimeText: string | null;
  submitPermission: EditorSubmitPermission;
  checkingSubmit: boolean;
  contactAdminUrl: string;
  onCopyOriginal: () => void;
  glossaryAnalysis: LineGlossaryAnalysis;
  customGlossary: readonly CustomGlossaryRule[];
  onAddCustomGlossary: (wrong: string, suggested: string) => void;
  onRemoveCustomGlossary: (id: string) => void;
  autoFocusOnLineChange?: boolean;
}

export function LineEditor({
  line,
  isLineModified,
  aiReference,
  translator,
  onChangeTrans,
  onRevertLine,
  onChangeTranslator,
  onPrevLine,
  onNextLine,
  onNextUntranslated,
  onDownloadCsv,
  onSaveLocalFile,
  onSubmitToRepo,
  isTauri,
  localFilePath,
  modifiedCount,
  translatedLines,
  totalLines,
  draftSavedTimeText,
  submitPermission,
  checkingSubmit,
  contactAdminUrl,
  onCopyOriginal,
  glossaryAnalysis,
  customGlossary,
  onAddCustomGlossary,
  onRemoveCustomGlossary,
  autoFocusOnLineChange = true,
}: LineEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const translatorInputRef = useRef<HTMLInputElement | null>(null);
  const [glossaryPanelOpen, setGlossaryPanelOpen] = useState(false);
  const [newWrong, setNewWrong] = useState('');
  const [newSuggested, setNewSuggested] = useState('');

  // When switching lines while user is editing, keep focus smoothly in textarea
  useEffect(() => {
    if (!autoFocusOnLineChange) return;
    const active = document.activeElement;
    if (active === translatorInputRef.current) return;
    textareaRef.current?.focus();
  }, [line.index, autoFocusOnLineChange]);

  const translatorTrimmed = translator.trim();
  const translatorIsAi = Boolean(translatorTrimmed) && isPureAiTranslator(translatorTrimmed);
  const submitDisabled =
    checkingSubmit || !submitPermission.allowed || translatedLines === 0 || translatorIsAi;

  const widthTone = line.isHardOverflow
    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
    : line.isOverRecommended
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Never hijack Enter while Chinese/Japanese IME composition is active
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (isTauri && localFilePath) onSaveLocalFile();
      else onDownloadCsv();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      onNextUntranslated();
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      onNextLine();
      return;
    }

    if (e.altKey && e.key === 'ArrowUp') {
      e.preventDefault();
      onPrevLine();
      return;
    }

    if (e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      onNextLine();
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur();
    }
  };

  return (
    <div className="ag-glass mt-2.5 space-y-2.5 rounded-2xl border border-sky-400/35 p-3.5">
      {/* Row 1: Line identity + Quick action pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono font-bold text-sky-700 dark:text-sky-300">
            #{line.index + 1}
          </span>
          <span className="font-bold text-slate-900 dark:text-white">
            {line.isSelect ? '【选项分支】' : line.speaker || '旁白'}
          </span>
          <span className="font-mono text-[10px] text-slate-400">
            L{line.csvLineNo}
            {line.id && line.id !== 'select' ? ` · ${line.id}` : ''}
          </span>
          {isLineModified && (
            <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
              ● 已修改
            </span>
          )}
          <span className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold ${widthTone}`}>
            {line.maxLineWidth}/{line.maxRecommendedWidth} 字 · {Math.max(1, line.zhLines.length)} 行
            {line.isHardOverflow ? ` (>警戒 ${DIALOGUE_HARD_OVERFLOW_LEN})` : ''}
            {line.isTooManyLines ? ` (>标准 ${DIALOGUE_MAX_LINES} 行)` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onCopyOriginal}
            className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-white/80 dark:text-slate-300 dark:hover:bg-white/15"
            title="复制当前句日文原文"
          >
            <Copy className="h-3 w-3" />
            复制原文
          </button>
          {aiReference && (
            <button
              type="button"
              onClick={() => onChangeTrans(aiReference)}
              className="ag-glass-pill inline-flex items-center gap-1 rounded-lg border border-violet-400/40 px-2 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-500/15 dark:text-violet-300"
              title="将 AI 参考译文填入当前输入框"
            >
              <Sparkles className="h-3 w-3" />
              采用 AI 参考
            </button>
          )}
          {isLineModified && (
            <button
              type="button"
              onClick={onRevertLine}
              className="ag-glass-pill inline-flex items-center gap-1 rounded-lg border border-amber-400/40 px-2 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
              title="还原为打开本话时的原始译文"
            >
              <RotateCcw className="h-3 w-3" />
              还原本句
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Original JP + optional AI Reference (strictly read-only) */}
      <div className="space-y-1 rounded-xl bg-slate-900/[0.04] px-3 py-2 text-xs dark:bg-white/[0.04]">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">
            原文
          </span>
          <div className="min-w-0 flex-1 select-text whitespace-pre-wrap break-words leading-relaxed text-slate-800 dark:text-slate-100">
            {line.textJp || '（无日文原文）'}
          </div>
        </div>
        {aiReference && (
          <div className="flex items-start gap-2 border-t border-slate-200/60 pt-1 dark:border-white/10">
            <span className="mt-0.5 shrink-0 rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-700 dark:text-violet-300">
              AI参考
            </span>
            <div className="min-w-0 flex-1 select-text whitespace-pre-wrap break-words leading-relaxed text-slate-600 dark:text-slate-300">
              {aiReference}
            </div>
          </div>
        )}
      </div>

      {/* Row 3: Live Translation Textarea (ONLY `trans` is editable) */}
      <div>
        <textarea
          ref={textareaRef}
          rows={line.isSelect ? 2 : 3}
          value={line.transZh}
          onChange={(e) => onChangeTrans(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            line.isSelect
              ? '输入选项中文译文（建议单行 ≤ 12 字；Enter 下一句 / Shift+Enter 换行）'
              : '在此输入中文译文，上方 16:9 画面将实时刷新（Enter 下一句 · Shift+Enter 句内换行 · Ctrl+Enter 下一未译 · Alt+↑/↓ 切句）'
          }
          className="ag-glass-input w-full resize-none rounded-xl px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-sky-400/70 dark:text-white"
        />
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
          <span>
            快捷键：Enter 下一句 · Shift+Enter 换行 · Ctrl+Enter 下一未译 · Alt+↑/↓ 上下句 · Ctrl+S 保存 · Esc 失焦
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setGlossaryPanelOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
              title="管理本地自定义术语/错译替换词条"
            >
              <BookMarked className="h-3 w-3" />
              自定义术语({customGlossary.length})
            </button>
            <span className="font-mono">
              已译 {translatedLines}/{totalLines}
              {modifiedCount > 0 ? ` · 本次修改 ${modifiedCount} 句` : ''}
            </span>
          </div>
        </div>

        {/* Glossary & Speaker Tone Hints Strip */}
        {(glossaryAnalysis.warnings.length > 0 ||
          glossaryAnalysis.termRefs.length > 0 ||
          glossaryAnalysis.speakerHint) && (
          <div className="mt-2 space-y-1.5 rounded-xl border border-slate-200/60 bg-slate-900/[0.03] px-2.5 py-2 text-[11px] dark:border-white/10 dark:bg-white/[0.03]">
            {glossaryAnalysis.warnings.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-3 w-3" />
                  术语提醒
                </span>
                {glossaryAnalysis.warnings.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() =>
                      onChangeTrans(applyGlossaryReplacement(line.transZh, w.wrong, w.suggested))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-900 transition hover:bg-amber-500/25 dark:text-amber-200"
                    title={`${w.reason} — 点击一键将「${w.wrong}」替换为「${w.suggested}」`}
                  >
                    「{w.wrong}」→「{w.suggested}」
                    <span className="rounded bg-amber-500/20 px-1 text-[9px]">替换</span>
                  </button>
                ))}
              </div>
            )}

            {glossaryAnalysis.termRefs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                  译名参考
                </span>
                {glossaryAnalysis.termRefs.map((ref) => (
                  <button
                    key={`${ref.jp}-${ref.zh}`}
                    type="button"
                    onClick={() => {
                      if (!line.transZh.includes(ref.zh)) {
                        onChangeTrans(`${line.transZh}${ref.zh}`);
                      } else {
                        void navigator.clipboard?.writeText(ref.zh);
                      }
                    }}
                    className="rounded-lg border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-800 transition hover:bg-sky-500/20 dark:text-sky-200"
                    title={`点击插入「${ref.zh}」（若译文已包含则复制）`}
                  >
                    {ref.jp} → <span className="font-semibold">{ref.zh}</span>
                  </button>
                ))}
              </div>
            )}

            {glossaryAnalysis.speakerHint && (
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-300">
                <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-bold text-slate-700 dark:bg-white/10 dark:text-slate-200">
                  {glossaryAnalysis.speakerHint.label} 语癖
                </span>
                <span>对 P：{glossaryAnalysis.speakerHint.pCall}</span>
                <span className="text-slate-400">·</span>
                <span>{glossaryAnalysis.speakerHint.toneTip}</span>
              </div>
            )}
          </div>
        )}

        {/* Inline Custom Glossary Manager */}
        {glossaryPanelOpen && (
          <div className="mt-2 space-y-2 rounded-xl border border-sky-400/35 bg-sky-500/[0.06] p-2.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                value={newWrong}
                onChange={(e) => setNewWrong(e.target.value)}
                placeholder="待替换词（如：制片人）"
                className="ag-glass-input w-36 rounded-lg px-2 py-1 text-xs"
              />
              <span className="text-slate-400">→</span>
              <input
                type="text"
                value={newSuggested}
                onChange={(e) => setNewSuggested(e.target.value)}
                placeholder="建议译法（如：制作人）"
                className="ag-glass-input w-36 rounded-lg px-2 py-1 text-xs"
              />
              <button
                type="button"
                disabled={!newWrong.trim() || !newSuggested.trim()}
                onClick={() => {
                  onAddCustomGlossary(newWrong.trim(), newSuggested.trim());
                  setNewWrong('');
                  setNewSuggested('');
                }}
                className="ag-accent-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
              >
                <Plus className="h-3 w-3" />
                添加词条
              </button>
            </div>
            {customGlossary.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {customGlossary.map((item) => (
                  <span
                    key={item.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300/60 bg-white/70 px-2 py-0.5 text-[10px] text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
                  >
                    {item.wrong} → {item.suggested}
                    <button
                      type="button"
                      onClick={() => onRemoveCustomGlossary(item.id)}
                      className="text-rose-500 hover:text-rose-600"
                      title="删除词条"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                可添加组内约定的专属人名/口癖替换词条（保存在本机，自动参与全话术语校验）。
              </div>
            )}
          </div>
        )}
      </div>

      {/* Row 4: Translator signature + draft status + export/submit actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/60 pt-2.5 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            <span>译者署名</span>
            <input
              ref={translatorInputRef}
              type="text"
              value={translator}
              onChange={(e) => onChangeTranslator(e.target.value)}
              placeholder="请输入译者昵称"
              className={`ag-glass-input w-36 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-900 placeholder:text-slate-400 dark:text-white ${
                translatorIsAi ? 'ring-2 ring-rose-500/70' : ''
              }`}
            />
          </label>
          {translatorIsAi && (
            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              署名不能为纯 AI 模型名
            </span>
          )}
          {draftSavedTimeText ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-300">
              <Check className="h-3 w-3" />
              草稿已自动保存 {draftSavedTimeText}
            </span>
          ) : (
            <span className="text-[11px] text-slate-400">
              {modifiedCount > 0 ? '正在自动保存草稿...' : '仅修改译文列，原文与编号自动锁定'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isTauri && localFilePath && (
            <button
              type="button"
              onClick={onSaveLocalFile}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
              title={`覆盖保存到本地文件：${localFilePath}`}
            >
              <Save className="h-3.5 w-3.5" />
              保存
            </button>
          )}
          <button
            type="button"
            onClick={onDownloadCsv}
            className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white/85 dark:text-slate-200 dark:hover:bg-white/15"
            title={isTauri ? '通过系统另存为对话框保存标准 CSV' : '下载标准 UTF-8 CSV 文件到本地'}
          >
            <Download className="h-3.5 w-3.5" />
            {isTauri ? '另存为 CSV' : '下载 CSV'}
          </button>
          <button
            type="button"
            disabled={submitDisabled}
            onClick={onSubmitToRepo}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
              !submitPermission.allowed
                ? 'cursor-not-allowed border border-rose-400/40 bg-rose-500/10 text-rose-700 opacity-80 dark:text-rose-300'
                : 'ag-accent-btn text-white disabled:cursor-not-allowed disabled:opacity-45'
            }`}
            title={submitPermission.message}
          >
            {checkingSubmit ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : !submitPermission.allowed ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <UploadCloud className="h-3.5 w-3.5" />
            )}
            {checkingSubmit ? '核验云端...' : !submitPermission.allowed ? '不可覆盖他人' : '提交到主库'}
          </button>
        </div>
      </div>

      {/* Row 5: Explicit no-overwrite-others protection banner when blocked */}
      {!submitPermission.allowed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-800 dark:text-rose-200">
          <div className="flex items-center gap-1.5 font-medium">
            <Lock className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{submitPermission.message}</span>
          </div>
          {submitPermission.contactAdminHint && (
            <a
              href={contactAdminUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/80 px-2.5 py-1 font-semibold text-rose-700 ring-1 ring-rose-300/60 hover:bg-white dark:bg-rose-950/60 dark:text-rose-200 dark:ring-rose-500/40"
            >
              联系管理员开放权限
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
