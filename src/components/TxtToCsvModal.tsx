import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Search,
  Send,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { fetchRawTemplateCsv, triggerFileDownload } from '../lib/data-service';
import { importTxtIntoCsv } from '../lib/txt-import';
import type { AppSettings, AuthSession, CatalogStoryEntry } from '../types/catalog';
import type { StoryPreviewLaunchPayload } from './StoryPreviewModal';

interface TxtToCsvModalProps {
  open: boolean;
  onClose: () => void;
  initialStory: CatalogStoryEntry | null;
  allStories: CatalogStoryEntry[];
  settings: AppSettings;
  session: AuthSession | null;
  onSendToUploader: (filename: string, csvContent: string, story: CatalogStoryEntry | null) => void;
  onOpenPreview: (payload: StoryPreviewLaunchPayload) => void;
  onToast: (msg: string) => void;
}

export function TxtToCsvModal({
  open,
  onClose,
  initialStory,
  allStories,
  settings,
  session,
  onSendToUploader,
  onOpenPreview,
  onToast,
}: TxtToCsvModalProps) {
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const txtInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedStory, setSelectedStory] = useState<CatalogStoryEntry | null>(initialStory);
  const [storyPickerQuery, setStoryPickerQuery] = useState('');
  const [templateCsvText, setTemplateCsvText] = useState('');
  const [templateFilename, setTemplateFilename] = useState('');
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState('');

  const [rawTxt, setRawTxt] = useState('');
  const [translatorName, setTranslatorName] = useState(session?.translatorDisplayName ?? '');
  const [autoPunctuation, setAutoPunctuation] = useState(true);
  const [ignoreBlankLines, setIgnoreBlankLines] = useState(false);
  const [showGuide, setShowGuide] = useState(true);

  useEffect(() => {
    if (!open) return;
    setTranslatorName((prev) => prev || session?.translatorDisplayName || '');
    if (initialStory) {
      setSelectedStory(initialStory);
      void loadStoryTemplate(initialStory);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialStory]);

  const loadStoryTemplate = async (story: CatalogStoryEntry) => {
    setLoadingTemplate(true);
    setTemplateError('');
    try {
      const { filename, content } = await fetchRawTemplateCsv(story, settings, {
        translatorName: session?.translatorDisplayName ?? '',
      });
      setTemplateCsvText(content);
      setTemplateFilename(filename);
      setSelectedStory(story);
    } catch (e) {
      setTemplateError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingTemplate(false);
    }
  };

  const quickSearchMatches = useMemo(() => {
    const q = storyPickerQuery.trim().toLowerCase();
    if (!q) return [];
    return allStories
      .filter(
        (s) =>
          s.storyId.includes(q) ||
          (s.cardCode?.includes(q) ?? false) ||
          s.title.toLowerCase().includes(q) ||
          s.cardOrEventName.toLowerCase().includes(q) ||
          (s.charNameJp?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 8);
  }, [allStories, storyPickerQuery]);

  const result = useMemo(() => {
    if (!templateCsvText.trim()) return null;
    return importTxtIntoCsv({
      templateCsvText,
      rawTxt,
      translatorName,
      infoPathOverride: selectedStory?.infoPath,
      autoPunctuation,
      ignoreBlankLines,
    });
  }, [templateCsvText, rawTxt, translatorName, selectedStory, autoPunctuation, ignoreBlankLines]);

  if (!open) return null;

  const handleLoadLocalCsv = async (file: File) => {
    const text = await file.text();
    setTemplateCsvText(text);
    setTemplateFilename(file.name);
    setSelectedStory(null);
    setTemplateError('');
  };

  const handleLoadLocalTxt = async (file: File) => {
    const text = await file.text();
    setRawTxt(text);
  };

  const handleExportCsv = () => {
    if (!result) return;
    if (!result.aligned) {
      onToast(`行数尚未对齐（TXT ${result.txtLineCount} 行 vs CSV ${result.csvRowCount} 行），请先核对对齐后再导出`);
      return;
    }
    const outName = templateFilename || `${selectedStory?.storyId ?? 'translated'}.csv`;
    triggerFileDownload(new Blob([result.outputCsv], { type: 'text/csv;charset=utf-8' }), outName);
    onToast(`已导出标准规范 CSV：${outName}`);
  };

  const handleSendUpload = () => {
    if (!result || !result.aligned) return;
    const outName = templateFilename || `${selectedStory?.storyId ?? 'translated'}.csv`;
    onSendToUploader(outName, result.outputCsv, selectedStory);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-md sm:p-5">
      <div className="ag-glass-strong flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-3">
            <div className="ag-accent-btn flex h-9 w-9 items-center justify-center rounded-2xl text-white">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                TXT 纯文本一键导入 CSV（trans 列）
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                逐行精准写入 trans 列 · 自动统一中文标点与 \n 换行检查 · 错行实时高亮定位
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-white/60 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <BookOpen className="h-3.5 w-3.5 text-sky-500" />
              {showGuide ? '收起使用说明' : '展开使用说明'}
            </button>
            <button
              onClick={onClose}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Main Body */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5 lg:flex-row">
          {/* Left Column: CSV Source + TXT Editor + Controls */}
          <div className="flex flex-1 flex-col gap-4">
            {/* Step 1: Target CSV Template Selector */}
            <div className="ag-glass rounded-2xl p-4">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  ① 选择目标剧情 CSV 模板
                </span>
                <div className="flex items-center gap-2">
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleLoadLocalCsv(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-white/70 dark:text-slate-200 dark:hover:bg-white/10"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-500" />
                    从本地选择 CSV
                  </button>
                </div>
              </div>

              {/* Search story from repo to auto-load blank template */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={storyPickerQuery}
                  onChange={(e) => setStoryPickerQuery(e.target.value)}
                  placeholder="输入剧情 ID、卡片编号或标题，直接从仓库一键加载对应空白 CSV..."
                  className="ag-glass-input w-full rounded-xl py-2 pl-9 pr-3 text-xs text-slate-800 placeholder:text-slate-400 dark:text-slate-100"
                />
                {quickSearchMatches.length > 0 && (
                  <div className="ag-glass-strong absolute left-0 right-0 top-10 z-20 max-h-48 overflow-y-auto rounded-xl p-1.5 shadow-xl">
                    {quickSearchMatches.map((s) => (
                      <button
                        key={s.infoPath}
                        type="button"
                        onClick={() => {
                          setStoryPickerQuery('');
                          void loadStoryTemplate(s);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-sky-500/10"
                      >
                        <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                          {s.charNameJp ? `[${s.charNameJp}] ` : ''}
                          {s.cardOrEventName} · {s.title}
                        </span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-slate-400">
                          {s.cardCode ? `#${s.cardCode} / ` : ''}
                          {s.storyId}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {loadingTemplate && (
                <div className="mt-2.5 flex items-center gap-2 text-xs text-sky-600 dark:text-sky-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在从仓库拉取标准 CSV 原文模板...
                </div>
              )}
              {templateError && (
                <div className="mt-2 rounded-lg bg-rose-500/10 px-3 py-1.5 text-xs text-rose-600 dark:text-rose-400">
                  模板加载失败：{templateError}
                </div>
              )}
              {templateFilename && !loadingTemplate && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                  <span className="truncate font-mono font-semibold">已载入：{templateFilename}</span>
                  <span>需对应台词/选项共 <strong>{result?.csvRowCount ?? 0}</strong> 行</span>
                </div>
              )}
            </div>

            {/* Step 2: TXT Input Area */}
            <div className="ag-glass flex flex-1 flex-col rounded-2xl p-4">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  ② 粘贴或导入纯文本翻译 (.txt)
                </span>
                <div className="flex items-center gap-2">
                  <input
                    ref={txtInputRef}
                    type="file"
                    accept=".txt,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleLoadLocalTxt(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => txtInputRef.current?.click()}
                    className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-white/70 dark:text-slate-200 dark:hover:bg-white/10"
                  >
                    <Upload className="h-3.5 w-3.5 text-sky-500" />
                    导入本地 .txt
                  </button>
                </div>
              </div>

              <textarea
                value={rawTxt}
                onChange={(e) => setRawTxt(e.target.value)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleLoadLocalTxt(f);
                }}
                placeholder={"在此粘贴纯文本译文（或直接拖入 .txt 文件）...\n每 1 行对应 CSV 中 1 行台词的 trans 列\n单句内部换行请写成 \\n，例如：\n早上好，制作人！\\n今天天气真不错呢……"}
                rows={9}
                className="ag-glass-input w-full flex-1 resize-y rounded-xl p-3 font-mono text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 dark:text-slate-100"
              />

              {/* Options Strip */}
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    写入 译者 署名
                  </label>
                  <input
                    type="text"
                    value={translatorName}
                    onChange={(e) => setTranslatorName(e.target.value)}
                    placeholder="填写译者昵称"
                    className="ag-glass-input w-full rounded-xl px-3 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  />
                </div>
                <label className="flex items-center gap-2 self-end rounded-xl px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoPunctuation}
                    onChange={(e) => setAutoPunctuation(e.target.checked)}
                    className="h-4 w-4 rounded accent-sky-500"
                  />
                  自动统一中文标点（……/——/～/“”）
                </label>
                <label className="flex items-center gap-2 self-end rounded-xl px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={ignoreBlankLines}
                    onChange={(e) => setIgnoreBlankLines(e.target.checked)}
                    className="h-4 w-4 rounded accent-sky-500"
                  />
                  忽略 TXT 中的纯空行
                </label>
              </div>
            </div>

            {/* Alignment Banner + Side-by-side Preview Table */}
            {result && (
              <div className="ag-glass rounded-2xl p-4">
                {result.aligned ? (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                    <span className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      行数完美对齐！（TXT {result.txtLineCount} 行 = CSV {result.csvRowCount} 行）
                    </span>
                    <span className="text-[11px] opacity-85">
                      {result.newlineDiffCount > 0
                        ? `提示：有 ${result.newlineDiffCount} 行句内 \\n 换行数与日文原句不同（可按需核对）`
                        : '全部句内换行数与原文完全一致'}
                    </span>
                  </div>
                ) : (
                  <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                    <div>
                      <div className="font-bold">
                        行数未对齐！TXT 共 {result.txtLineCount} 行，目标 CSV 需要 {result.csvRowCount} 行（
                        {result.diffCount > 0
                          ? `多出 ${result.diffCount} 行`
                          : `缺少 ${Math.abs(result.diffCount)} 行`}
                        ）
                      </div>
                      <div className="mt-0.5 text-[11px] opacity-90">
                        请检查下方对照表中标红的行：常见原因是某句译文误用了真实回车而非 <code className="rounded bg-rose-500/15 px-1">\n</code>，或漏翻了选项（<code className="rounded bg-rose-500/15 px-1">[选项]</code>）/ 省略号行。直接在上方文本框修改即可实时重算对齐。
                      </div>
                    </div>
                  </div>
                )}

                <div className="max-h-64 overflow-auto rounded-xl border border-slate-200/60 dark:border-white/10">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-100/90 text-slate-600 backdrop-blur dark:bg-slate-900/90 dark:text-slate-300">
                      <tr>
                        <th className="w-10 px-2.5 py-2">#</th>
                        <th className="w-24 px-2.5 py-2">说话人</th>
                        <th className="w-[40%] px-2.5 py-2">日文原文 (text)</th>
                        <th className="w-[40%] px-2.5 py-2">导入译文 (trans)</th>
                        <th className="w-28 px-2.5 py-2">状态</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/50 dark:divide-white/5">
                      {result.previewRows.map((row) => (
                        <tr
                          key={row.lineNumber}
                          className={
                            row.status === 'missing_txt' || row.status === 'extra_txt'
                              ? 'bg-rose-500/12 text-rose-900 dark:text-rose-200'
                              : row.status === 'newline_diff' || row.status === 'empty_txt'
                                ? 'bg-amber-500/10 text-amber-900 dark:text-amber-200'
                                : 'text-slate-700 dark:text-slate-200'
                          }
                        >
                          <td className="px-2.5 py-1.5 font-mono text-slate-400">{row.lineNumber}</td>
                          <td className="truncate px-2.5 py-1.5 font-medium">{row.speaker}</td>
                          <td className="break-all px-2.5 py-1.5 font-mono text-[11px]">{row.jpText}</td>
                          <td className="break-all px-2.5 py-1.5 font-mono text-[11px] font-medium">
                            {row.importedTrans || <span className="italic opacity-45">(空)</span>}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <span className="text-[10px] font-medium">{row.note}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Right Collapsible Usage Guide */}
          {showGuide && (
            <aside className="ag-glass w-full shrink-0 space-y-3 rounded-2xl p-4 text-xs text-slate-600 dark:text-slate-300 lg:w-72">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Sparkles className="h-4 w-4 text-sky-500" />
                TXT 一键导入使用说明
              </div>
              <ol className="list-decimal space-y-2.5 pl-4 leading-relaxed">
                <li>
                  <strong className="text-slate-800 dark:text-slate-100">逐行严格对应</strong>：TXT 中每 1 个物理行依次填入目标 CSV 的 1 行 <code className="rounded bg-black/5 px-1 dark:bg-white/10">trans</code>（已自动排除末尾 <code className="rounded bg-black/5 px-1 dark:bg-white/10">info</code> 与 <code className="rounded bg-black/5 px-1 dark:bg-white/10">译者</code> 元数据行）。
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-100">句内换行请写 \n</strong>：同一对话框内的折行，请直接在 TXT 同一行内输入两个字符 <code className="rounded bg-sky-500/15 px-1 font-mono text-sky-700 dark:text-sky-300">\n</code>，例如：
                  <div className="mt-1 rounded-lg bg-black/5 p-2 font-mono text-[11px] dark:bg-white/5">
                    早上好，制作人！\n今天也一起加油吧～
                  </div>
                  不要按回车拆成两行，否则会导致后续行全部错位。
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-100">选项与纯符号行</strong>：遇到 <code className="rounded bg-black/5 px-1 dark:bg-white/10">[选项]</code> 或日文原句为 <code className="rounded bg-black/5 px-1 dark:bg-white/10">……</code> 的行，在 TXT 中同样需占一行对应。
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-100">自动标点统一</strong>：默认会将半角 <code className="rounded bg-black/5 px-1 dark:bg-white/10">...</code>/<code className="rounded bg-black/5 px-1 dark:bg-white/10">~</code>/<code className="rounded bg-black/5 px-1 dark:bg-white/10">『』</code>/<code className="rounded bg-black/5 px-1 dark:bg-white/10">,</code> 自动规范为中文全角 <code className="rounded bg-black/5 px-1 dark:bg-white/10">……</code>/<code className="rounded bg-black/5 px-1 dark:bg-white/10">～</code>/<code className="rounded bg-black/5 px-1 dark:bg-white/10">“”</code>/<code className="rounded bg-black/5 px-1 dark:bg-white/10">，</code>，并实时检查与日文原文的换行数差异。
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-100">未对齐排查</strong>：若提示行数不符，可在对照表看到具体多出或缺少的行号，直接在左侧编辑框增删修正即可即时重新对齐。
                </li>
              </ol>
            </aside>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/60 px-6 py-4 dark:border-white/10">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            输出严格遵循 UTF-8（无 BOM）+ LF 标准格式
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!result || !result.aligned}
              onClick={() => {
                if (!result) return;
                onOpenPreview({
                  title: selectedStory
                    ? `${selectedStory.cardOrEventName} #${selectedStory.part}`
                    : templateFilename || 'TXT 导入预览',
                  initialCsv: {
                    name: templateFilename || 'imported.csv',
                    content: result.outputCsv,
                    sourceLabel: 'TXT 导入实时试看',
                    story: selectedStory,
                  },
                });
              }}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-40 dark:text-emerald-300"
            >
              <Eye className="h-3.5 w-3.5" />
              模拟预览
            </button>
            <button
              type="button"
              disabled={!result || !result.aligned}
              onClick={handleExportCsv}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-white/75 disabled:cursor-not-allowed disabled:opacity-40 dark:text-white dark:hover:bg-white/15"
            >
              <Download className="h-3.5 w-3.5 text-sky-500" />
              导出标准 CSV
            </button>
            <button
              type="button"
              disabled={!result || !result.aligned}
              onClick={handleSendUpload}
              className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              直接送入上传器留名提交
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
