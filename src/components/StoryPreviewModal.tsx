import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileUp,
  Image as ImageIcon,
  Languages,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Ruler,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import {
  fetchStoryCsvForPreview,
  fetchStoryVisualCues,
  getCardAssetUrl,
  getPortraitUrl,
  getRemotePortraitUrl,
  type StoryVisualCue,
} from '../lib/data-service';
import {
  DIALOGUE_HARD_OVERFLOW_LEN,
  DIALOGUE_MAX_LINES,
  parseStoryCsvForPreview,
  resolveSpeakerCharacter,
  type PreviewLineItem,
} from '../lib/story-preview';
import type { AppSettings, CatalogStoryEntry, CharacterDef } from '../types/catalog';

export interface StoryPreviewLaunchPayload {
  title: string;
  stories?: CatalogStoryEntry[];
  initialStoryId?: string | null;
  initialCsv?: {
    name: string;
    content: string;
    sourceLabel?: string;
    story?: CatalogStoryEntry | null;
  } | null;
  chapterArtUrl?: string | null;
}

interface StoryPreviewModalProps {
  open: boolean;
  payload: StoryPreviewLaunchPayload | null;
  characters: readonly CharacterDef[];
  settings: AppSettings;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type DisplayMode = 'zh' | 'bilingual' | 'jp';
type LineFilter = 'all' | 'issues' | 'missing' | 'width';

export function StoryPreviewModal({
  open,
  payload,
  characters,
  settings,
  onClose,
  onToast,
}: StoryPreviewModalProps) {
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  const stories = useMemo(() => {
    const list = payload?.stories ?? [];
    return [...list].sort(
      (a, b) => a.part.localeCompare(b.part) || a.storyId.localeCompare(b.storyId),
    );
  }, [payload]);

  const [activeStoryId, setActiveStoryId] = useState<string | null>(null);
  const [csvText, setCsvText] = useState('');
  const [csvLabel, setCsvLabel] = useState('preview.csv');
  const [sourceLabel, setSourceLabel] = useState('');
  const [sourceKind, setSourceKind] = useState<'local' | 'human' | 'ai' | 'template'>('local');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [visualCues, setVisualCues] = useState<{
    byId: Map<string, StoryVisualCue>;
    bySeq: StoryVisualCue[];
  } | null>(null);
  const [bgFailed, setBgFailed] = useState(false);
  const [useSceneBg, setUseSceneBg] = useState(true);
  const [showRuler, setShowRuler] = useState(true);
  const [displayMode, setDisplayMode] = useState<DisplayMode>('zh');
  const [lineFilter, setLineFilter] = useState<LineFilter>('all');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [autoSpeedMs, setAutoSpeedMs] = useState(2500);
  const [dragHover, setDragHover] = useState(false);

  const activeStory = useMemo(() => {
    if (activeStoryId) {
      const hit = stories.find((s) => s.storyId === activeStoryId);
      if (hit) return hit;
    }
    return payload?.initialCsv?.story ?? stories[0] ?? null;
  }, [activeStoryId, stories, payload]);

  const loadRemoteStory = useCallback(
    async (story: CatalogStoryEntry, preserveIndex = false) => {
      setLoading(true);
      setLoadError('');
      setAutoPlaying(false);
      setBgFailed(false);
      try {
        const res = await fetchStoryCsvForPreview(story, settings);
        setCsvText(res.csvText);
        setCsvLabel(story.dataRelPath ?? story.suggestedPath);
        setSourceKind(res.source);
        setSourceLabel(res.sourceLabel);
        if (!preserveIndex) setCurrentIndex(0);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [settings],
  );

  // Initialize when modal opens or payload changes
  useEffect(() => {
    if (!open || !payload) return;
    setAutoPlaying(false);
    setLineFilter('all');
    setLoadError('');
    setBgFailed(false);

    if (payload.initialCsv) {
      setActiveStoryId(payload.initialCsv.story?.storyId ?? payload.initialStoryId ?? null);
      setCsvText(payload.initialCsv.content);
      setCsvLabel(payload.initialCsv.name);
      setSourceKind('local');
      setSourceLabel(payload.initialCsv.sourceLabel ?? '本地待上传 / 预览文件');
      setCurrentIndex(0);
      setLoading(false);
      return;
    }

    const startId = payload.initialStoryId ?? stories[0]?.storyId ?? null;
    setActiveStoryId(startId);
    const target = stories.find((s) => s.storyId === startId) ?? stories[0] ?? null;
    if (target) {
      void loadRemoteStory(target, false);
    } else {
      setCsvText('');
      setLoadError('当前卡片暂无可加载的剧情文件，你可以直接拖入本地 .csv 文件进行预览。');
    }
  }, [open, payload, stories, loadRemoteStory]);

  const parsed = useMemo(() => {
    if (!csvText) return null;
    return parseStoryCsvForPreview(csvText, csvLabel);
  }, [csvText, csvLabel]);

  // Clamp currentIndex whenever parsed lines change (e.g., hot-reloading a local CSV)
  useEffect(() => {
    if (!parsed) return;
    setCurrentIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, parsed.lines.length - 1))));
  }, [parsed]);

  // Fetch optional scene backgrounds & voice cues in background
  const resolvedInfoPath = parsed?.infoPath ?? activeStory?.infoPath ?? null;
  useEffect(() => {
    if (!open || !resolvedInfoPath) {
      setVisualCues(null);
      return;
    }
    let alive = true;
    setVisualCues(null);
    setBgFailed(false);
    void fetchStoryVisualCues(resolvedInfoPath, settings).then((res) => {
      if (alive) setVisualCues(res);
    });
    return () => {
      alive = false;
    };
  }, [open, resolvedInfoPath, settings]);

  const currentLine: PreviewLineItem | null = parsed?.lines[currentIndex] ?? null;

  // Resolve visual cue (bg + voice) for current line
  const currentCue: StoryVisualCue | null = useMemo(() => {
    if (!visualCues || !currentLine) return null;
    if (currentLine.id && visualCues.byId.has(currentLine.id)) {
      return visualCues.byId.get(currentLine.id)!;
    }
    return visualCues.bySeq[currentLine.index] ?? null;
  }, [visualCues, currentLine]);

  // Reset bgFailed when bgUrl changes
  useEffect(() => {
    setBgFailed(false);
  }, [currentCue?.bgUrl]);

  // Auto-play timer
  useEffect(() => {
    if (!open || !autoPlaying || !parsed || parsed.lines.length === 0) return;
    const timer = window.setInterval(() => {
      setCurrentIndex((prev) => {
        if (prev >= parsed.lines.length - 1) {
          setAutoPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, autoSpeedMs);
    return () => window.clearInterval(timer);
  }, [open, autoPlaying, autoSpeedMs, parsed]);

  // Keyboard navigation (Space / ArrowRight / ArrowLeft / Escape)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setAutoPlaying(false);
        setCurrentIndex((prev) =>
          parsed ? Math.min(parsed.lines.length - 1, prev + 1) : prev,
        );
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setAutoPlaying(false);
        setCurrentIndex((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, parsed, onClose]);

  // Keep active row scrolled into view in the sidebar
  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentIndex]);

  const filteredLines = useMemo(() => {
    if (!parsed) return [];
    if (lineFilter === 'all') return parsed.lines;
    if (lineFilter === 'missing') return parsed.lines.filter((l) => l.isUntranslated);
    if (lineFilter === 'width') {
      return parsed.lines.filter((l) => l.isOverRecommended || l.isTooManyLines);
    }
    return parsed.lines.filter(
      (l) => l.issues.length > 0 || l.isUntranslated || l.isTooManyLines,
    );
  }, [parsed, lineFilter]);

  if (!open || !payload) return null;

  const fallbackCardArt =
    payload.chapterArtUrl ??
    getCardAssetUrl(activeStory?.cardArtPath ?? activeStory?.thumbPath, settings);
  const stageBgUrl =
    useSceneBg && currentCue?.bgUrl && !bgFailed ? currentCue.bgUrl : fallbackCardArt;
  const usingRealSceneBg = Boolean(useSceneBg && currentCue?.bgUrl && !bgFailed);

  const speakerChar = currentLine ? resolveSpeakerCharacter(currentLine.speaker, characters) : null;
  const accentColor = speakerChar?.color ?? '#38bdf8';

  const handleLoadLocalFile = async (file: File) => {
    try {
      const text = await file.text();
      setCsvText(text);
      setCsvLabel(file.name);
      setSourceKind('local');
      setSourceLabel(`本地实时加载：${file.name}`);
      setLoadError('');
      setAutoPlaying(false);
      onToast(`已热加载本地 CSV：${file.name}（保留当前预览位置）`);
    } catch (e) {
      onToast(`读取本地文件失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleJumpNextIssue = () => {
    if (!parsed || parsed.lines.length === 0) return;
    const isProblem = (l: PreviewLineItem) =>
      l.issues.length > 0 || l.isUntranslated || l.isTooManyLines;
    const nextAfter = parsed.lines.find((l) => l.index > currentIndex && isProblem(l));
    const wrapped = nextAfter ?? parsed.lines.find(isProblem);
    if (wrapped) {
      setAutoPlaying(false);
      setCurrentIndex(wrapped.index);
    } else {
      onToast('当前话全部台词 0 漏译、0 排版警告！');
    }
  };

  const handlePlayVoice = () => {
    if (!currentCue?.voiceUrl) return;
    if (audioRef.current) {
      audioRef.current.pause();
    }
    const audio = new Audio(currentCue.voiceUrl);
    audioRef.current = audio;
    void audio.play().catch(() => {
      onToast('该句语音暂不可用或被浏览器拦截');
    });
  };

  // Compute rendered text lines on the 16:9 stage
  const renderPrimaryLines = () => {
    if (!currentLine) return [];
    if (displayMode === 'jp') return currentLine.jpLines;
    if (currentLine.isUntranslated) return currentLine.jpLines;
    return currentLine.zhLines;
  };
  const primaryLines = renderPrimaryLines();

  const widthBadgeClass = !currentLine
    ? ''
    : currentLine.isHardOverflow
      ? 'bg-rose-500/90 text-white'
      : currentLine.isOverRecommended
        ? 'bg-amber-500/90 text-white'
        : 'bg-emerald-500/85 text-white';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-md sm:p-5"
      onDragOver={(e) => {
        e.preventDefault();
        setDragHover(true);
      }}
      onDragLeave={() => setDragHover(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragHover(false);
        const f = Array.from(e.dataTransfer.files).find((x) =>
          x.name.toLowerCase().endsWith('.csv'),
        );
        if (f) void handleLoadLocalFile(f);
      }}
    >
      <div
        className={`ag-glass-strong flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl transition ${
          dragHover ? 'ring-4 ring-sky-400/70' : ''
        }`}
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 px-5 py-3.5 dark:border-white/10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Eye className="h-4 w-4 shrink-0 text-sky-500" />
              <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base dark:text-white">
                本地快速剧情预览 · {payload.title}
              </h2>
              {sourceLabel && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    sourceKind === 'human'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : sourceKind === 'local'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : sourceKind === 'ai'
                          ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {sourceLabel}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {parsed?.translator ? `当前署名：${parsed.translator} · ` : ''}
              {resolvedInfoPath ?? csvLabel} · 点击画面或按 Space / ← / → 翻页，亦可直接拖入本地 .csv 热刷新
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={localFileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLoadLocalFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => localFileInputRef.current?.click()}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
              title="选择本地修改好的 .csv 立即热刷新预览"
            >
              <FileUp className="h-3.5 w-3.5" />
              加载本地 CSV
            </button>
            {activeStory && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadRemoteStory(activeStory, true)}
                className="ag-glass-pill inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-white/75 dark:text-slate-300 dark:hover:bg-white/15"
                title="重新拉取云端最新译文"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                刷新云端
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Episode Switcher Bar (when viewing a multi-episode card) */}
        {stories.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200/50 bg-slate-50/50 px-5 py-2 dark:border-white/10 dark:bg-white/[0.02]">
            <span className="shrink-0 text-[11px] font-semibold text-slate-400">话数切换：</span>
            {stories.map((s) => {
              const isActive = activeStory?.storyId === s.storyId && sourceKind !== 'local';
              return (
                <button
                  key={s.storyId}
                  type="button"
                  onClick={() => {
                    setActiveStoryId(s.storyId);
                    void loadRemoteStory(s, false);
                  }}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    isActive
                      ? 'ag-accent-btn text-white'
                      : 'ag-glass-pill text-slate-600 hover:bg-white/80 dark:text-slate-300 dark:hover:bg-white/10'
                  }`}
                >
                  #{s.part} {s.title.slice(0, 14)}
                  {s.title.length > 14 ? '…' : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* Main Split Layout: Left 16:9 Stage + Controls | Right Transcript & Lint Navigator */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Left Stage Column */}
          <div className="flex flex-1 flex-col justify-between overflow-y-auto p-4 sm:p-5">
            {loading ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl bg-slate-900 text-slate-300">
                <Loader2 className="h-8 w-8 animate-spin text-sky-400" />
                <p className="mt-2.5 text-xs">正在拉取最新剧情 CSV 与场景信息...</p>
              </div>
            ) : loadError ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="h-8 w-8" />
                <p className="mt-2 font-semibold">{loadError}</p>
              </div>
            ) : !parsed || parsed.lines.length === 0 ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 p-6 text-center text-xs text-slate-500 dark:border-white/15 dark:bg-white/5 dark:text-slate-400">
                <FileUp className="h-8 w-8 text-sky-500" />
                <p className="mt-2 font-semibold">未解析到对话行，请拖入有效的剧情 .csv 文件</p>
              </div>
            ) : (
              <>
                {/* 16:9 Authentic ShinyColors Dialogue Simulator Stage */}
                <div
                  onClick={() => {
                    setAutoPlaying(false);
                    setCurrentIndex((prev) => Math.min(parsed.lines.length - 1, prev + 1));
                  }}
                  className="group relative aspect-video w-full cursor-pointer select-none overflow-hidden rounded-2xl bg-slate-900 shadow-2xl ring-1 ring-black/15 dark:ring-white/15"
                >
                  {/* Stage Background */}
                  {stageBgUrl ? (
                    <img
                      src={stageBgUrl}
                      alt="stage-bg"
                      onError={() => setBgFailed(true)}
                      className={`h-full w-full object-cover transition duration-500 ${
                        usingRealSceneBg ? 'brightness-90' : 'scale-105 blur-sm brightness-60'
                      }`}
                    />
                  ) : (
                    <div
                      className="h-full w-full"
                      style={{
                        background: `radial-gradient(circle at 30% 25%, ${accentColor}44, #0f172a 75%)`,
                      }}
                    />
                  )}
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/15 to-slate-950/45" />

                  {/* Top Stage HUD */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-lg bg-black/55 px-2.5 py-1 font-mono text-[11px] font-semibold text-white backdrop-blur-md">
                        {currentIndex + 1} / {parsed.lines.length}
                      </span>
                      {currentLine && (
                        <span
                          className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold backdrop-blur-md ${widthBadgeClass}`}
                        >
                          最宽 {currentLine.maxLineWidth} 字 / {currentLine.zhLines.length || 1} 行
                        </span>
                      )}
                      {currentLine?.isTooManyLines && (
                        <span className="rounded-lg bg-rose-600/90 px-2 py-1 text-[11px] font-semibold text-white">
                          超过 {DIALOGUE_MAX_LINES} 行
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 rounded-xl bg-black/55 p-1 text-[11px] text-white backdrop-blur-md">
                      {(['zh', 'bilingual', 'jp'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setDisplayMode(m)}
                          className={`rounded-lg px-2 py-0.5 font-semibold transition ${
                            displayMode === m ? 'bg-white text-slate-900' : 'text-white/80 hover:text-white'
                          }`}
                        >
                          {m === 'zh' ? '仅中文' : m === 'bilingual' ? '双语' : '仅日文'}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setShowRuler((v) => !v)}
                        className={`ml-1 inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold transition ${
                          showRuler ? 'bg-sky-500 text-white' : 'text-white/75 hover:text-white'
                        }`}
                        title="显示/隐藏 20 字建议线与 24 字溢出线"
                      >
                        <Ruler className="h-3 w-3" />
                        标尺
                      </button>
                      <button
                        type="button"
                        onClick={() => setUseSceneBg((v) => !v)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold transition ${
                          useSceneBg ? 'bg-emerald-500 text-white' : 'text-white/75 hover:text-white'
                        }`}
                        title="切换游戏实景背景 / 卡面背景"
                      >
                        <ImageIcon className="h-3 w-3" />
                        实景
                      </button>
                      {currentCue?.voiceUrl && (
                        <button
                          type="button"
                          onClick={handlePlayVoice}
                          className="inline-flex items-center gap-1 rounded-lg bg-violet-500/90 px-2 py-0.5 font-semibold text-white hover:bg-violet-500"
                          title="试听该句游戏语音"
                        >
                          <Volume2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Center Select Choice Bubble (when id === 'select') */}
                  {currentLine?.isSelect ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center px-6">
                      <div className="mb-2 rounded-full bg-black/55 px-3 py-0.5 text-[11px] font-semibold text-sky-300 backdrop-blur">
                        选项分支（建议单行 ≤ 12 字）
                      </div>
                      <div className="relative w-full max-w-md rounded-2xl border-2 border-sky-300/80 bg-white/95 px-6 py-4 text-center text-base font-bold text-slate-900 shadow-2xl">
                        {primaryLines.map((l, idx) => (
                          <div key={idx} className="leading-snug">
                            {l || '（空白选项）'}
                          </div>
                        ))}
                        {displayMode === 'bilingual' && currentLine.textJp && !currentLine.isUntranslated && (
                          <div className="mt-1.5 border-t border-slate-200 pt-1 text-xs font-normal text-slate-500">
                            {currentLine.textJp}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    /* Bottom Authentic ShinyColors Dialogue Box */
                    <div className="absolute inset-x-4 bottom-4 sm:inset-x-8 sm:bottom-5">
                      {/* Speaker Nameplate Row */}
                      <div className="mb-1.5 flex items-end justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {speakerChar && (
                            <img
                              src={getPortraitUrl(speakerChar.portraitFile, settings)}
                              onError={(e) => {
                                const img = e.currentTarget;
                                if (!img.dataset.fallback) {
                                  img.dataset.fallback = '1';
                                  img.src = getRemotePortraitUrl(speakerChar.portraitFile, settings);
                                }
                              }}
                              alt={speakerChar.nameJp}
                              className="h-10 w-10 rounded-full border-2 border-white/90 bg-slate-800 object-cover shadow-lg"
                            />
                          )}
                          {currentLine?.speaker && (
                            <div
                              className="inline-flex items-center gap-2 rounded-t-xl rounded-br-xl bg-slate-900/85 px-3.5 py-1 text-xs font-bold tracking-wide text-white shadow-lg backdrop-blur-md sm:text-sm"
                              style={{ borderLeft: `4px solid ${accentColor}` }}
                            >
                              <span>{currentLine.speaker}</span>
                              {speakerChar && speakerChar.nameJp !== currentLine.speaker && (
                                <span className="text-[10px] font-normal text-white/65">
                                  {speakerChar.nameJp}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {currentLine?.isUntranslated && (
                          <span className="rounded-lg bg-amber-500/95 px-2.5 py-1 text-[11px] font-bold text-white shadow">
                            ⚠️ 该句未翻译（当前显示日文原文）
                          </span>
                        )}
                      </div>

                      {/* Dialogue Text Frame (scaled to 1136x640 proportions: ~24-25 CJK chars physical width) */}
                      <div className="relative overflow-hidden rounded-2xl border border-white/80 bg-white/92 px-5 py-3.5 text-slate-900 shadow-2xl backdrop-blur-md sm:px-6 sm:py-4">
                        {/* Visual Width Guides (20 CJK safe line & 24 CJK overflow warning line) */}
                        {showRuler && !currentLine?.isSelect && (
                          <div className="pointer-events-none absolute inset-y-0 left-5 right-5 sm:left-6 sm:right-6">
                            <div
                              style={{ left: '20em' }}
                              className="absolute inset-y-0 border-r border-dashed border-emerald-500/70 text-[15px] sm:text-[17px]"
                            >
                              <span className="absolute right-1 top-0.5 rounded bg-emerald-500/15 px-1 font-mono text-[9px] font-bold text-emerald-700">
                                20字建议
                              </span>
                            </div>
                            <div
                              style={{ left: `${DIALOGUE_HARD_OVERFLOW_LEN}em` }}
                              className="absolute inset-y-0 border-r border-dashed border-rose-500/75 text-[15px] sm:text-[17px]"
                            >
                              <span className="absolute right-1 top-0.5 rounded bg-rose-500/15 px-1 font-mono text-[9px] font-bold text-rose-700">
                                24字警戒
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Main Dialogue Text */}
                        <div className="relative min-h-[4.6rem] space-y-0.5 text-[15px] font-medium leading-[1.55] tracking-normal sm:text-[17px]">
                          {primaryLines.map((line, i) => {
                            const w = currentLine?.lineWidths[i] ?? 0;
                            const lineColor =
                              displayMode === 'jp' || currentLine?.isUntranslated
                                ? 'text-slate-700'
                                : w > DIALOGUE_HARD_OVERFLOW_LEN
                                  ? 'text-rose-700 underline decoration-rose-400 decoration-wavy'
                                  : w > (currentLine?.maxRecommendedWidth ?? 20)
                                    ? 'text-amber-900'
                                    : 'text-slate-900';
                            return (
                              <div key={i} className={`whitespace-pre-wrap break-words ${lineColor}`}>
                                {line || '\u00A0'}
                              </div>
                            );
                          })}
                        </div>

                        {/* Optional Bilingual Japanese Reference Strip */}
                        {displayMode === 'bilingual' && currentLine?.textJp && !currentLine.isUntranslated && (
                          <div className="relative mt-2 border-t border-slate-200/90 pt-1.5 text-xs leading-relaxed text-slate-500">
                            <span className="mr-1.5 rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-slate-500">
                              原文
                            </span>
                            {currentLine.textJp.replace(/\n/g, ' / ')}
                          </div>
                        )}

                        {/* Next triangle indicator */}
                        <div className="pointer-events-none absolute bottom-2 right-3 animate-bounce text-xs font-bold text-sky-500">
                          ▼
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Playback & Scrubber Controls */}
                <div className="ag-glass mt-3.5 space-y-2.5 rounded-2xl p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={currentIndex <= 0}
                        onClick={() => {
                          setAutoPlaying(false);
                          setCurrentIndex((p) => Math.max(0, p - 1));
                        }}
                        className="ag-glass-pill inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white/80 disabled:opacity-40 dark:text-slate-200"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        上一句
                      </button>
                      <button
                        type="button"
                        onClick={() => setAutoPlaying((v) => !v)}
                        className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white"
                      >
                        {autoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        {autoPlaying ? '暂停自动' : '自动播放'}
                      </button>
                      <button
                        type="button"
                        disabled={currentIndex >= parsed.lines.length - 1}
                        onClick={() => {
                          setAutoPlaying(false);
                          setCurrentIndex((p) => Math.min(parsed.lines.length - 1, p + 1));
                        }}
                        className="ag-glass-pill inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white/80 disabled:opacity-40 dark:text-slate-200"
                      >
                        下一句
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <select
                        value={autoSpeedMs}
                        onChange={(e) => setAutoSpeedMs(Number(e.target.value))}
                        className="ag-glass-input rounded-xl px-2 py-1.5 text-xs text-slate-700 dark:text-slate-200"
                        title="自动播放间隔"
                      >
                        <option value={1500}>1.5s/句</option>
                        <option value={2500}>2.5s/句</option>
                        <option value={4000}>4.0s/句</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={handleJumpNextIssue}
                      className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      跳至下一问题句 ({parsed.stats.warningLineCount})
                    </button>
                  </div>

                  {/* Progress Scrubber */}
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, parsed.lines.length - 1)}
                      value={currentIndex}
                      onChange={(e) => {
                        setAutoPlaying(false);
                        setCurrentIndex(Number(e.target.value));
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-sky-500"
                    />
                    <span className="w-16 text-right font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      L{currentLine?.csvLineNo ?? '-'}
                    </span>
                  </div>

                  {/* Current Line Lint Diagnostics */}
                  {currentLine && (currentLine.issues.length > 0 || currentLine.isTooManyLines || currentLine.isUntranslated) && (
                    <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                      <div className="font-bold">当前句（CSV 第 {currentLine.csvLineNo} 行）体检提示：</div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {currentLine.isUntranslated && <li>该句 trans 列为空，存在漏译。</li>}
                        {currentLine.isTooManyLines && (
                          <li>
                            译文共 {currentLine.zhLines.length} 行，超过游戏对话框架标准 {DIALOGUE_MAX_LINES} 行，可能遮挡底部文字。
                          </li>
                        )}
                        {currentLine.issues.map((iss, k) => (
                          <li key={k}>
                            [{iss.rule}] {iss.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Right Sidebar: Full Transcript & Quick QA Navigator */}
          <aside className="flex w-full shrink-0 flex-col border-t border-slate-200/60 bg-slate-50/45 lg:w-88 lg:border-l lg:border-t-0 dark:border-white/10 dark:bg-white/[0.02]">
            <div className="border-b border-slate-200/60 p-3.5 dark:border-white/10">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Languages className="h-3.5 w-3.5 text-sky-500" />
                  台词速览与验错导航
                </span>
                {parsed && (
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    已译 {parsed.stats.translatedLines}/{parsed.stats.totalLines}
                  </span>
                )}
              </div>

              {parsed && (
                <>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    {parsed.stats.missingCount === 0 && parsed.stats.warningLineCount === 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        全话 0 漏译 · 0 排版建议
                      </span>
                    ) : (
                      <>
                        {parsed.stats.missingCount > 0 && (
                          <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">
                            漏译 {parsed.stats.missingCount}
                          </span>
                        )}
                        {parsed.stats.overRecommendedCount > 0 && (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-300">
                            超20字 {parsed.stats.overRecommendedCount}
                          </span>
                        )}
                        {parsed.stats.hardOverflowCount > 0 && (
                          <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">
                            超24字 {parsed.stats.hardOverflowCount}
                          </span>
                        )}
                        {parsed.stats.tooManyLinesCount > 0 && (
                          <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">
                            超3行 {parsed.stats.tooManyLinesCount}
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  {/* Filter Pills */}
                  <div className="mt-2.5 grid grid-cols-4 gap-1">
                    {(
                      [
                        ['all', `全部(${parsed.lines.length})`],
                        ['issues', `问题(${parsed.stats.warningLineCount})`],
                        ['missing', `漏译(${parsed.stats.missingCount})`],
                        ['width', `超宽(${parsed.stats.overRecommendedCount})`],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setLineFilter(k)}
                        className={`rounded-lg px-1.5 py-1 text-[10px] font-semibold transition ${
                          lineFilter === k
                            ? 'ag-accent-btn text-white'
                            : 'ag-glass-pill text-slate-600 hover:bg-white/75 dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {filteredLines.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  当前筛选下无记录
                </div>
              ) : (
                filteredLines.map((line) => {
                  const active = line.index === currentIndex;
                  const hasWarn = line.issues.length > 0 || line.isTooManyLines;
                  return (
                    <button
                      key={`${line.csvLineNo}-${line.index}`}
                      ref={active ? activeRowRef : undefined}
                      type="button"
                      onClick={() => {
                        setAutoPlaying(false);
                        setCurrentIndex(line.index);
                      }}
                      className={`w-full rounded-xl border p-2.5 text-left text-xs transition ${
                        active
                          ? 'border-sky-500/70 bg-sky-500/15 ring-1 ring-sky-400/40'
                          : line.isUntranslated || line.isHardOverflow
                            ? 'border-rose-400/35 bg-rose-500/5 hover:bg-rose-500/10'
                            : hasWarn
                              ? 'border-amber-400/35 bg-amber-500/5 hover:bg-amber-500/10'
                              : 'border-slate-200/60 bg-white/60 hover:bg-white/90 dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 text-[10px]">
                        <span className="truncate font-bold text-slate-700 dark:text-slate-200">
                          #{line.index + 1}{' '}
                          {line.isSelect ? '【选项】' : line.speaker || '旁白'}
                        </span>
                        <span className="shrink-0 font-mono text-slate-400">
                          {line.maxLineWidth}字 · L{line.csvLineNo}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-2 leading-snug text-slate-800 dark:text-slate-100">
                        {line.isUntranslated ? (
                          <span className="text-rose-600 dark:text-rose-400">
                            [未译] {line.textJp.replace(/\n/g, ' / ')}
                          </span>
                        ) : (
                          line.transZh.replace(/\n/g, ' ↵ ')
                        )}
                      </div>
                      {line.issues.length > 0 && (
                        <div className="mt-1 truncate text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          ⚠ {line.issues[0].message}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
