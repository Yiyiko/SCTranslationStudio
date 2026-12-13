import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  Film,
  Loader2,
  Sparkles,
  Subtitles,
  Video,
  X,
} from 'lucide-react';
import type { AssSubtitleMode } from '../lib/ass-subtitle';
import { triggerFileDownload } from '../lib/data-service';
import {
  checkWebCodecsVideoSupport,
  runOfflineScenarioExport,
  VIDEO_EXPORT_PRESETS,
  type OfflineExportProgress,
  type OfflineExportResult,
  type VideoExportPresetKey,
  type VideoExportTargetMode,
  type VideoStageLanguage,
} from '../lib/offline-video-exporter';
import type { MergeableTranslationLine } from '../lib/scenario-merge';
import type { AppSettings } from '../types/catalog';

interface VideoExportModalProps {
  open: boolean;
  infoPath: string | null;
  title: string;
  fileStem: string;
  lines: readonly MergeableTranslationLine[];
  settings: AppSettings;
  allowChineseTrans: boolean;
  chineseRestrictReason?: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VideoExportModal({
  open,
  infoPath,
  title,
  fileStem,
  lines,
  settings,
  allowChineseTrans,
  chineseRestrictReason,
  onClose,
  onToast,
}: VideoExportModalProps) {
  const caps = useMemo(() => checkWebCodecsVideoSupport(), []);
  const [targetMode, setTargetMode] = useState<VideoExportTargetMode>(
    caps.video ? 'mp4_and_ass' : 'ass_only',
  );
  const [presetKey, setPresetKey] = useState<VideoExportPresetKey>('1080p60');
  const [stageLanguage, setStageLanguage] = useState<VideoStageLanguage>(
    allowChineseTrans ? 'cn' : 'ja',
  );
  const [hideDialogueBox, setHideDialogueBox] = useState(false);
  const [subtitleMode, setSubtitleMode] = useState<AssSubtitleMode>(
    allowChineseTrans ? 'zh' : 'blank',
  );
  const [useCharacterColors, setUseCharacterColors] = useState(true);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<OfflineExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<OfflineExportResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setResult(null);
    setProgress(null);
    if (!allowChineseTrans) {
      setStageLanguage('ja');
      setSubtitleMode('blank');
    } else {
      setStageLanguage('cn');
      setSubtitleMode('zh');
    }
  }, [open, infoPath, allowChineseTrans]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const isAssOnly = targetMode === 'ass_only';
  const showSubtitleOptions = targetMode === 'mp4_and_ass' || targetMode === 'ass_only';

  const handleStartExport = async () => {
    if (!infoPath || busy) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setErrorMsg('');
    setResult(null);
    setProgress({ phase: 'starting', progress: 0, detail: '正在启动离屏确定性渲染...' });

    const effectiveStageLanguage: VideoStageLanguage = allowChineseTrans ? stageLanguage : 'ja';
    const effectiveSubtitleMode: AssSubtitleMode = allowChineseTrans ? subtitleMode : 'blank';
    const safeLines = allowChineseTrans
      ? lines
      : lines.map((line) => ({ ...line, trans: '' }));

    try {
      const res = await runOfflineScenarioExport({
        infoPath,
        title,
        fileStem,
        lines: safeLines,
        settings,
        targetMode,
        presetKey,
        stageLanguage: effectiveStageLanguage,
        hideDialogueBox,
        subtitleMode: effectiveSubtitleMode,
        useCharacterColors,
        signal: ctrl.signal,
        onProgress: setProgress,
      });
      setResult(res);
      onToast(
        res.mp4Blob
          ? `离线直出完成（${res.durationSec.toFixed(1)}s · ${formatSize(res.mp4Blob.size)}），点击下方保存！`
          : `ASS 字幕生成完成（共 ${res.assEventCount} 条精确时间轴）！`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="ag-glass-strong flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-2xl bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300">
              <Video className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                无 OBS 后台离线直出 MP4 &amp; ASS 字幕
              </h3>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {title} · 纯浏览器 WebCodecs 虚拟时钟逐帧渲染，无需安装 FFmpeg / OBS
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

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 text-xs">
          {!allowChineseTrans && (
            <div className="flex items-start gap-2 rounded-2xl border border-sky-400/45 bg-sky-500/10 p-3 text-sky-900 dark:text-sky-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
              <div>
                <div className="font-semibold">当前开放「日文原版视频 / 纯净无框 / 空白时间轴 ASS」直接导出</div>
                <div className="mt-0.5 opacity-85">
                  {chineseRestrictReason ||
                    '中文译文画面与中文字幕仅限该话人工译文上传者本人或管理员导出（AI 翻译暂不支持）。'}
                </div>
              </div>
            </div>
          )}

          {!caps.video && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-400/45 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                当前浏览器未开放 WebCodecs <code>VideoEncoder</code>，暂不可直出 MP4（请使用 Edge / Chrome 或 Windows 桌面端），但仍可正常使用「极速仅导出 ASS 字幕」。
              </div>
            </div>
          )}

          {/* Export Target */}
          <div>
            <div className="mb-1.5 font-semibold text-slate-700 dark:text-slate-200">导出内容</div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { key: 'mp4_and_ass' as const, label: 'MP4 + ASS', desc: '视频与外挂字幕同出', disabled: !caps.video },
                { key: 'mp4_only' as const, label: '仅直出 MP4', desc: '只渲染封装成片', disabled: !caps.video },
                { key: 'ass_only' as const, label: '极速仅 ASS', desc: '数秒生成精准时间轴', disabled: false },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  disabled={busy || opt.disabled}
                  onClick={() => setTargetMode(opt.key)}
                  className={`rounded-2xl border p-2.5 text-left transition disabled:opacity-40 ${
                    targetMode === opt.key
                      ? 'border-fuchsia-400 bg-fuchsia-500/12 text-fuchsia-950 dark:text-fuchsia-100'
                      : 'border-slate-200/70 bg-white/50 text-slate-700 hover:bg-white/80 dark:border-white/10 dark:bg-white/5 dark:text-slate-200'
                  }`}
                >
                  <div className="font-bold">{opt.label}</div>
                  <div className="mt-0.5 text-[10px] opacity-75">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Resolution & FPS Preset */}
          {!isAssOnly && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                <Film className="h-3.5 w-3.5 text-sky-500" />
                视频画质与帧率
              </div>
              <div className="space-y-1.5">
                {VIDEO_EXPORT_PRESETS.map((p) => (
                  <label
                    key={p.key}
                    className={`flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 transition ${
                      presetKey === p.key
                        ? 'border-sky-400/60 bg-sky-500/10 text-slate-900 dark:text-white'
                        : 'border-slate-200/60 bg-white/40 text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="export-preset"
                        disabled={busy}
                        checked={presetKey === p.key}
                        onChange={() => setPresetKey(p.key)}
                        className="accent-sky-500"
                      />
                      <span className="font-semibold">{p.label}</span>
                    </div>
                    <span className="font-mono text-[10px] opacity-75">{p.desc}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Stage Dialogue Appearance */}
          {!isAssOnly && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-2xl border border-slate-200/60 bg-white/40 p-3 dark:border-white/10 dark:bg-white/5">
                <div className="mb-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  画面对话框文字
                </div>
                <div className="flex gap-1.5">
                  {[
                    { key: 'cn' as const, label: '中文译文', locked: !allowChineseTrans },
                    { key: 'ja' as const, label: '日文原版', locked: false },
                  ].map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      disabled={busy || hideDialogueBox || item.locked}
                      onClick={() => setStageLanguage(item.key)}
                      title={item.locked ? chineseRestrictReason : undefined}
                      className={`flex-1 rounded-xl px-2.5 py-1.5 font-semibold transition disabled:opacity-40 ${
                        stageLanguage === item.key && !hideDialogueBox
                          ? 'ag-accent-btn text-white'
                          : 'ag-glass-pill text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex cursor-pointer flex-col justify-center rounded-2xl border border-slate-200/60 bg-white/40 p-3 dark:border-white/10 dark:bg-white/5">
                <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={hideDialogueBox}
                    onChange={(e) => setHideDialogueBox(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-fuchsia-500"
                  />
                  纯净无框画面（隐藏对话框）
                </div>
                <span className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  适合二创 / 配合外挂 ASS 压制自定义字幕样式
                </span>
              </label>
            </div>
          )}

          {/* ASS Subtitle Options */}
          {showSubtitleOptions && (
            <div className="rounded-2xl border border-slate-200/60 bg-white/40 p-3.5 dark:border-white/10 dark:bg-white/5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  <Subtitles className="h-3.5 w-3.5 text-fuchsia-500" />
                  Aegisub `.ass` 字幕设置（3840×2160）
                </span>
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
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { key: 'zh' as const, label: '中文译文', locked: !allowChineseTrans },
                  { key: 'bilingual' as const, label: '中日双语', locked: !allowChineseTrans },
                  { key: 'blank' as const, label: '空白时间轴', locked: false },
                ].map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    disabled={busy || m.locked}
                    onClick={() => setSubtitleMode(m.key)}
                    title={m.locked ? chineseRestrictReason : undefined}
                    className={`rounded-xl px-2.5 py-1.5 font-semibold transition disabled:opacity-40 ${
                      subtitleMode === m.key
                        ? 'bg-fuchsia-600 text-white shadow-sm'
                        : 'ag-glass-pill text-slate-600 hover:bg-white/80 dark:text-slate-300'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Progress Bar */}
          {progress && (
            <div className="rounded-2xl border border-sky-400/35 bg-sky-500/8 p-3.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-sky-900 dark:text-sky-100">
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />}
                  {progress.detail}
                </span>
                <span className="font-mono font-bold text-sky-600 dark:text-sky-300">
                  {progress.progress}%
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 via-fuchsia-500 to-emerald-400 transition-all duration-200"
                  style={{ width: `${progress.progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Error Banner */}
          {errorMsg && (
            <div className="rounded-2xl border border-rose-400/45 bg-rose-500/10 p-3 text-rose-700 dark:text-rose-200">
              导出失败：{errorMsg}
            </div>
          )}

          {/* Completed Downloads */}
          {result && (
            <div className="space-y-2.5 rounded-2xl border border-emerald-400/45 bg-emerald-500/10 p-4 text-emerald-950 dark:text-emerald-100">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>
                  导出完成！总时长 {result.durationSec.toFixed(1)}s（{result.encodedFrames} 帧 @{' '}
                  {result.fps}fps
                  {result.assContent ? ` · ${result.assEventCount} 条字幕` : ''}）
                </span>
              </div>
              {result.mp4Blob && !result.hasEmbeddedAudio && result.wavBlob && (
                <p className="text-[11px] text-amber-800 dark:text-amber-200">
                  提示：当前浏览器不支持 WebCodecs AAC 编码，已额外生成无损 48kHz `.wav` 伴音供剪辑软件合流。
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {result.mp4Blob && result.mp4Filename && (
                  <button
                    type="button"
                    onClick={() => triggerFileDownload(result.mp4Blob!, result.mp4Filename!)}
                    className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    保存 MP4 视频 ({formatSize(result.mp4Blob.size)})
                  </button>
                )}
                {result.assContent && result.assFilename && (
                  <button
                    type="button"
                    onClick={() =>
                      triggerFileDownload(
                        new Blob([result.assContent!], { type: 'text/plain;charset=utf-8' }),
                        result.assFilename!,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-3.5 py-2 text-xs font-semibold text-white shadow hover:bg-fuchsia-700"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    保存 ASS 字幕 ({result.assEventCount} 句)
                  </button>
                )}
                {result.wavBlob && result.wavFilename && (
                  <button
                    type="button"
                    onClick={() => triggerFileDownload(result.wavBlob!, result.wavFilename!)}
                    className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    保存 WAV 伴音 ({formatSize(result.wavBlob.size)})
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Pinned Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200/60 px-6 py-3.5 dark:border-white/10">
          <span className="text-[11px] text-slate-400">
            实时使用当前编辑器最新译文，无需先提交 GitHub
          </span>
          <div className="flex items-center gap-2">
            {busy ? (
              <button
                type="button"
                onClick={handleCancel}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-rose-700"
              >
                取消导出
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
                  disabled={!infoPath || (targetMode !== 'ass_only' && !caps.video)}
                  onClick={() => void handleStartExport()}
                  className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                >
                  <Video className="h-3.5 w-3.5" />
                  {result ? '重新导出' : isAssOnly ? '开始生成 ASS' : '开始后台直出'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
