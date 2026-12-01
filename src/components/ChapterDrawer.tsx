import { useState } from 'react';
import { Calendar, Download, FileArchive, FileText, Loader2, Upload, X } from 'lucide-react';
import {
  exportChapterTemplatesZip,
  fetchRawTemplateCsv,
  triggerFileDownload,
} from '../lib/data-service';
import type {
  AppSettings,
  AuthSession,
  CatalogChapterGroup,
  CatalogStoryEntry,
} from '../types/catalog';
import { OwnershipBadge, StatusBadge } from './StatusBadge';

interface ChapterDrawerProps {
  chapter: CatalogChapterGroup | null;
  stories: CatalogStoryEntry[];
  settings: AppSettings;
  session: AuthSession | null;
  onClose: () => void;
  onOpenUpload: (targetStories: CatalogStoryEntry[], contextTitle: string) => void;
  onToast: (msg: string) => void;
}

export function ChapterDrawer({
  chapter,
  stories,
  settings,
  session,
  onClose,
  onOpenUpload,
  onToast,
}: ChapterDrawerProps) {
  const [includeAiDraft, setIncludeAiDraft] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [singleBusyId, setSingleBusyId] = useState<string | null>(null);

  if (!chapter) return null;

  const sortedStories = [...stories].sort((a, b) => a.part.localeCompare(b.part) || a.storyId.localeCompare(b.storyId));

  const handleExportZip = async () => {
    setZipBusy(true);
    try {
      const res = await exportChapterTemplatesZip(chapter, sortedStories, settings, {
        translatorName: session?.translatorDisplayName ?? '',
        includeAiDraft,
      });
      onToast(`已导出 ${res.zipName}（共 ${res.exportedCount} 话标准原文模板）`);
    } catch (e) {
      onToast(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setZipBusy(false);
    }
  };

  const handleExportSingle = async (story: CatalogStoryEntry) => {
    setSingleBusyId(story.storyId);
    try {
      const { filename, content } = await fetchRawTemplateCsv(story, settings, {
        translatorName: session?.translatorDisplayName ?? '',
        includeAiDraft,
      });
      triggerFileDownload(new Blob([content], { type: 'text/csv;charset=utf-8' }), filename);
      onToast(`已导出单话原文：${filename}`);
    } catch (e) {
      onToast(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSingleBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/35 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        {/* Drawer Header */}
        <div className="border-b border-slate-100 px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                  {chapter.typeLabel}
                </span>
                {chapter.charNameZh && (
                  <span className="font-medium text-slate-700">{chapter.charNameZh}</span>
                )}
                {chapter.releaseDate && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    {chapter.releaseDate}
                  </span>
                )}
              </div>
              <h2 className="truncate text-lg font-bold text-slate-900">{chapter.title}</h2>
              <p className="mt-1 text-xs text-slate-500">
                共 {chapter.totalStories} 话 · 人工全译 {chapter.humanFullCount} · 仅 AI 待补翻{' '}
                <span className="font-semibold text-violet-700">{chapter.aiOnlyCount}</span> · 未译{' '}
                {chapter.untranslatedCount}
              </p>
            </div>
            <button
              onClick={onClose}
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Batch Action Strip */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3">
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeAiDraft}
                onChange={(e) => setIncludeAiDraft(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600"
              />
              导出时附带 AI 参考译文（默认仅导出空白原文）
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={zipBusy}
                onClick={() => void handleExportZip()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-50"
              >
                {zipBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileArchive className="h-3.5 w-3.5 text-sky-600" />}
                一键导出整卡原文 (.zip)
              </button>
              <button
                type="button"
                onClick={() => onOpenUpload(sortedStories, chapter.title)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-sky-700"
              >
                <Upload className="h-3.5 w-3.5" />
                提交本卡译文
              </button>
            </div>
          </div>
        </div>

        {/* Episode List */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-6">
          {sortedStories.map((story) => (
            <div
              key={story.infoPath}
              className="rounded-xl border border-slate-200/80 bg-white p-4 transition hover:border-sky-300/80 hover:shadow-xs"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                      #{story.part}
                    </span>
                    <span className="truncate text-sm font-semibold text-slate-900">
                      {story.title}
                    </span>
                    {story.titleZh && story.titleZh !== story.title && (
                      <span className="text-xs text-slate-500">({story.titleZh})</span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StatusBadge status={story.status} coveragePct={story.coveragePct} />
                    <OwnershipBadge story={story} currentUserId={session?.user.id ?? null} />
                    <span className="font-mono text-[11px] text-slate-400">ID: {story.storyId}</span>
                    <span className="text-[11px] text-slate-400">
                      {story.translatedLines}/{story.totalLines} 句
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span>
                      当前译者：<strong className="font-medium text-slate-700">{story.translator || '暂无'}</strong>
                    </span>
                  </div>
                  <div className="mt-1.5 truncate font-mono text-[11px] text-slate-400" title={story.suggestedPath}>
                    规范路径：{story.dataRelPath ?? story.suggestedPath}
                  </div>
                </div>

                <div className="flex shrink-0 flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={!story.hasTemplate || singleBusyId === story.storyId}
                    onClick={() => void handleExportSingle(story)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    title={story.hasTemplate ? '下载标准未译原文 CSV' : '仓库暂无该话原始脚本模板'}
                  >
                    {singleBusyId === story.storyId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-sky-600" />
                    )}
                    导出原文
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenUpload([story], `${chapter.title} #${story.part}`)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    上传单话
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
