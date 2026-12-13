import { useEffect, useState } from 'react';
import {
  Calendar,
  Download,
  Eye,
  FileArchive,
  FileText,
  Hash,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  exportChapterTemplatesZip,
  fetchRawTemplateCsv,
  getCardAssetUrl,
  triggerFileDownload,
} from '../lib/data-service';
import type {
  AppSettings,
  AuthSession,
  CatalogChapterGroup,
  CatalogStoryEntry,
} from '../types/catalog';
import { OwnershipBadge, StatusBadge } from './StatusBadge';
import type { StoryPreviewLaunchPayload } from './StoryPreviewModal';

interface ChapterDrawerProps {
  chapter: CatalogChapterGroup | null;
  stories: CatalogStoryEntry[];
  settings: AppSettings;
  session: AuthSession | null;
  onClose: () => void;
  onOpenUpload: (targetStories: CatalogStoryEntry[], contextTitle: string) => void;
  onOpenTxtImport: (story: CatalogStoryEntry) => void;
  onOpenPreview: (payload: StoryPreviewLaunchPayload) => void;
  onToast: (msg: string) => void;
}

export function ChapterDrawer({
  chapter,
  stories,
  settings,
  session,
  onClose,
  onOpenUpload,
  onOpenTxtImport,
  onOpenPreview,
  onToast,
}: ChapterDrawerProps) {
  const [includeAiDraft, setIncludeAiDraft] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [singleBusyId, setSingleBusyId] = useState<string | null>(null);
  const [showFesArt, setShowFesArt] = useState(false);
  const [artFailed, setArtFailed] = useState(false);

  useEffect(() => {
    setShowFesArt(false);
    setArtFailed(false);
  }, [chapter?.chapterKey]);

  if (!chapter) return null;

  const sortedStories = [...stories].sort(
    (a, b) => a.part.localeCompare(b.part) || a.storyId.localeCompare(b.storyId),
  );

  const activeArtPath = showFesArt && chapter.fesArtPath ? chapter.fesArtPath : chapter.cardArtPath;
  const activeArtUrl = getCardAssetUrl(activeArtPath, settings);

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
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/45 backdrop-blur-sm">
      <div className="ag-glass-strong flex h-full w-full max-w-2xl flex-col shadow-2xl">
        {/* HD Card Artwork Hero Banner (from sc-viewer.top) */}
        {activeArtUrl && !artFailed && (
          <div className="relative h-48 w-full shrink-0 overflow-hidden bg-slate-900 sm:h-56">
            <img
              src={activeArtUrl}
              alt={chapter.title}
              className="h-full w-full object-cover object-center transition duration-500"
              onError={() => setArtFailed(true)}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/20 to-transparent" />
            <button
              onClick={onClose}
              className="absolute right-4 top-4 rounded-xl bg-black/45 p-2 text-white backdrop-blur-md transition hover:bg-black/65"
            >
              <X className="h-5 w-5" />
            </button>
            {chapter.fesArtPath && (
              <div className="absolute left-4 top-4 flex items-center gap-1 rounded-xl bg-black/45 p-1 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => setShowFesArt(false)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    !showFesArt ? 'bg-white text-slate-900' : 'text-white/80 hover:text-white'
                  }`}
                >
                  <ImageIcon className="h-3 w-3" />
                  普通卡面
                </button>
                <button
                  type="button"
                  onClick={() => setShowFesArt(true)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    showFesArt ? 'bg-white text-slate-900' : 'text-white/80 hover:text-white'
                  }`}
                >
                  <Sparkles className="h-3 w-3 text-amber-500" />
                  Fes 觉醒
                </button>
              </div>
            )}
            <div className="absolute bottom-3.5 left-6 right-6 text-white">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-white/80">
                <span className="rounded-md bg-white/15 px-2 py-0.5 font-medium backdrop-blur">
                  {chapter.typeLabel}
                </span>
                {chapter.cardCode && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-black/40 px-2 py-0.5 font-mono text-[11px]">
                    <Hash className="h-3 w-3" />
                    {chapter.cardCode}
                  </span>
                )}
                {chapter.charNameJp && <span className="font-semibold">{chapter.charNameJp}</span>}
                {chapter.releaseDate && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    {chapter.releaseDate}
                  </span>
                )}
              </div>
              <h2 className="truncate text-lg font-bold drop-shadow">{chapter.title}</h2>
            </div>
          </div>
        )}

        {/* Drawer Header (when no artwork, or stats + action bar) */}
        <div className="border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          {(!activeArtUrl || artFailed) && (
            <div className="mb-3 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="ag-glass-pill rounded-md px-2 py-0.5 font-medium text-slate-700 dark:text-slate-200">
                    {chapter.typeLabel}
                  </span>
                  {chapter.cardCode && (
                    <span className="ag-glass-pill inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-mono text-[11px] text-sky-700 dark:text-sky-300">
                      <Hash className="h-3 w-3" />
                      {chapter.cardCode}
                    </span>
                  )}
                  {chapter.charNameJp && (
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {chapter.charNameJp}
                    </span>
                  )}
                  {chapter.releaseDate && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" />
                      {chapter.releaseDate}
                    </span>
                  )}
                </div>
                <h2 className="truncate text-lg font-bold text-slate-900 dark:text-white">
                  {chapter.title}
                </h2>
              </div>
              <button
                onClick={onClose}
                className="rounded-xl p-2 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400">
            共 {chapter.totalStories} 话 · 人工全译 {chapter.humanFullCount} · 仅 AI 待补翻{' '}
            <span className="font-semibold text-violet-600 dark:text-violet-300">{chapter.aiOnlyCount}</span> · 未译{' '}
            {chapter.untranslatedCount}
          </p>

          {/* Batch Action Strip */}
          <div className="ag-glass mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={includeAiDraft}
                onChange={(e) => setIncludeAiDraft(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-500"
              />
              导出时附带 AI 参考译文（默认仅导出空白原文）
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {sortedStories.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenPreview({
                      title: chapter.title,
                      stories: sortedStories,
                      initialStoryId: sortedStories[0].storyId,
                      chapterArtUrl: activeArtUrl,
                    })
                  }
                  className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                  title="无需游戏内拥有该卡，直接模拟游戏对话框逐句预览验收"
                >
                  <Eye className="h-3.5 w-3.5" />
                  整卡预览
                </button>
              )}
              <button
                type="button"
                disabled={zipBusy}
                onClick={() => void handleExportZip()}
                className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-white/75 disabled:opacity-50 dark:text-slate-100 dark:hover:bg-white/15"
              >
                {zipBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileArchive className="h-3.5 w-3.5 text-sky-500" />
                )}
                整卡原文 (.zip)
              </button>
              <button
                type="button"
                onClick={() => onOpenUpload(sortedStories, chapter.title)}
                className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white"
              >
                <Upload className="h-3.5 w-3.5" />
                提交本卡译文
              </button>
            </div>
          </div>
        </div>

        {/* Episode List */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
          {sortedStories.length === 0 && (
            <div className="ag-glass rounded-2xl p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                该卡片目前为占位记录（sc-viewer 暂未收录剧情脚本或游戏内无卡面剧情）
              </p>
              <p className="mt-1.5 leading-relaxed">
                每日北京时间 11:30 系统会自动复查同步；若你已在游戏内通过 ShinyColors-zh 脚本导出了该卡剧情 CSV，也可直接点击上方「提交本卡译文」上传。
              </p>
            </div>
          )}
          {sortedStories.map((story) => (
            <div
              key={story.infoPath}
              className="ag-glass-card rounded-2xl p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white dark:bg-white/15">
                      #{story.part}
                    </span>
                    <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {story.title}
                    </span>
                    {story.titleZh && story.titleZh !== story.title && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">({story.titleZh})</span>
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
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      当前译者：
                      <strong className="font-medium text-slate-800 dark:text-slate-200">
                        {story.translator || '暂无'}
                      </strong>
                    </span>
                  </div>
                  <div
                    className="mt-1.5 truncate font-mono text-[11px] text-slate-400"
                    title={story.suggestedPath}
                  >
                    规范路径：{story.dataRelPath ?? story.suggestedPath}
                  </div>
                </div>

                <div className="flex shrink-0 flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenPreview({
                        title: `${chapter.title} #${story.part}`,
                        stories: sortedStories,
                        initialStoryId: story.storyId,
                        chapterArtUrl: activeArtUrl,
                      })
                    }
                    className="ag-glass-pill inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-400/35 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                    title="模拟 16:9 游戏对话框预览最新译文、实时编辑或逐句汉化"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    预览 / 汉化
                  </button>
                  <button
                    type="button"
                    disabled={!story.hasTemplate || singleBusyId === story.storyId}
                    onClick={() => void handleExportSingle(story)}
                    className="ag-glass-pill inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-white/75 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-white/15"
                    title={story.hasTemplate ? '下载标准未译原文 CSV' : '仓库暂无该话原始脚本模板'}
                  >
                    {singleBusyId === story.storyId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-sky-500" />
                    )}
                    导出原文
                  </button>
                  <button
                    type="button"
                    disabled={!story.hasTemplate}
                    onClick={() => onOpenTxtImport(story)}
                    className="ag-glass-pill inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-500/15 disabled:opacity-40 dark:text-violet-300"
                    title="将纯文本 TXT 一键导入该话 CSV 的 trans 列"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    TXT 导入
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenUpload([story], `${chapter.title} #${story.part}`)}
                    className="ag-accent-btn inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-white"
                  >
                    <Upload className="h-3.5 w-3.5" />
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
