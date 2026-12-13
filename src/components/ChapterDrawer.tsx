import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  BookmarkX,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  Hash,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  canClaimStory,
  canManageClaim,
  claimStoryOnGitHub,
  formatRemainingClaimDays,
  releaseStoryClaimOnGitHub,
  renewStoryClaimOnGitHub,
} from '../lib/claims-service';
import {
  exportChapterTemplatesZip,
  fetchRawTemplateCsv,
  getCardAssetUrl,
  triggerFileDownload,
} from '../lib/data-service';
import {
  canRetractStory,
  retractTranslationFromGitHub,
  type SubmissionResult,
  type SubmitProgressEvent,
} from '../lib/github-submit';
import { evaluateVideoExportPermission } from '../lib/offline-video-exporter';
import { findRelatedChapters } from '../lib/related-chapters';
import type {
  AppSettings,
  AuthSession,
  CatalogChapterGroup,
  CatalogStoryEntry,
  StoryClaimRecord,
} from '../types/catalog';
import { OwnershipBadge, StatusBadge } from './StatusBadge';
import type { StoryPreviewLaunchPayload } from './StoryPreviewModal';
import { WhisperVoiceSection } from './WhisperVoiceSection';

interface ChapterDrawerProps {
  chapter: CatalogChapterGroup | null;
  stories: CatalogStoryEntry[];
  allChapters?: readonly CatalogChapterGroup[];
  storiesByChapter?: ReadonlyMap<string, readonly CatalogStoryEntry[]>;
  settings: AppSettings;
  session: AuthSession | null;
  isAdmin?: boolean;
  claimsMap?: Map<string, StoryClaimRecord>;
  onRequestLogin?: () => void;
  onClaimUpdated?: (infoPath: string, nextClaim: StoryClaimRecord | null) => void;
  onClose: () => void;
  onOpenUpload: (targetStories: CatalogStoryEntry[], contextTitle: string) => void;
  onOpenTxtImport: (story: CatalogStoryEntry) => void;
  onOpenPreview: (payload: StoryPreviewLaunchPayload) => void;
  onOpenBatchVideoExport?: (chapter: CatalogChapterGroup, stories: CatalogStoryEntry[]) => void;
  onRetractedRefresh?: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function ChapterDrawer({
  chapter,
  stories,
  allChapters = [],
  storiesByChapter,
  settings,
  session,
  isAdmin = false,
  claimsMap,
  onRequestLogin,
  onClaimUpdated,
  onClose,
  onOpenUpload,
  onOpenTxtImport,
  onOpenPreview,
  onOpenBatchVideoExport,
  onRetractedRefresh,
  onToast,
}: ChapterDrawerProps) {
  const [includeAiDraft, setIncludeAiDraft] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [singleBusyId, setSingleBusyId] = useState<string | null>(null);
  const [showFesArt, setShowFesArt] = useState(false);
  const [artFailed, setArtFailed] = useState(false);
  const [whisperTrackCount, setWhisperTrackCount] = useState(0);

  // Self-retraction confirmation modal state
  const [retractTarget, setRetractTarget] = useState<CatalogStoryEntry | null>(null);
  const [retractBusy, setRetractBusy] = useState(false);
  const [retractProgress, setRetractProgress] = useState<SubmitProgressEvent | null>(null);
  const [retractError, setRetractError] = useState('');
  const [retractResult, setRetractResult] = useState<SubmissionResult | null>(null);
  const [claimBusyInfo, setClaimBusyInfo] = useState<string | null>(null);

  useEffect(() => {
    setShowFesArt(false);
    setArtFailed(false);
    setWhisperTrackCount(0);
    setRetractTarget(null);
    setRetractBusy(false);
    setRetractProgress(null);
    setRetractError('');
    setRetractResult(null);
  }, [chapter?.chapterKey]);

  const batchExportSummary = useMemo(() => {
    if (!chapter) return { eligibleCount: 0, relatedCount: 0, reason: '' };
    const ownEligible = stories.filter(
      (s) => evaluateVideoExportPermission({ story: s, session, isAdmin }).allowed,
    ).length;
    const relatedMatches =
      storiesByChapter && allChapters.length > 0
        ? findRelatedChapters(chapter, allChapters, storiesByChapter, 12)
        : [];
    let relatedEligible = 0;
    for (const m of relatedMatches) {
      const eps = storiesByChapter?.get(m.chapter.chapterKey) ?? [];
      relatedEligible += eps.filter(
        (s) => evaluateVideoExportPermission({ story: s, session, isAdmin }).allowed,
      ).length;
    }
    const eligibleCount = ownEligible + relatedEligible;
    let reason = '';
    if (eligibleCount === 0) {
      if (!session) {
        reason = '请先登录 GitHub：批量视频导出仅限人工译文上传者本人或管理员使用';
      } else if (stories.some((s) => s.status === 'ai_only' || s.ownershipSource === 'ai')) {
        reason = '本卡暂无可导出的人工译文（AI 翻译剧情暂不支持视频导出，且非本人译文不可导出）';
      } else {
        reason = '本卡及关联卡暂无你可导出的人工译文（仅限译文上传者本人或管理员使用）';
      }
    }
    return { eligibleCount, relatedCount: relatedMatches.length, reason };
  }, [chapter, stories, allChapters, storiesByChapter, session, isAdmin]);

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

  const handleClaimStory = async (story: CatalogStoryEntry) => {
    if (!session) {
      onRequestLogin?.();
      onToast('请先登录 GitHub 后再认领单话');
      return;
    }
    setClaimBusyInfo(story.infoPath);
    try {
      const created = await claimStoryOnGitHub({ story, session, settings });
      onClaimUpdated?.(story.infoPath, created);
      onToast(`已认领 #${story.part}（有效期 14 天，至 ${created.expiresAt.slice(0, 10)}）`);
    } catch (e) {
      onToast(`认领失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClaimBusyInfo(null);
    }
  };

  const handleRenewClaim = async (claim: StoryClaimRecord) => {
    if (!session) return;
    setClaimBusyInfo(claim.infoPath);
    try {
      const renewed = await renewStoryClaimOnGitHub({ claim, session, settings });
      onClaimUpdated?.(claim.infoPath, renewed);
      onToast(`已续期 14 天（新到期日：${renewed.expiresAt.slice(0, 10)}）`);
    } catch (e) {
      onToast(`续期失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClaimBusyInfo(null);
    }
  };

  const handleReleaseClaim = async (claim: StoryClaimRecord) => {
    if (!session) return;
    const isOwn = claim.claimerGithubId === session.user.id;
    const ok = window.confirm(
      isOwn
        ? `确定取消认领「${claim.title}」吗？取消后其他译者可接力认领。`
        : `确定以管理员身份释放「${claim.claimerDisplayName}」对「${claim.title}」的认领吗？`,
    );
    if (!ok) return;
    setClaimBusyInfo(claim.infoPath);
    try {
      await releaseStoryClaimOnGitHub({
        claim,
        session,
        settings,
        reason: isOwn
          ? `由认领译者 @${session.user.login} 主动取消认领。`
          : `由管理员 @${session.user.login} 释放认领。`,
      });
      onClaimUpdated?.(claim.infoPath, null);
      onToast('已取消认领，该话现可供其他译者认领');
    } catch (e) {
      onToast(`取消认领失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClaimBusyInfo(null);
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
              {sortedStories.length > 0 && onOpenBatchVideoExport && (
                <button
                  type="button"
                  onClick={() => onOpenBatchVideoExport(chapter, sortedStories)}
                  className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-400/45 px-3.5 py-2 text-xs font-semibold text-fuchsia-700 transition hover:bg-fuchsia-500/15 dark:text-fuchsia-300"
                  title={
                    batchExportSummary.eligibleCount > 0
                      ? `批量离线直出本卡小节及同期关联卡视频 / ASS 字幕（其中 ${batchExportSummary.eligibleCount} 话可导出中文译文，全部小节均支持日文原版直出${batchExportSummary.relatedCount > 0 ? `，含 ${batchExportSummary.relatedCount} 张关联卡/章节` : ''}）`
                      : `批量离线直出本卡小节及同期关联卡日文原版视频（${batchExportSummary.reason}）`
                  }
                >
                  <Layers className="h-3.5 w-3.5" />
                  批量导视频
                  {batchExportSummary.eligibleCount > 0 && (
                    <span className="rounded-md bg-fuchsia-500/15 px-1.5 py-0.5 font-mono text-[10px]">
                      {batchExportSummary.eligibleCount}
                    </span>
                  )}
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
          <WhisperVoiceSection
            chapter={chapter}
            settings={settings}
            onTracksLoaded={setWhisperTrackCount}
            onToast={onToast}
          />
          {sortedStories.length === 0 && (
            <div className="ag-glass rounded-2xl p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {whisperTrackCount > 0
                  ? '该卡为耳语语音专属 S 卡（无额外文字卡面剧情，可直接播放上方耳语音频）'
                  : '该卡片目前为占位记录（sc-viewer 暂未收录剧情脚本或游戏内无卡面剧情）'}
              </p>
              <p className="mt-1.5 leading-relaxed">
                {whisperTrackCount > 0
                  ? '如需补充或更新耳语音频，可在游戏内通过 ShinyColors-zh「一键直采」进度窗的定向采耳语功能上传至自有 R2。'
                  : '每日北京时间 11:30 系统会自动复查同步；若你已在游戏内通过 ShinyColors-zh 脚本导出了该卡剧情 CSV，也可直接点击上方「提交本卡译文」上传。'}
              </p>
            </div>
          )}
          {sortedStories.map((story) => {
            const activeClaim = claimsMap?.get(story.infoPath) ?? null;
            const isOwnClaim = Boolean(
              activeClaim && session && activeClaim.claimerGithubId === session.user.id,
            );
            const canClaim = canClaimStory(story, activeClaim, session?.user.id ?? null);
            const canManage = canManageClaim(activeClaim, session?.user.id ?? null, isAdmin);
            const claimBusy = claimBusyInfo === story.infoPath;
            return (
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
                  {activeClaim && (
                    <div
                      className={`mt-2 flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] ${
                        isOwnClaim
                          ? 'border-sky-400/40 bg-sky-500/10 text-sky-800 dark:text-sky-200'
                          : 'border-amber-400/45 bg-amber-500/12 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 font-semibold">
                        {isOwnClaim ? (
                          <BookmarkCheck className="h-3.5 w-3.5 text-sky-500" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 text-amber-500" />
                        )}
                        {isOwnClaim
                          ? '你已认领本话翻译中'
                          : `译者「${activeClaim.claimerDisplayName}」翻译中`}
                      </span>
                      <span className="font-mono text-[10px] opacity-80">
                        {formatRemainingClaimDays(activeClaim.expiresAt)} · 至{' '}
                        {activeClaim.expiresAt.slice(0, 10)}
                      </span>
                      <a
                        href={activeClaim.issueUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 font-semibold underline hover:opacity-80"
                      >
                        #{activeClaim.issueNumber}
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    </div>
                  )}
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
                  {canClaim && (
                    <button
                      type="button"
                      disabled={claimBusy}
                      onClick={() => void handleClaimStory(story)}
                      className="ag-glass-pill inline-flex items-center justify-center gap-1 rounded-xl border border-amber-400/45 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-500/15 disabled:opacity-45 dark:text-amber-200"
                      title="认领此话（有效期 14 天，提醒其他译者防撞车）"
                    >
                      {claimBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <BookmarkPlus className="h-3.5 w-3.5" />
                      )}
                      认领此话
                    </button>
                  )}
                  {activeClaim && canManage && session && (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={claimBusy}
                        onClick={() => void handleRenewClaim(activeClaim)}
                        className="ag-glass-pill inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-sky-400/40 px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-500/15 disabled:opacity-45 dark:text-sky-300"
                        title="将本话认领有效期重置为未来 14 天"
                      >
                        <RefreshCw className="h-3 w-3" />
                        续期
                      </button>
                      <button
                        type="button"
                        disabled={claimBusy}
                        onClick={() => void handleReleaseClaim(activeClaim)}
                        className="ag-glass-pill inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300/60 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-45 dark:border-white/15 dark:text-slate-300"
                        title="取消认领并释放给其他译者"
                      >
                        <BookmarkX className="h-3 w-3" />
                        释放
                      </button>
                    </div>
                  )}
                  {canRetractStory(story, session?.user.id ?? null, isAdmin) && (
                    <button
                      type="button"
                      onClick={() => {
                        setRetractTarget(story);
                        setRetractError('');
                        setRetractResult(null);
                        setRetractProgress(null);
                      }}
                      className="ag-glass-pill inline-flex items-center justify-center gap-1 rounded-xl border border-rose-400/40 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/15 dark:text-rose-300"
                      title="撤回并删除你上传的该话译文 CSV"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      撤回译文
                    </button>
                  )}
                </div>
              </div>
            </div>
            );
          })}
        </div>
      </div>

      {/* Retract Confirmation Modal */}
      {retractTarget && session && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!retractBusy) setRetractTarget(null);
          }}
        >
          <div
            className="ag-glass-strong w-full max-w-md space-y-4 rounded-3xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-base font-bold">确认撤回已上传译文</h3>
              </div>
              <button
                type="button"
                disabled={retractBusy}
                onClick={() => setRetractTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-black/5 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5 rounded-2xl bg-rose-500/8 p-3.5 text-xs text-slate-700 dark:text-slate-200">
              <div className="font-bold text-slate-900 dark:text-white">
                #{retractTarget.part} {retractTarget.title}
              </div>
              <div className="break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {retractTarget.dataRelPath}
              </div>
              <div>
                当前署名：<strong>{retractTarget.translator || '无'}</strong>
                {isAdmin && retractTarget.ownerGithubId !== session.user.id
                  ? '（将以管理员维护权限执行删除）'
                  : '（本人上传译文）'}
              </div>
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              撤回后会通过云端安全门禁删除主库中的该话译文 CSV 并清除归属记录（若该话存在 AI 参考稿则自动回退为 AI 参考，否则恢复为未译）。云端门禁会独立校验本人身份，绝不会影响他人译文。
            </p>

            {retractBusy && retractProgress && (
              <div className="flex items-center gap-2.5 rounded-xl bg-sky-500/10 px-3.5 py-2.5 text-xs font-medium text-sky-900 dark:text-sky-200">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-500" />
                <span>{retractProgress.message}</span>
              </div>
            )}

            {retractError && (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                撤回失败：{retractError}
              </div>
            )}

            {retractResult && (
              <div
                className={`rounded-2xl border p-3 text-xs ${
                  retractResult.state === 'merged'
                    ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                    : retractResult.state === 'rejected'
                      ? 'border-rose-400/40 bg-rose-500/10 text-rose-900 dark:text-rose-200'
                      : 'border-sky-400/40 bg-sky-500/10 text-sky-900 dark:text-sky-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold">
                    <CheckCircle2 className="h-4 w-4" />
                    {retractResult.state === 'merged'
                      ? `PR #${retractResult.prNumber} 已撤回并刷新索引！`
                      : retractResult.state === 'rejected'
                        ? `PR #${retractResult.prNumber} 未通过门禁校验`
                        : `撤回 PR #${retractResult.prNumber} 已创建，云端处理中`}
                  </span>
                  <a
                    href={retractResult.prUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold underline"
                  >
                    查看 PR
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={retractBusy}
                onClick={() => setRetractTarget(null)}
                className="ag-glass-pill rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-white/80 disabled:opacity-40 dark:text-slate-300"
              >
                {retractResult ? '关闭' : '取消'}
              </button>
              {!retractResult && (
                <button
                  type="button"
                  disabled={retractBusy}
                  onClick={async () => {
                    setRetractBusy(true);
                    setRetractError('');
                    try {
                      const res = await retractTranslationFromGitHub({
                        story: retractTarget,
                        session,
                        settings,
                        isAdmin,
                        onProgress: setRetractProgress,
                      });
                      setRetractResult(res);
                      if (res.state === 'merged') {
                        onToast(`已成功撤回 #${retractTarget.part} 译文，正在刷新目录...`);
                        await onRetractedRefresh?.();
                      }
                    } catch (err) {
                      setRetractError(err instanceof Error ? err.message : String(err));
                    } finally {
                      setRetractBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-rose-700 disabled:opacity-50"
                >
                  {retractBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  确认撤回删除
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
