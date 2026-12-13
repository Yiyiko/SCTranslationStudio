import { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileArchive,
  FileCode2,
  Film,
  FolderOpen,
  Layers,
  Loader2,
  Sparkles,
  Subtitles,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import type { AssSubtitleMode } from '../lib/ass-subtitle';
import { fetchStoryCsvForPreview, triggerFileDownload } from '../lib/data-service';
import {
  checkWebCodecsVideoSupport,
  runOfflineScenarioExport,
  sanitizeExportFilename,
  VIDEO_EXPORT_PRESETS,
  type OfflineExportProgress,
  type VideoExportPresetKey,
  type VideoExportTargetMode,
  type VideoStageLanguage,
} from '../lib/offline-video-exporter';
import {
  buildBatchExportChapterGroup,
  findRelatedChapters,
  type BatchExportChapterGroup,
  type BatchExportEpisodeItem,
} from '../lib/related-chapters';
import { createEditableStory } from '../lib/story-editor';
import type {
  AppSettings,
  AuthSession,
  CatalogChapterGroup,
  CatalogStoryEntry,
} from '../types/catalog';

interface BatchVideoExportModalProps {
  open: boolean;
  anchorChapter: CatalogChapterGroup | null;
  anchorStories: readonly CatalogStoryEntry[];
  allChapters: readonly CatalogChapterGroup[];
  storiesByChapter: ReadonlyMap<string, readonly CatalogStoryEntry[]>;
  settings: AppSettings;
  session: AuthSession | null;
  isAdmin: boolean;
  ownerFeatureEnabled: boolean;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type QueueItemStatus = 'pending' | 'running' | 'done' | 'error' | 'cancelled';

interface BatchCompletedRecord {
  infoPath: string;
  label: string;
  status: QueueItemStatus;
  durationSec?: number;
  mp4SizeBytes?: number;
  mp4Filename?: string | null;
  mp4Blob?: Blob | null;
  assFilename?: string | null;
  assContent?: string | null;
  assEventCount?: number;
  wavFilename?: string | null;
  wavBlob?: Blob | null;
  savedToDir?: boolean;
  error?: string;
}

interface FsWritableStreamLike {
  write: (data: Blob | string) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandleLike {
  createWritable: () => Promise<FsWritableStreamLike>;
}

interface FsDirectoryHandleLike {
  name: string;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandleLike>;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function writeFileToDirectory(
  dir: FsDirectoryHandleLike,
  filename: string,
  data: Blob | string,
): Promise<void> {
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  try {
    await writable.write(data);
  } finally {
    await writable.close();
  }
}

export function BatchVideoExportModal({
  open,
  anchorChapter,
  anchorStories,
  allChapters,
  storiesByChapter,
  settings,
  session,
  isAdmin,
  ownerFeatureEnabled,
  onClose,
  onToast,
}: BatchVideoExportModalProps) {
  const caps = useMemo(() => checkWebCodecsVideoSupport(), []);
  const supportsDirPicker = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
        'function',
    [],
  );

  const [targetMode, setTargetMode] = useState<VideoExportTargetMode>(
    caps.video ? 'mp4_and_ass' : 'ass_only',
  );
  const [presetKey, setPresetKey] = useState<VideoExportPresetKey>('1080p60');
  const [stageLanguage, setStageLanguage] = useState<VideoStageLanguage>('cn');
  const [hideDialogueBox, setHideDialogueBox] = useState(false);
  const [subtitleMode, setSubtitleMode] = useState<AssSubtitleMode>('zh');
  const [useCharacterColors, setUseCharacterColors] = useState(true);
  const [autoDownload, setAutoDownload] = useState(true);
  const [outputDir, setOutputDir] = useState<FsDirectoryHandleLike | null>(null);

  const [selectedInfoPaths, setSelectedInfoPaths] = useState<Set<string>>(new Set());
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [totalQueue, setTotalQueue] = useState(0);
  const [currentLabel, setCurrentLabel] = useState('');
  const [currentProgress, setCurrentProgress] = useState<OfflineExportProgress | null>(null);
  const [records, setRecords] = useState<Map<string, BatchCompletedRecord>>(new Map());
  const abortRef = useRef<AbortController | null>(null);

  const groups: BatchExportChapterGroup[] = useMemo(() => {
    if (!anchorChapter) return [];
    const anchorGroup = buildBatchExportChapterGroup({
      chapter: anchorChapter,
      stories: anchorStories,
      relationLabel: '当前卡片 / 章节',
      isAnchor: true,
      session,
      isAdmin,
      ownerFeatureEnabled,
    });
    const related = findRelatedChapters(anchorChapter, allChapters, storiesByChapter, 12).map(
      (m) =>
        buildBatchExportChapterGroup({
          chapter: m.chapter,
          stories: storiesByChapter.get(m.chapter.chapterKey) ?? [],
          relationLabel: m.relationLabel,
          isAnchor: false,
          session,
          isAdmin,
          ownerFeatureEnabled,
        }),
    );
    return [anchorGroup, ...related];
  }, [
    anchorChapter,
    anchorStories,
    allChapters,
    storiesByChapter,
    session,
    isAdmin,
    ownerFeatureEnabled,
  ]);

  const allEpisodes = useMemo(
    () => groups.flatMap((g) => g.episodes),
    [groups],
  );

  const chineseEligibleEpisodes = useMemo(
    () => allEpisodes.filter((e) => e.permission.allowChineseTrans),
    [allEpisodes],
  );

  const isJapaneseMode = stageLanguage === 'ja';
  const eligibleEpisodes = useMemo(
    () => (isJapaneseMode ? allEpisodes : chineseEligibleEpisodes),
    [isJapaneseMode, allEpisodes, chineseEligibleEpisodes],
  );

  const isEpisodeSelectable = (ep: BatchExportEpisodeItem) =>
    isJapaneseMode || ep.permission.allowChineseTrans;

  // Reset mode & selection when modal opens on a chapter
  useEffect(() => {
    if (!open || !anchorChapter) return;
    const anchorGroup = groups[0];
    const hasCnInAnchor = (anchorGroup?.eligibleCount ?? 0) > 0;
    const hasCnAnywhere = chineseEligibleEpisodes.length > 0;
    const initialLang: VideoStageLanguage = hasCnInAnchor || hasCnAnywhere ? 'cn' : 'ja';
    setStageLanguage(initialLang);
    setSubtitleMode(initialLang === 'cn' ? 'zh' : 'blank');

    const initSelected = new Set<string>();
    if (anchorGroup) {
      for (const ep of anchorGroup.episodes) {
        if (initialLang === 'ja' || ep.defaultSelected) {
          initSelected.add(ep.story.infoPath);
        }
      }
    }
    setSelectedInfoPaths(initSelected);
    setExpandedKeys(new Set([anchorChapter.chapterKey]));
    setRecords(new Map());
    setCurrentIdx(0);
    setTotalQueue(0);
    setCurrentLabel('');
    setCurrentProgress(null);
  }, [open, anchorChapter?.chapterKey, groups, chineseEligibleEpisodes.length]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open || !anchorChapter || !ownerFeatureEnabled) return null;

  const isAssOnly = targetMode === 'ass_only';
  const showSubtitleOptions = targetMode === 'mp4_and_ass' || targetMode === 'ass_only';
  const selectedEpisodes: BatchExportEpisodeItem[] = allEpisodes.filter(
    (ep) => selectedInfoPaths.has(ep.story.infoPath) && isEpisodeSelectable(ep),
  );
  const selectedChapterCount = new Set(selectedEpisodes.map((ep) => ep.chapterKey)).size;

  const handleSwitchStageLanguage = (nextLang: VideoStageLanguage) => {
    setStageLanguage(nextLang);
    if (nextLang === 'ja') {
      setSubtitleMode('blank');
      // If nothing is selected yet, auto-select all episodes of the anchor chapter
      if (selectedInfoPaths.size === 0 && groups[0]) {
        setSelectedInfoPaths(new Set(groups[0].episodes.map((e) => e.story.infoPath)));
      }
    } else {
      if (subtitleMode === 'blank') setSubtitleMode('zh');
      // Drop any episodes that do not have Chinese export permission
      setSelectedInfoPaths((prev) => {
        const next = new Set<string>();
        for (const ep of allEpisodes) {
          if (prev.has(ep.story.infoPath) && ep.permission.allowChineseTrans) {
            next.add(ep.story.infoPath);
          }
        }
        if (next.size === 0 && groups[0]) {
          for (const ep of groups[0].episodes) {
            if (ep.defaultSelected) next.add(ep.story.infoPath);
          }
        }
        return next;
      });
    }
  };

  const toggleEpisode = (infoPath: string) => {
    setSelectedInfoPaths((prev) => {
      const next = new Set(prev);
      if (next.has(infoPath)) next.delete(infoPath);
      else next.add(infoPath);
      return next;
    });
  };

  const toggleGroupEligible = (group: BatchExportChapterGroup) => {
    const targets = group.episodes.filter((e) => isEpisodeSelectable(e));
    if (targets.length === 0) return;
    setSelectedInfoPaths((prev) => {
      const next = new Set(prev);
      const allChecked = targets.every((e) => next.has(e.story.infoPath));
      for (const e of targets) {
        if (allChecked) next.delete(e.story.infoPath);
        else next.add(e.story.infoPath);
      }
      return next;
    });
  };

  const handleSelectAllEligible = () => {
    const next = new Set<string>();
    for (const ep of eligibleEpisodes) {
      next.add(ep.story.infoPath);
    }
    setSelectedInfoPaths(next);
  };

  const handlePickOutputDir = async () => {
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FsDirectoryHandleLike>;
        }
      ).showDirectoryPicker;
      if (!picker) return;
      const dir = await picker({ mode: 'readwrite' });
      setOutputDir(dir);
      onToast(`已选定直写目录：${dir.name}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      onToast(`选择文件夹失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleStartBatch = async () => {
    if (busy || selectedEpisodes.length === 0) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setTotalQueue(selectedEpisodes.length);
    setCurrentIdx(0);

    const initMap = new Map<string, BatchCompletedRecord>();
    for (const ep of selectedEpisodes) {
      initMap.set(ep.story.infoPath, {
        infoPath: ep.story.infoPath,
        label: `${ep.chapterTitle} #${ep.story.part} ${ep.story.title}`,
        status: 'pending',
      });
    }
    setRecords(initMap);

    let doneCount = 0;
    let errCount = 0;
    const includeChapterPrefix = selectedChapterCount > 1;
    const retainMp4BlobInMemory = !outputDir && (!autoDownload || selectedEpisodes.length <= 3);

    for (let i = 0; i < selectedEpisodes.length; i++) {
      const ep = selectedEpisodes[i];
      const epLabel = `#${ep.story.part} ${ep.story.title}`;
      const fullLabel = includeChapterPrefix ? `${ep.chapterTitle} · ${epLabel}` : epLabel;

      if (ctrl.signal.aborted) {
        setRecords((prev) => {
          const next = new Map(prev);
          next.set(ep.story.infoPath, {
            infoPath: ep.story.infoPath,
            label: fullLabel,
            status: 'cancelled',
            error: '用户已取消',
          });
          return next;
        });
        continue;
      }

      setCurrentIdx(i + 1);
      setCurrentLabel(fullLabel);
      setCurrentProgress({
        phase: 'fetching_csv',
        progress: 0,
        detail: `正在拉取「${epLabel}」译文 CSV...`,
      });
      setRecords((prev) => {
        const next = new Map(prev);
        next.set(ep.story.infoPath, {
          infoPath: ep.story.infoPath,
          label: fullLabel,
          status: 'running',
        });
        return next;
      });

      try {
        const effectiveStageLanguage: VideoStageLanguage = isJapaneseMode ? 'ja' : 'cn';
        const effectiveSubtitleMode: AssSubtitleMode = isJapaneseMode ? 'blank' : subtitleMode;
        let exportLines: ReturnType<typeof createEditableStory>['lines'] = [];

        if (!isJapaneseMode) {
          const csvRes = await fetchStoryCsvForPreview(ep.story, settings);
          if (ctrl.signal.aborted) throw new Error('用户已取消导出');
          if (csvRes.source === 'ai') {
            throw new Error('AI 翻译剧情暂不支持导出中文译文（可切换日文原版模式导出）');
          }
          exportLines = createEditableStory(csvRes.csvText).lines;
        }

        const rawStem = includeChapterPrefix
          ? `${ep.chapterTitle}_${ep.story.part}_${ep.story.storyId}_${ep.story.title}`
          : `${ep.story.part}_${ep.story.storyId}_${ep.story.title}`;
        const fileStem = sanitizeExportFilename(
          isJapaneseMode ? `${rawStem}_JP` : rawStem,
        );

        const res = await runOfflineScenarioExport({
          infoPath: ep.story.infoPath,
          title: fullLabel,
          fileStem,
          lines: exportLines,
          settings,
          targetMode,
          presetKey,
          stageLanguage: effectiveStageLanguage,
          hideDialogueBox,
          subtitleMode: effectiveSubtitleMode,
          useCharacterColors,
          signal: ctrl.signal,
          onProgress: (ev) => setCurrentProgress(ev),
        });

        let savedToDir = false;
        if (outputDir) {
          if (res.mp4Blob && res.mp4Filename) {
            await writeFileToDirectory(outputDir, res.mp4Filename, res.mp4Blob);
          }
          if (res.assContent && res.assFilename) {
            await writeFileToDirectory(
              outputDir,
              res.assFilename,
              new Blob([res.assContent], { type: 'text/plain;charset=utf-8' }),
            );
          }
          if (res.wavBlob && res.wavFilename) {
            await writeFileToDirectory(outputDir, res.wavFilename, res.wavBlob);
          }
          savedToDir = true;
        } else if (autoDownload) {
          if (res.mp4Blob && res.mp4Filename) {
            triggerFileDownload(res.mp4Blob, res.mp4Filename);
          }
          if (res.assContent && res.assFilename) {
            if (res.mp4Blob) await new Promise((r) => setTimeout(r, 150));
            triggerFileDownload(
              new Blob([res.assContent], { type: 'text/plain;charset=utf-8' }),
              res.assFilename,
            );
          }
          if (res.wavBlob && res.wavFilename) {
            await new Promise((r) => setTimeout(r, 150));
            triggerFileDownload(res.wavBlob, res.wavFilename);
          }
        }

        doneCount += 1;
        setRecords((prev) => {
          const next = new Map(prev);
          next.set(ep.story.infoPath, {
            infoPath: ep.story.infoPath,
            label: fullLabel,
            status: 'done',
            durationSec: res.durationSec,
            mp4SizeBytes: res.mp4Blob?.size,
            mp4Filename: res.mp4Filename,
            mp4Blob: retainMp4BlobInMemory ? res.mp4Blob : null,
            assFilename: res.assFilename,
            assContent: res.assContent,
            assEventCount: res.assEventCount,
            wavFilename: res.wavFilename,
            wavBlob: retainMp4BlobInMemory ? res.wavBlob : null,
            savedToDir,
          });
          return next;
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isAbort = ctrl.signal.aborted || msg.includes('取消');
        if (!isAbort) errCount += 1;
        setRecords((prev) => {
          const next = new Map(prev);
          next.set(ep.story.infoPath, {
            infoPath: ep.story.infoPath,
            label: fullLabel,
            status: isAbort ? 'cancelled' : 'error',
            error: msg,
          });
          return next;
        });
      }
    }

    setBusy(false);
    abortRef.current = null;
    if (ctrl.signal.aborted) {
      onToast(`批量导出已中止：已完成 ${doneCount} 话`);
    } else if (errCount === 0) {
      onToast(
        outputDir
          ? `批量导出完成：共 ${doneCount} 话已直接写入文件夹「${outputDir.name}」`
          : `批量导出完成：共 ${doneCount} 话！`,
      );
    } else {
      onToast(`批量导出结束：成功 ${doneCount} 话，失败 ${errCount} 话`);
    }
  };

  const completedAssRecords = Array.from(records.values()).filter(
    (r) => r.status === 'done' && r.assContent && r.assFilename,
  );

  const handleDownloadAllAssZip = async () => {
    if (completedAssRecords.length === 0) return;
    const zip = new JSZip();
    for (const r of completedAssRecords) {
      if (r.assFilename && r.assContent) {
        zip.file(r.assFilename, r.assContent);
      }
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const zipName = `${sanitizeExportFilename(anchorChapter.title)}_ASS字幕合集.zip`;
    triggerFileDownload(blob, zipName);
    onToast(`已打包下载 ${completedAssRecords.length} 份 ASS 字幕：${zipName}`);
  };

  const overallPercent =
    totalQueue > 0
      ? Math.min(
          100,
          Math.round(
            (((Math.max(0, currentIdx - 1) + (currentProgress?.progress ?? 0) / 100) / totalQueue) *
              100),
          ),
        )
      : 0;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="ag-glass-strong flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300">
              <Layers className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold text-slate-900 dark:text-white">
                关联卡与小节剧情 · 批量离线直出 MP4 &amp; ASS
              </h3>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {anchorChapter.title} · 日文原版全员直接开放；中文译文仅限上传者本人或管理员（AI 翻译暂不支持中文导出）
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-black/5 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 text-xs">
          {!caps.video && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-400/45 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                当前浏览器未开放 WebCodecs <code>VideoEncoder</code>，暂不可直出 MP4（请使用 Edge / Chrome 或桌面端），但仍可批量导出精确时间轴 ASS 字幕。
              </div>
            </div>
          )}

          {/* Top Language Mode Switch: Open JP Raw vs Restricted CN Translation */}
          <div className="rounded-2xl border border-slate-200/70 bg-white/50 p-3 dark:border-white/10 dark:bg-white/5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">批量导出语言模式</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {isJapaneseMode
                  ? '日文原版直出对全员开放，全部小节均可选'
                  : `当前账号可导中文译文 ${chineseEligibleEpisodes.length} 话（AI 翻译暂不支持）`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSwitchStageLanguage('ja')}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  isJapaneseMode
                    ? 'border-sky-400 bg-sky-500/15 text-sky-950 dark:text-sky-100'
                    : 'border-slate-200/70 bg-white/60 text-slate-700 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200'
                }`}
              >
                <div className="font-bold">日文原版视频（直接开放）</div>
                <div className="mt-0.5 text-[10px] opacity-75">
                  全部 {allEpisodes.length} 话均可选 · 官服日文演出 / 纯净无框 / 空白轴 ASS
                </div>
              </button>
              <button
                type="button"
                disabled={busy || chineseEligibleEpisodes.length === 0}
                onClick={() => handleSwitchStageLanguage('cn')}
                title={
                  chineseEligibleEpisodes.length === 0
                    ? '当前卡片及关联卡暂无你可导出的人工中文译文（AI 翻译暂不支持，他人译文仅限上传者本人或管理员）'
                    : undefined
                }
                className={`rounded-xl border px-3 py-2 text-left transition disabled:opacity-45 ${
                  !isJapaneseMode
                    ? 'border-fuchsia-400 bg-fuchsia-500/15 text-fuchsia-950 dark:text-fuchsia-100'
                    : 'border-slate-200/70 bg-white/60 text-slate-700 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200'
                }`}
              >
                <div className="font-bold">中文译文视频 &amp; 字幕</div>
                <div className="mt-0.5 text-[10px] opacity-75">
                  可导 {chineseEligibleEpisodes.length} 话人工译文 · 仅限本人上传或管理员
                </div>
              </button>
            </div>
          </div>

          {/* Episode & Related Card Selector */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                选择要批量导出的小节剧情（已选{' '}
                <span className="font-mono text-fuchsia-600 dark:text-fuchsia-300">
                  {selectedEpisodes.length}
                </span>{' '}
                话 · 当前模式可导 {eligibleEpisodes.length} 话）
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy || eligibleEpisodes.length === 0}
                  onClick={handleSelectAllEligible}
                  className="ag-glass-pill rounded-lg px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white/80 disabled:opacity-40 dark:text-slate-200"
                >
                  {isJapaneseMode ? '全选全部小节' : '全选可导人工译文'}
                </button>
                <button
                  type="button"
                  disabled={busy || selectedInfoPaths.size === 0}
                  onClick={() => setSelectedInfoPaths(new Set())}
                  className="ag-glass-pill rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-white/80 disabled:opacity-40 dark:text-slate-300"
                >
                  清空
                </button>
              </div>
            </div>

            <div className="max-h-60 space-y-2 overflow-y-auto rounded-2xl border border-slate-200/70 bg-white/40 p-2.5 dark:border-white/10 dark:bg-white/5">
              {groups.map((g) => {
                const isExpanded = expandedKeys.has(g.chapter.chapterKey);
                const groupSelectableCount = g.episodes.filter((e) =>
                  isEpisodeSelectable(e),
                ).length;
                const selectedInGroup = g.episodes.filter(
                  (e) => selectedInfoPaths.has(e.story.infoPath) && isEpisodeSelectable(e),
                ).length;

                return (
                  <div
                    key={g.chapter.chapterKey}
                    className="rounded-xl border border-slate-200/70 bg-white/70 dark:border-white/10 dark:bg-slate-900/45"
                  >
                    <div className="flex items-center justify-between gap-2 px-3 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedKeys((prev) => {
                            const next = new Set(prev);
                            if (next.has(g.chapter.chapterKey)) next.delete(g.chapter.chapterKey);
                            else next.add(g.chapter.chapterKey);
                            return next;
                          })
                        }
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        )}
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                            g.isAnchor
                              ? 'bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300'
                              : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          }`}
                        >
                          {g.relationLabel}
                        </span>
                        <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                          {g.chapter.title}
                        </span>
                        {g.chapter.releaseDate && (
                          <span className="shrink-0 font-mono text-[10px] text-slate-400">
                            {g.chapter.releaseDate}
                          </span>
                        )}
                      </button>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          已选 {selectedInGroup}/{groupSelectableCount}
                        </span>
                        {groupSelectableCount > 0 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => toggleGroupEligible(g)}
                            className="rounded-lg border border-fuchsia-400/35 bg-fuchsia-500/10 px-2 py-0.5 text-[10px] font-semibold text-fuchsia-700 hover:bg-fuchsia-500/20 disabled:opacity-40 dark:text-fuchsia-300"
                          >
                            {selectedInGroup > 0 ? '取消本组' : '勾选本组'}
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="divide-y divide-slate-200/50 border-t border-slate-200/50 px-2.5 py-1 dark:divide-white/5 dark:border-white/10">
                        {g.episodes.map((ep) => {
                          const selectable = isEpisodeSelectable(ep);
                          const checked = selectedInfoPaths.has(ep.story.infoPath) && selectable;
                          const rec = records.get(ep.story.infoPath);
                          return (
                            <label
                              key={ep.story.infoPath}
                              className={`flex items-center justify-between gap-2 py-1.5 ${
                                selectable && !busy
                                  ? 'cursor-pointer'
                                  : 'cursor-not-allowed opacity-60'
                              }`}
                              title={selectable ? ep.story.title : ep.permission.reason}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  disabled={busy || !selectable}
                                  checked={checked}
                                  onChange={() => toggleEpisode(ep.story.infoPath)}
                                  className="h-3.5 w-3.5 shrink-0 rounded accent-fuchsia-500"
                                />
                                <span className="shrink-0 rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white dark:bg-white/15">
                                  #{ep.story.part}
                                </span>
                                <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {ep.story.title}
                                </span>
                                {ep.story.translator && !ep.isAi && (
                                  <span className="hidden shrink-0 text-[10px] text-slate-400 sm:inline">
                                    译者：{ep.story.translator}
                                  </span>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {rec ? (
                                  rec.status === 'running' ? (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                      渲染中
                                    </span>
                                  ) : rec.status === 'done' ? (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                      <CheckCircle2 className="h-3 w-3" />
                                      {rec.savedToDir ? '已落盘' : '已完成'}
                                    </span>
                                  ) : rec.status === 'error' ? (
                                    <span
                                      className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300"
                                      title={rec.error}
                                    >
                                      <XCircle className="h-3 w-3" />
                                      失败
                                    </span>
                                  ) : rec.status === 'cancelled' ? (
                                    <span className="rounded-md bg-slate-500/15 px-1.5 py-0.5 text-[10px] text-slate-500">
                                      已取消
                                    </span>
                                  ) : (
                                    <span className="rounded-md bg-slate-500/10 px-1.5 py-0.5 text-[10px] text-slate-500">
                                      排队中
                                    </span>
                                  )
                                ) : isJapaneseMode ? (
                                  <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                    日文原版 · 可导
                                  </span>
                                ) : ep.isAi ? (
                                  <span className="rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                                    AI 翻译暂不支持中文
                                  </span>
                                ) : !ep.permission.allowChineseTrans ? (
                                  <span className="rounded-md bg-slate-500/15 px-1.5 py-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                    {ep.isUntranslated ? '暂无中文译文' : '仅本人/管理员'}
                                  </span>
                                ) : (
                                  <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    人工译文 · 可导
                                  </span>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Export Options */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 font-semibold text-slate-700 dark:text-slate-200">导出内容</div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { key: 'mp4_and_ass' as const, label: 'MP4+ASS', disabled: !caps.video },
                  { key: 'mp4_only' as const, label: '仅 MP4', disabled: !caps.video },
                  { key: 'ass_only' as const, label: '极速 ASS', disabled: false },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={busy || opt.disabled}
                    onClick={() => setTargetMode(opt.key)}
                    className={`rounded-xl border px-2 py-2 font-bold transition disabled:opacity-40 ${
                      targetMode === opt.key
                        ? 'border-fuchsia-400 bg-fuchsia-500/15 text-fuchsia-900 dark:text-fuchsia-100'
                        : 'border-slate-200/70 bg-white/50 text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {!isAssOnly && (
              <div>
                <div className="mb-1.5 flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                  <Film className="h-3.5 w-3.5 text-sky-500" />
                  画质与帧率
                </div>
                <select
                  disabled={busy}
                  value={presetKey}
                  onChange={(e) => setPresetKey(e.target.value as VideoExportPresetKey)}
                  className="ag-glass-input w-full rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {VIDEO_EXPORT_PRESETS.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}（{p.desc}）
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!isAssOnly && (
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-slate-200/60 bg-white/40 px-3.5 py-2.5 font-semibold text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-100">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={hideDialogueBox}
                  onChange={(e) => setHideDialogueBox(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-fuchsia-500"
                />
                纯净无框画面（隐藏对话框）
              </div>
              <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                适合二创或外挂 ASS 压制
              </span>
            </label>
          )}

          {showSubtitleOptions && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/60 bg-white/40 px-3.5 py-2.5 dark:border-white/10 dark:bg-white/5">
              <div className="flex items-center gap-2">
                <Subtitles className="h-3.5 w-3.5 text-fuchsia-500" />
                <span className="font-semibold text-slate-700 dark:text-slate-200">ASS 字幕</span>
                <div className="flex gap-1">
                  {[
                    { key: 'zh' as const, label: '中文', disabled: isJapaneseMode },
                    { key: 'bilingual' as const, label: '双语', disabled: isJapaneseMode },
                    { key: 'blank' as const, label: '空白轴', disabled: false },
                  ].map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      disabled={busy || m.disabled}
                      onClick={() => setSubtitleMode(m.key)}
                      className={`rounded-lg px-2 py-1 font-semibold transition disabled:opacity-40 ${
                        subtitleMode === m.key
                          ? 'bg-fuchsia-600 text-white'
                          : 'ag-glass-pill text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={useCharacterColors}
                  onChange={(e) => setUseCharacterColors(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-fuchsia-500"
                />
                <Sparkles className="h-3 w-3 text-amber-500" />
                角色官方应援色分色
              </label>
            </div>
          )}

          {/* Save Strategy */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/60 bg-white/40 px-3.5 py-2.5 dark:border-white/10 dark:bg-white/5">
            {supportsDirPicker ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePickOutputDir()}
                  className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 px-3 py-1.5 font-semibold text-sky-700 hover:bg-sky-500/15 disabled:opacity-40 dark:text-sky-300"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {outputDir ? `直写目录：${outputDir.name}` : '选择本地直写文件夹（推荐）'}
                </button>
                {outputDir && !busy && (
                  <button
                    type="button"
                    onClick={() => setOutputDir(null)}
                    className="text-[11px] text-slate-400 hover:text-rose-500"
                  >
                    取消目录
                  </button>
                )}
              </div>
            ) : (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                每话渲染完即自动保存，避免多话同时占满内存
              </span>
            )}
            {!outputDir && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={autoDownload}
                  onChange={(e) => setAutoDownload(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-sky-500"
                />
                每话完成后自动触发下载
              </label>
            )}
          </div>

          {/* Live Batch Progress */}
          {(busy || totalQueue > 0) && (
            <div className="space-y-2 rounded-2xl border border-sky-400/35 bg-sky-500/8 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-sky-900 dark:text-sky-100">
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />}
                  {busy
                    ? `总进度：第 ${currentIdx}/${totalQueue} 话 · ${currentLabel}`
                    : `批量队列已结束（共处理 ${totalQueue} 话）`}
                </span>
                <span className="font-mono font-bold text-sky-600 dark:text-sky-300">
                  {busy ? `${overallPercent}%` : '100%'}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 via-fuchsia-500 to-emerald-400 transition-all duration-200"
                  style={{ width: `${busy ? overallPercent : 100}%` }}
                />
              </div>
              {busy && currentProgress && (
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="truncate">{currentProgress.detail}</span>
                  <span className="shrink-0 font-mono">{currentProgress.progress}%</span>
                </div>
              )}
            </div>
          )}

          {/* Completed Summary & Downloads */}
          {records.size > 0 && !busy && (
            <div className="space-y-2 rounded-2xl border border-emerald-400/40 bg-emerald-500/8 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-emerald-900 dark:text-emerald-100">
                  队列导出结果（成功 {Array.from(records.values()).filter((r) => r.status === 'done').length} / {records.size}）
                </span>
                {completedAssRecords.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadAllAssZip()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow hover:bg-fuchsia-700"
                  >
                    <FileArchive className="h-3.5 w-3.5" />
                    一键打包全部 ASS (.zip)
                  </button>
                )}
              </div>
              <div className="max-h-36 space-y-1.5 overflow-y-auto">
                {Array.from(records.values()).map((r) => (
                  <div
                    key={r.infoPath}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/70 px-3 py-1.5 text-[11px] dark:bg-slate-900/50"
                  >
                    <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                      {r.label}
                      {r.status === 'done' && r.durationSec !== undefined && (
                        <span className="ml-2 font-mono text-[10px] text-slate-400">
                          {r.durationSec.toFixed(1)}s
                          {r.mp4SizeBytes ? ` · ${formatSize(r.mp4SizeBytes)}` : ''}
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {r.status === 'error' && (
                        <span className="text-rose-600 dark:text-rose-300">{r.error}</span>
                      )}
                      {r.status === 'done' && r.savedToDir && (
                        <span className="text-emerald-600 dark:text-emerald-300">已写入文件夹</span>
                      )}
                      {r.mp4Blob && r.mp4Filename && (
                        <button
                          type="button"
                          onClick={() => triggerFileDownload(r.mp4Blob!, r.mp4Filename!)}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-sky-700"
                        >
                          <Download className="h-3 w-3" />
                          MP4
                        </button>
                      )}
                      {r.assContent && r.assFilename && (
                        <button
                          type="button"
                          onClick={() =>
                            triggerFileDownload(
                              new Blob([r.assContent!], { type: 'text/plain;charset=utf-8' }),
                              r.assFilename!,
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-fuchsia-700"
                        >
                          <FileCode2 className="h-3 w-3" />
                          ASS
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200/60 px-6 py-3.5 dark:border-white/10">
          <span className="text-[11px] text-slate-400">
            建议先保持标签页前台运行；支持 Chrome / Edge 直写目录批量连出
          </span>
          <div className="flex items-center gap-2">
            {busy ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-rose-700"
              >
                取消剩余队列
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="ag-glass-pill rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-white/80 dark:text-slate-300"
                >
                  关闭
                </button>
                <button
                  type="button"
                  disabled={
                    selectedEpisodes.length === 0 || (targetMode !== 'ass_only' && !caps.video)
                  }
                  onClick={() => void handleStartBatch()}
                  className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                >
                  <Video className="h-3.5 w-3.5" />
                  开始批量导出 ({selectedEpisodes.length} 话)
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
