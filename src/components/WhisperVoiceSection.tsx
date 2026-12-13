import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Headphones,
  Loader2,
  RefreshCw,
  Volume2,
} from 'lucide-react';
import { fetchWhisperVoicesForCard, triggerFileDownload } from '../lib/data-service';
import type {
  AppSettings,
  CatalogChapterGroup,
  WhisperVoiceTrack,
} from '../types/catalog';

interface WhisperVoiceSectionProps {
  chapter: CatalogChapterGroup;
  settings: AppSettings;
  onTracksLoaded?: (count: number) => void;
  onToast: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WhisperVoiceSection({
  chapter,
  settings,
  onTracksLoaded,
  onToast,
}: WhisperVoiceSectionProps) {
  const isSupportCard = chapter.subCategory === 's_card' && Boolean(chapter.cardCode);
  const [tracks, setTracks] = useState<WhisperVoiceTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [autoNext, setAutoNext] = useState(true);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const shouldAutoPlayRef = useRef(false);

  const loadTracks = useCallback(
    async (bustCache = false) => {
      if (!isSupportCard || !chapter.cardCode) {
        setTracks([]);
        onTracksLoaded?.(0);
        return;
      }
      setLoading(true);
      try {
        const list = await fetchWhisperVoicesForCard(chapter.cardCode, settings, bustCache);
        setTracks(list);
        setActiveIndex(0);
        onTracksLoaded?.(list.length);
      } finally {
        setLoading(false);
      }
    },
    [chapter.cardCode, isSupportCard, onTracksLoaded, settings],
  );

  useEffect(() => {
    shouldAutoPlayRef.current = false;
    void loadTracks(false);
  }, [chapter.chapterKey, loadTracks]);

  const activeTrack = tracks[activeIndex] ?? null;

  useEffect(() => {
    if (!shouldAutoPlayRef.current || !audioRef.current) return;
    shouldAutoPlayRef.current = false;
    void audioRef.current.play().catch(() => {
      // Ignore browser autoplay policy rejection
    });
  }, [activeTrack?.url]);

  if (!isSupportCard || (!loading && tracks.length === 0)) {
    return null;
  }

  if (loading && tracks.length === 0) {
    return (
      <div className="ag-glass-card flex items-center gap-2 rounded-2xl px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-fuchsia-500" />
        <span>正在检查该 S 卡是否已归档耳语语音...</span>
      </div>
    );
  }

  const totalBytes = tracks.reduce((sum, t) => sum + t.size, 0);

  const handleSelectTrack = (idx: number, autoPlay = true) => {
    setActiveIndex(idx);
    shouldAutoPlayRef.current = autoPlay;
  };

  const handleAudioEnded = () => {
    if (!autoNext) return;
    if (activeIndex + 1 < tracks.length) {
      shouldAutoPlayRef.current = true;
      setActiveIndex(activeIndex + 1);
    }
  };

  const handleDownloadTrack = async (track: WhisperVoiceTrack) => {
    setDownloadingName(track.filename);
    try {
      const resp = await fetch(track.url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const safeName = `${chapter.cardCode || 'whisper'}_${track.filename}`;
      triggerFileDownload(blob, safeName);
      onToast(`已下载耳语音频：${safeName}`);
    } catch (e) {
      onToast(`下载失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDownloadingName(null);
    }
  };

  return (
    <div className="ag-glass-card rounded-2xl border border-fuchsia-400/35 bg-gradient-to-br from-fuchsia-500/8 via-transparent to-sky-500/8 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300">
            <Headphones className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                S 卡耳语语音 · Whisper Voice
              </h3>
              <span className="rounded-full bg-fuchsia-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-fuchsia-700 dark:text-fuchsia-300">
                共 {tracks.length} 轨 · {formatBytes(totalBytes)}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              来自自有 R2 网关高速流式播放（支持拖动进度条与单轨保存）
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={autoNext}
              onChange={(e) => setAutoNext(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-fuchsia-500"
            />
            自动连播
          </label>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadTracks(true)}
            className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-white/75 disabled:opacity-50 dark:text-slate-300"
            title="刷新耳语语音列表"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {activeTrack && (
        <div className="mt-3 rounded-xl border border-slate-200/70 bg-white/70 p-3 dark:border-white/10 dark:bg-slate-950/45">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-fuchsia-500" />
              <span className="truncate">
                #{activeIndex + 1} {activeTrack.title}
              </span>
            </span>
            <span className="shrink-0 font-mono text-[11px] text-slate-400">
              {activeTrack.filename} · {formatBytes(activeTrack.size)}
            </span>
          </div>
          <audio
            ref={audioRef}
            key={activeTrack.url}
            src={activeTrack.url}
            controls
            preload="metadata"
            onEnded={handleAudioEnded}
            className="h-9 w-full"
          />
        </div>
      )}

      <div className="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
        {tracks.map((track, idx) => {
          const isActive = idx === activeIndex;
          const isDownloading = downloadingName === track.filename;
          return (
            <div
              key={track.relPath}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                isActive
                  ? 'border-fuchsia-400/50 bg-fuchsia-500/12 text-fuchsia-950 dark:text-fuchsia-100'
                  : 'border-slate-200/60 bg-white/45 text-slate-700 hover:bg-white/75 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10'
              }`}
            >
              <button
                type="button"
                onClick={() => handleSelectTrack(idx, true)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span
                  className={`inline-flex h-5 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-bold ${
                    isActive
                      ? 'bg-fuchsia-600 text-white'
                      : 'bg-slate-200/80 text-slate-600 dark:bg-white/10 dark:text-slate-300'
                  }`}
                >
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span className="truncate font-medium">{track.title}</span>
                <span className="shrink-0 font-mono text-[10px] text-slate-400">
                  {formatBytes(track.size)}
                </span>
              </button>
              <button
                type="button"
                disabled={isDownloading}
                onClick={() => void handleDownloadTrack(track)}
                className="ag-glass-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-white disabled:opacity-45 dark:text-slate-200 dark:hover:bg-white/15"
                title={`下载 ${track.filename}`}
              >
                {isDownloading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Download className="h-3 w-3 text-sky-500" />
                )}
                下载
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
