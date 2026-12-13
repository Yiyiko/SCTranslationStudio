import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ExternalLink,
  FastForward,
  Film,
  HardDrive,
  Loader2,
  Maximize2,
  Minimize2,
  MonitorOff,
  Play,
  RotateCcw,
  Sparkles,
  UserX,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { DEFAULT_SETTINGS, fetchRawScenarioJson } from '../lib/data-service';
import { ensureDesktopAssetCacheProxy, isDesktopTauri } from '../lib/desktop-asset-cache';
import {
  buildScenarioPopupMeta,
  mergeScenarioTracksWithLines,
  parseEventTypeAndId,
  type MergeableTranslationLine,
  type MergedScenarioResult,
} from '../lib/scenario-merge';
import type { AppSettings, CatalogStoryEntry } from '../types/catalog';

interface ScenarioPlayerFrameProps {
  infoPath: string | null;
  story: CatalogStoryEntry | null;
  title: string;
  lines: readonly MergeableTranslationLine[];
  sessionKey: string;
  settings: AppSettings;
  initialLineIndex: number;
  seekRequest: { seq: number; lineIndex: number } | null;
  patchRequest: { seq: number; lineIndex: number; text: string } | null;
  onTrackLineChange: (lineIndex: number) => void;
  onFallbackToQuick: (reason?: string) => void;
  onOpenVideoExport?: () => void;
}

type RenderQualityPreset = 'performance' | 'balanced' | 'high';

type FrameStage = 'fetching_json' | 'loading_assets' | 'await_start' | 'playing' | 'ended' | 'error';

export function ScenarioPlayerFrame({
  infoPath,
  story,
  title,
  lines,
  sessionKey,
  settings,
  initialLineIndex,
  seekRequest,
  patchRequest,
  onTrackLineChange,
  onFallbackToQuick,
  onOpenVideoExport,
}: ScenarioPlayerFrameProps) {
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const linesSnapshotRef = useRef<readonly MergeableTranslationLine[]>(lines);
  linesSnapshotRef.current = lines;
  const initialLineRef = useRef<number>(initialLineIndex);
  initialLineRef.current = initialLineIndex;
  const onTrackChangeRef = useRef(onTrackLineChange);
  onTrackChangeRef.current = onTrackLineChange;

  const [reloadNonce, setReloadNonce] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [stage, setStage] = useState<FrameStage>('fetching_json');
  const [progress, setProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [failedAssetsCount, setFailedAssetsCount] = useState(0);
  const [merged, setMerged] = useState<MergedScenarioResult | null>(null);
  const [iframeReady, setIframeReady] = useState(false);
  const [loadSent, setLoadSent] = useState(false);
  const [activePreset, setActivePreset] = useState<'NORMAL' | 'AUTO' | 'FAST'>('NORMAL');
  const [renderQuality, setRenderQuality] = useState<RenderQualityPreset>('balanced');
  const [volume, setVolume] = useState(0.45);
  const [muted, setMuted] = useState(false);
  const [currentHasVoice, setCurrentHasVoice] = useState(false);
  const [debugState, setDebugState] = useState({
    greenScreen: false,
    hideSpine: false,
    hideUI: false,
  });

  const upstreamAssetBase = useMemo(
    () =>
      (settings.performanceAssetBaseUrl || DEFAULT_SETTINGS.performanceAssetBaseUrl)
        .trim()
        .replace(/\/+$/, ''),
    [settings.performanceAssetBaseUrl],
  );

  const upstreamJsonBase = useMemo(
    () =>
      (settings.cardArtBaseUrl || DEFAULT_SETTINGS.cardArtBaseUrl)
        .trim()
        .replace(/\/+$/, ''),
    [settings.cardArtBaseUrl],
  );

  const wantsDesktopCache = isDesktopTauri() && settings.enableDesktopAssetCache;
  const [resolvedAssetBase, setResolvedAssetBase] = useState<string | null>(() =>
    wantsDesktopCache ? null : upstreamAssetBase,
  );
  const [usingDesktopCache, setUsingDesktopCache] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!wantsDesktopCache) {
      setResolvedAssetBase(upstreamAssetBase);
      setUsingDesktopCache(false);
      return;
    }
    setResolvedAssetBase(null);
    void ensureDesktopAssetCacheProxy(upstreamAssetBase, upstreamJsonBase).then((info) => {
      if (!alive) return;
      if (info?.localAssetBaseUrl) {
        setResolvedAssetBase(info.localAssetBaseUrl);
        setUsingDesktopCache(true);
      } else {
        setResolvedAssetBase(upstreamAssetBase);
        setUsingDesktopCache(false);
      }
    });
    return () => {
      alive = false;
    };
  }, [wantsDesktopCache, upstreamAssetBase, upstreamJsonBase]);

  const assetBase = resolvedAssetBase ?? upstreamAssetBase;

  const iframeSrc = useMemo(
    () =>
      resolvedAssetBase
        ? `./scenario-player/index.html?embed=1&language=cn&quality=${renderQuality}&assetBase=${encodeURIComponent(resolvedAssetBase)}`
        : null,
    // Keep initial quality in URL; runtime changes use sczh:quality postMessage without reload
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedAssetBase],
  );

  const frameKey = `${sessionKey}::${assetBase}::${reloadNonce}`;

  const postToIframe = (payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const targetOrigin =
      window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
    try {
      win.postMessage(payload, targetOrigin);
    } catch {
      try {
        win.postMessage(payload, '*');
      } catch {
        // ignore detached iframe
      }
    }
  };

  // Step 1: Fetch official raw scenario JSON and merge with current CSV lines whenever session changes
  useEffect(() => {
    if (!resolvedAssetBase) return;
    let alive = true;
    setStage('fetching_json');
    setProgress(0);
    setErrorMessage('');
    setFailedAssetsCount(0);
    setMerged(null);
    setIframeReady(false);
    setLoadSent(false);
    setActivePreset('NORMAL');
    setCurrentHasVoice(false);
    setDebugState({ greenScreen: false, hideSpine: false, hideUI: false });

    if (!infoPath) {
      setStage('error');
      setErrorMessage('当前 CSV 缺少有效的 info 剧情路径，无法匹配官方演出轨道（可切回快速模式继续预览与编辑）。');
      return;
    }

    void fetchRawScenarioJson(infoPath, settings).then((raw) => {
      if (!alive) return;
      if (!raw || raw.length === 0) {
        setStage('error');
        setErrorMessage(
          `未能从素材源获取到 ${infoPath} 的官方演出轨道 JSON（可能该新卡尚未同步到素材源，可切回快速模式预览）。`,
        );
        return;
      }
      const res = mergeScenarioTracksWithLines(raw, linesSnapshotRef.current);
      setMerged(res);
      setStage('loading_assets');
    });

    return () => {
      alive = false;
    };
  }, [infoPath, settings, frameKey, resolvedAssetBase]);

  // Step 2: Listen for iframe bridge events
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (
        window.location.origin &&
        window.location.origin !== 'null' &&
        event.origin !== window.location.origin
      ) {
        return;
      }
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'sczh:ready') {
        setIframeReady(true);
      } else if (msg.type === 'sczh:progress' && typeof msg.progress === 'number') {
        setProgress(Math.max(0, Math.min(100, msg.progress)));
      } else if (msg.type === 'sczh:awaitStart') {
        setProgress(100);
        setFailedAssetsCount(typeof msg.failedCount === 'number' ? msg.failedCount : 0);
        setStage('await_start');
      } else if (msg.type === 'sczh:started') {
        setStage('playing');
      } else if (msg.type === 'sczh:track') {
        if (typeof msg.hasVoice === 'boolean') {
          setCurrentHasVoice(msg.hasVoice);
        }
        if (typeof msg.lineIndex === 'number' && msg.lineIndex >= 0) {
          onTrackChangeRef.current(msg.lineIndex);
        }
      } else if (msg.type === 'sczh:debugState' && msg.state && typeof msg.state === 'object') {
        const s = msg.state as Record<string, unknown>;
        setDebugState({
          greenScreen: Boolean(s.greenScreen),
          hideSpine: Boolean(s.hideSpine),
          hideUI: Boolean(s.hideUI),
        });
      } else if (msg.type === 'sczh:ended') {
        setStage('ended');
      } else if (msg.type === 'sczh:error') {
        setStage('error');
        setErrorMessage(typeof msg.message === 'string' ? msg.message : '演出播放器运行出错');
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Track native Fullscreen state cleanly
  useEffect(() => {
    const syncFs = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ??
        null;
      setIsFullscreen(Boolean(fsEl && stageBoxRef.current && fsEl === stageBoxRef.current));
    };
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    const box = stageBoxRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      } else if (box) {
        if (box.requestFullscreen) await box.requestFullscreen();
        else if (box.webkitRequestFullscreen) await box.webkitRequestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  // Step 3: Once BOTH raw scenario JSON is merged AND iframe signaled ready, push `sczh:load`
  useEffect(() => {
    if (!merged || !iframeReady || loadSent) return;
    const parsedId = parseEventTypeAndId(infoPath);
    const meta = buildScenarioPopupMeta(story, title);
    const startTrackIdx = merged.lineToTrackIndex.get(initialLineRef.current) ?? 0;

    setLoadSent(true);
    postToIframe({
      type: 'sczh:load',
      tracks: merged.tracks,
      eventType: parsedId?.eventType ?? 'produce_events',
      eventId: parsedId?.eventId ?? '',
      language: 'cn',
      meta,
      initialTrackIndex: startTrackIdx,
      masterVolume: muted ? 0 : volume,
    });
  }, [merged, iframeReady, loadSent, infoPath, story, title, muted, volume]);

  // Step 4: Seek when user clicks a specific line in the sidebar
  useEffect(() => {
    if (!seekRequest || !merged || stage !== 'playing') return;
    const targetTrack = merged.lineToTrackIndex.get(seekRequest.lineIndex);
    if (typeof targetTrack === 'number') {
      postToIframe({ type: 'sczh:seek', trackIndex: targetTrack });
    }
  }, [seekRequest, merged, stage]);

  // Step 5: Live-patch edited text into active Pixi canvas without restarting episode
  useEffect(() => {
    if (!patchRequest || !loadSent) return;
    postToIframe({
      type: 'sczh:patchText',
      lineIndex: patchRequest.lineIndex,
      text: patchRequest.text,
    });
  }, [patchRequest, loadSent]);

  const handleControl = (preset: 'NORMAL' | 'AUTO' | 'FAST' | 'LOG') => {
    if (preset !== 'LOG') setActivePreset(preset);
    postToIframe({ type: 'sczh:control', preset });
  };

  const handleVolumeChange = (nextVol: number, nextMuted: boolean) => {
    setVolume(nextVol);
    setMuted(nextMuted);
    postToIframe({ type: 'sczh:volume', master: nextMuted ? 0 : nextVol });
  };

  const handleDebugAction = (
    action: 'greenScreen' | 'hideSpine' | 'hideUI' | 'resetVisuals' | 'replayVoice',
  ) => {
    postToIframe({ type: 'sczh:debug', action });
  };

  const hasAnyRecordingToggle =
    debugState.greenScreen || debugState.hideSpine || debugState.hideUI;

  if (stage === 'error') {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl border border-amber-400/35 bg-slate-900/95 p-6 text-center text-slate-200 shadow-2xl">
        <AlertTriangle className="h-9 w-9 text-amber-400" />
        <p className="mt-3 max-w-md text-xs leading-relaxed font-medium">{errorMessage}</p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重试加载
          </button>
          <button
            type="button"
            onClick={() => onFallbackToQuick()}
            className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white"
          >
            切回快速模式
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* 16:9 Live Pixi + Spine iframe Stage (supports true native Fullscreen) */}
      <div
        ref={stageBoxRef}
        className={`relative w-full overflow-hidden bg-[#080a14] ${
          isFullscreen
            ? 'h-screen w-screen rounded-none'
            : 'aspect-video rounded-2xl shadow-2xl ring-1 ring-black/20 dark:ring-white/15'
        }`}
      >
        {iframeSrc && (
          <iframe
            key={frameKey}
            ref={iframeRef}
            src={iframeSrc}
            title="ShinyScenarioViewer 完整演出播放器"
            allow="autoplay; fullscreen"
            allowFullScreen
            className="h-full w-full border-0"
          />
        )}

        {/* Subtle auto-dimmed exit-fullscreen button while in fullscreen */}
        {isFullscreen && (
          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="absolute right-4 top-4 z-20 inline-flex items-center gap-1.5 rounded-xl bg-black/65 px-3 py-1.5 text-xs font-semibold text-white opacity-25 backdrop-blur-md transition hover:opacity-100"
            title="退出全屏播放 (Esc)"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            退出全屏
          </button>
        )}

        {/* Loading overlay while fetching JSON or streaming Spine/audio assets */}
        {(stage === 'fetching_json' || stage === 'loading_assets') && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#080a14]/90 px-6 text-center text-slate-200 backdrop-blur-sm">
            <Loader2 className="h-8 w-8 animate-spin text-sky-400" />
            <p className="mt-3 text-xs font-semibold">
              {stage === 'fetching_json'
                ? '正在拉取官方演出轨道 JSON 并注入当前译文...'
                : `正在流式加载演出素材（背景 / Spine 立绘 / 语音 / BGM）… ${progress}%`}
            </p>
            {stage === 'loading_assets' && (
              <div className="mt-2.5 h-1.5 w-56 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-sky-400 transition-all duration-200"
                  style={{ width: `${Math.max(4, progress)}%` }}
                />
              </div>
            )}
            <p className="mt-2 text-[10px] text-slate-400">
              {usingDesktopCache
                ? '已启用桌面端本地磁盘缓存，已看过的立绘/音频下次将秒级加载'
                : `首次加载某话素材需数秒，素材源：${upstreamAssetBase}`}
            </p>
          </div>
        )}

        {/* Ended replay overlay CTA */}
        {stage === 'ended' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="pointer-events-auto ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-xl"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重新播放本话演出
            </button>
          </div>
        )}
      </div>

      {/* Compact Performance Controls & Attribution Bar */}
      <div className="ag-glass flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => handleControl('NORMAL')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition disabled:opacity-40 ${
              activePreset === 'NORMAL'
                ? 'ag-accent-btn text-white'
                : 'ag-glass-pill text-slate-600 dark:text-slate-300'
            }`}
          >
            手动
          </button>
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => handleControl('AUTO')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition disabled:opacity-40 ${
              activePreset === 'AUTO'
                ? 'ag-accent-btn text-white'
                : 'ag-glass-pill text-slate-600 dark:text-slate-300'
            }`}
          >
            <Play className="h-3 w-3" />
            自动
          </button>
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => handleControl('FAST')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition disabled:opacity-40 ${
              activePreset === 'FAST'
                ? 'ag-accent-btn text-white'
                : 'ag-glass-pill text-slate-600 dark:text-slate-300'
            }`}
          >
            <FastForward className="h-3 w-3" />
            快进
          </button>
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => handleControl('LOG')}
            className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold text-slate-600 hover:bg-white/80 disabled:opacity-40 dark:text-slate-300"
            title="打开游戏内对话日志与语音重播"
          >
            <BookOpen className="h-3 w-3" />
            日志
          </button>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-slate-600 hover:bg-white/80 dark:text-slate-300"
            title="重新从头加载演出"
          >
            <RotateCcw className="h-3 w-3" />
            重播
          </button>
          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
            title={isFullscreen ? '退出全屏播放' : '全屏播放完整演出（支持 Esc 退出）'}
          >
            {isFullscreen ? (
              <Minimize2 className="h-3 w-3" />
            ) : (
              <Maximize2 className="h-3 w-3" />
            )}
            {isFullscreen ? '退出全屏' : '全屏'}
          </button>
          <button
            type="button"
            onClick={() => {
              const order: RenderQualityPreset[] = ['performance', 'balanced', 'high'];
              const next = order[(order.indexOf(renderQuality) + 1) % order.length];
              setRenderQuality(next);
              postToIframe({ type: 'sczh:quality', quality: next });
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              renderQuality === 'high'
                ? 'bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300'
                : 'ag-glass-pill text-slate-600 hover:bg-white/80 dark:text-slate-300'
            }`}
            title="点击切换演出清晰度档位：流畅(1x) / 均衡(1.5x) / 高清(2.5x)"
          >
            <Sparkles className="h-3 w-3 text-amber-500" />
            {renderQuality === 'high' ? '高清' : renderQuality === 'performance' ? '流畅' : '均衡'}
          </button>
          {onOpenVideoExport && (
            <button
              type="button"
              onClick={onOpenVideoExport}
              className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/45 bg-fuchsia-500/12 px-2.5 py-1 font-semibold text-fuchsia-700 hover:bg-fuchsia-500/22 dark:text-fuchsia-300"
              title="无 OBS 后台离线直出 1080p MP4 视频与 Aegisub .ass 字幕"
            >
              <Video className="h-3 w-3" />
              直出 MP4 / ASS
            </button>
          )}

          <span className="mx-0.5 hidden h-3.5 w-px bg-slate-300/60 sm:inline-block dark:bg-white/15" />

          {/* Recording & Voice Proofreading Helpers */}
          <button
            type="button"
            disabled={stage !== 'playing' || !currentHasVoice}
            onClick={() => handleDebugAction('replayVoice')}
            className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-slate-600 hover:bg-white/80 disabled:opacity-35 dark:text-slate-300"
            title={currentHasVoice ? '重播当前句角色语音' : '当前句无角色语音'}
          >
            <Volume2 className="h-3 w-3 text-sky-500" />
            重播语音
          </button>
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => handleDebugAction('greenScreen')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition disabled:opacity-40 ${
              debugState.greenScreen
                ? 'bg-emerald-500 text-white shadow-sm'
                : 'ag-glass-pill text-slate-600 hover:bg-white/80 dark:text-slate-300'
            }`}
            title="切换绿幕抠像背景 (快捷键 F2)"
          >
            <Film className="h-3 w-3" />
            绿幕
          </button>
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => handleDebugAction('hideSpine')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition disabled:opacity-40 ${
              debugState.hideSpine
                ? 'bg-amber-500 text-white shadow-sm'
                : 'ag-glass-pill text-slate-600 hover:bg-white/80 dark:text-slate-300'
            }`}
            title="隐藏 Spine 角色立绘 (快捷键 F3)"
          >
            <UserX className="h-3 w-3" />
            隐立绘
          </button>
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => handleDebugAction('hideUI')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition disabled:opacity-40 ${
              debugState.hideUI
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'ag-glass-pill text-slate-600 hover:bg-white/80 dark:text-slate-300'
            }`}
            title="隐藏对话框与界面按钮，适合纯画面录屏 (快捷键 F4)"
          >
            <MonitorOff className="h-3 w-3" />
            隐UI
          </button>
          {hasAnyRecordingToggle && (
            <button
              type="button"
              disabled={stage !== 'playing'}
              onClick={() => handleDebugAction('resetVisuals')}
              className="rounded-lg bg-rose-500/15 px-2 py-1 font-semibold text-rose-600 hover:bg-rose-500/25 dark:text-rose-300"
              title="复位全部录屏视觉开关 (快捷键 F1)"
            >
              复位
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Volume Control */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleVolumeChange(volume, !muted)}
              className="rounded-lg p-1 text-slate-500 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
              title={muted ? '取消静音' : '静音'}
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-3.5 w-3.5 text-rose-500" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-sky-500" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => handleVolumeChange(Number(e.target.value), false)}
              className="h-1 w-16 cursor-pointer accent-sky-500"
              title="演出总音量"
            />
          </div>

          {usingDesktopCache && (
            <span
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
              title="桌面端本地磁盘缓存已激活：Spine/背景/语音自动落盘复读免重复下载"
            >
              <HardDrive className="h-2.5 w-2.5" />
              本地缓存
            </span>
          )}
          {merged && merged.unmatchedTrackCount > 0 && (
            <span
              className="rounded-lg bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
              title="部分官方轨道未在当前 CSV 中找到对应行，已自动显示日文原文"
            >
              {merged.unmatchedTrackCount} 句未对位
            </span>
          )}
          {failedAssetsCount > 0 && (
            <span
              className="rounded-lg bg-slate-500/15 px-2 py-0.5 text-[10px] text-slate-500 dark:text-slate-400"
              title="部分非关键素材加载失败，已自动降级跳过"
            >
              {failedAssetsCount} 项素材跳过
            </span>
          )}

          <a
            href="https://github.com/AsaHikari/ShinyScenarioViewer"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-sky-500"
            title="播放器内核基于 AsaHikari/ShinyScenarioViewer (AGPL-3.0-only)"
          >
            ShinyScenarioViewer (AGPL)
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
