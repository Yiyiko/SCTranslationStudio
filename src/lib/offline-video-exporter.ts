import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { AppSettings, AuthSession, CatalogStoryEntry } from '../types/catalog';
import {
  generateAssSubtitle,
  type AssSubtitleMode,
  type SubtitleFrameChange,
  type SubtitleTrackLine,
} from './ass-subtitle';
import { DEFAULT_SETTINGS, fetchRawScenarioJson } from './data-service';
import { ensureDesktopAssetCacheProxy, isDesktopTauri } from './desktop-asset-cache';
import {
  mergeScenarioTracksWithLines,
  type MergeableTranslationLine,
} from './scenario-merge';

export type VideoExportPresetKey = '1080p60' | '1080p30' | '720p30';
export type VideoExportTargetMode = 'mp4_and_ass' | 'mp4_only' | 'ass_only';
export type VideoStageLanguage = 'cn' | 'ja';

export interface VideoExportPresetSpec {
  key: VideoExportPresetKey;
  label: string;
  desc: string;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
}

export const VIDEO_EXPORT_PRESETS: readonly VideoExportPresetSpec[] = [
  {
    key: '1080p60',
    label: '1080p 60fps（B站推荐）',
    desc: '1920×1080 · 60fps · 16 Mbps H.264 + AAC',
    width: 1920,
    height: 1080,
    fps: 60,
    bitrate: 16_000_000,
  },
  {
    key: '1080p30',
    label: '1080p 30fps（均衡体积）',
    desc: '1920×1080 · 30fps · 10 Mbps H.264 + AAC',
    width: 1920,
    height: 1080,
    fps: 30,
    bitrate: 10_000_000,
  },
  {
    key: '720p30',
    label: '720p 30fps（极速轻量）',
    desc: '1280×720 · 30fps · 6 Mbps H.264 + AAC',
    width: 1280,
    height: 720,
    fps: 30,
    bitrate: 6_000_000,
  },
];

export interface OfflineExportRequest {
  infoPath: string;
  title: string;
  fileStem: string;
  lines: readonly MergeableTranslationLine[];
  settings: AppSettings;
  targetMode: VideoExportTargetMode;
  presetKey: VideoExportPresetKey;
  stageLanguage: VideoStageLanguage;
  hideDialogueBox: boolean;
  subtitleMode: AssSubtitleMode;
  useCharacterColors: boolean;
  signal?: AbortSignal;
  onProgress?: (ev: OfflineExportProgress) => void;
}

export interface OfflineExportProgress {
  phase: string;
  progress: number;
  detail: string;
  frame?: number;
  durationSec?: number;
}

export interface OfflineExportResult {
  mp4Blob: Blob | null;
  mp4Filename: string | null;
  assContent: string | null;
  assFilename: string | null;
  assEventCount: number;
  wavBlob: Blob | null;
  wavFilename: string | null;
  encodedFrames: number;
  fps: number;
  durationSec: number;
  hasEmbeddedAudio: boolean;
}

export interface VideoExportPermission {
  /** Whether exporting Chinese translation (stage CN / zh & bilingual ASS) is allowed. */
  allowed: boolean;
  /** Explicit alias of `allowed` for Chinese translation export. */
  allowChineseTrans: boolean;
  /** Whether Japanese raw video & blank-timeline ASS export is allowed (owner-only). */
  allowJapaneseRaw: boolean;
  reason: string;
}

export type StoryExportSourceKind = 'local' | 'human' | 'ai' | 'template' | null | undefined;

export const PRIMARY_VIDEO_EXPORT_OWNER_LOGIN = 'yiyiko';
const OWNER_VIDEO_EXPORT_STORAGE_KEY = 'sczh-studio-owner-video-export';

export function isVideoExportOwner(session: AuthSession | null | undefined): boolean {
  const login = session?.user?.login?.trim().toLowerCase();
  return Boolean(login && login === PRIMARY_VIDEO_EXPORT_OWNER_LOGIN);
}

export function loadAdminVideoExportEnabled(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(OWNER_VIDEO_EXPORT_STORAGE_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

export function saveAdminVideoExportEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(OWNER_VIDEO_EXPORT_STORAGE_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function isAiTranslatedStory(
  story: CatalogStoryEntry | null,
  sourceKind?: StoryExportSourceKind,
): boolean {
  if (sourceKind === 'ai') return true;
  if (sourceKind === 'local') return false;
  if (!story) return false;
  return story.status === 'ai_only' || story.ownershipSource === 'ai';
}

/**
 * Video & ASS export rules:
 * 1. Strictly private to the primary project owner (`Yiyiko`) AND only active when explicitly
 *    toggled on in the Admin Console (`ownerFeatureEnabled === true`). Invisible to all other users.
 * 2. When enabled for the owner, Japanese raw video is allowed for any story, while AI-translated
 *    and untranslated stories keep Chinese translation export disabled.
 */
export function evaluateVideoExportPermission(params: {
  story: CatalogStoryEntry | null;
  session: AuthSession | null | undefined;
  isAdmin: boolean;
  ownerFeatureEnabled?: boolean;
  sourceKind?: StoryExportSourceKind;
}): VideoExportPermission {
  const { story, session, isAdmin, ownerFeatureEnabled = false, sourceKind } = params;
  if (!isAdmin || !isVideoExportOwner(session) || !ownerFeatureEnabled) {
    return {
      allowed: false,
      allowChineseTrans: false,
      allowJapaneseRaw: false,
      reason: '视频导出功能仅限站长本人在管理员面板开启后使用',
    };
  }
  if (isAiTranslatedStory(story, sourceKind)) {
    return {
      allowed: false,
      allowChineseTrans: false,
      allowJapaneseRaw: true,
      reason: 'AI 翻译暂不支持导出中文译文（可导出日文原版视频或空白时间轴）',
    };
  }
  if (story && story.status === 'untranslated' && sourceKind !== 'local') {
    return {
      allowed: false,
      allowChineseTrans: false,
      allowJapaneseRaw: true,
      reason: '该话暂无人工中文译文（可导出日文原版视频或空白时间轴）',
    };
  }
  return {
    allowed: true,
    allowChineseTrans: true,
    allowJapaneseRaw: true,
    reason: '站长私有导出权限（支持中文译文与日文原版导出）',
  };
}

export function checkWebCodecsVideoSupport(): { video: boolean; audio: boolean } {
  const video =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { VideoEncoder?: unknown }).VideoEncoder === 'function' &&
    typeof (window as unknown as { VideoFrame?: unknown }).VideoFrame === 'function';
  const audio =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { AudioEncoder?: unknown }).AudioEncoder === 'function' &&
    typeof (window as unknown as { AudioData?: unknown }).AudioData === 'function';
  return { video, audio };
}

export function sanitizeExportFilename(stem: string): string {
  const clean = stem
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.slice(0, 96) || 'shinycolors_story';
}

export async function runOfflineScenarioExport(
  req: OfflineExportRequest,
): Promise<OfflineExportResult> {
  const preset =
    VIDEO_EXPORT_PRESETS.find((p) => p.key === req.presetKey) ?? VIDEO_EXPORT_PRESETS[0];
  const assOnly = req.targetMode === 'ass_only';
  const wantAss = req.targetMode === 'mp4_and_ass' || req.targetMode === 'ass_only';

  if (req.signal?.aborted) throw new Error('用户已取消导出');

  req.onProgress?.({
    phase: 'fetching_json',
    progress: 1,
    detail: `正在拉取官方演出脚本 ${req.infoPath}...`,
  });

  const rawJson = await fetchRawScenarioJson(req.infoPath, req.settings);
  if (!rawJson || rawJson.length === 0) {
    throw new Error(`未能获取到 ${req.infoPath} 的官方演出脚本 JSON`);
  }
  if (req.signal?.aborted) throw new Error('用户已取消导出');

  const merged = mergeScenarioTracksWithLines(rawJson, req.lines);

  // Resolve asset base (prefer Tauri desktop disk cache proxy if enabled)
  const upstreamAssetBase = (
    req.settings.performanceAssetBaseUrl || DEFAULT_SETTINGS.performanceAssetBaseUrl
  )
    .trim()
    .replace(/\/+$/, '');
  const upstreamJsonBase = (req.settings.cardArtBaseUrl || DEFAULT_SETTINGS.cardArtBaseUrl)
    .trim()
    .replace(/\/+$/, '');

  let assetBase = upstreamAssetBase;
  if (isDesktopTauri() && req.settings.enableDesktopAssetCache) {
    const info = await ensureDesktopAssetCacheProxy(upstreamAssetBase, upstreamJsonBase);
    if (info?.localAssetBaseUrl) assetBase = info.localAssetBaseUrl;
  }

  // Build trackLines aligned 1:1 with merged.tracks indices for ASS subtitle generation
  const trackLines: Array<SubtitleTrackLine | null> = merged.tracks.map((t) => {
    const textJp = typeof t.text === 'string' ? t.text : '';
    const textZh = typeof t.text_cn === 'string' && t.text_cn.trim() ? t.text_cn : textJp;
    if (!textJp && !textZh) return null;
    const speaker = typeof t.speaker === 'string' ? t.speaker : '';
    return { speaker, textZh, textJp };
  });

  const safeStem = sanitizeExportFilename(req.fileStem);
  const mp4Filename = `${safeStem}_${preset.key}.mp4`;
  const assFilename = `${safeStem}_${preset.key}.ass`;
  const wavFilename = `${safeStem}_${preset.key}.wav`;

  return await new Promise<OfflineExportResult>((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.src = `./scenario-player/export.html?assetBase=${encodeURIComponent(assetBase)}`;
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '-9999px';
    iframe.style.width = '1136px';
    iframe.style.height = '640px';
    iframe.style.border = '0';
    iframe.style.opacity = '0.001';
    iframe.style.pointerEvents = 'none';
    iframe.setAttribute('aria-hidden', 'true');

    let settled = false;
    let muxer: Muxer<ArrayBufferTarget> | null = null;
    let muxerTarget: ArrayBufferTarget | null = null;
    let lastVideoTs = -1;
    let lastAudioTs = -1;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      req.signal?.removeEventListener('abort', onAbort);
      try {
        iframe.remove();
      } catch {
        // Ignore DOM detach errors
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (result: OfflineExportResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onAbort = () => {
      try {
        iframe.contentWindow?.postMessage({ type: 'sczh:export:cancel' }, '*');
      } catch {
        // Ignore
      }
      fail(new Error('用户已取消导出'));
    };

    req.signal?.addEventListener('abort', onAbort, { once: true });

    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow) return;
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'sczh:export:ready') {
        iframe.contentWindow?.postMessage(
          {
            type: 'sczh:export:start',
            rawTracks: merged.tracks,
            language: req.stageLanguage,
            assOnly,
            hideDialogueBox: req.hideDialogueBox,
            width: preset.width,
            height: preset.height,
            fps: preset.fps,
            bitrate: preset.bitrate,
            endHoldSeconds: 1.8,
            masterVolume: 0.85,
          },
          '*',
        );
        return;
      }

      if (msg.type === 'sczh:export:initMuxer') {
        if (!msg.assOnly) {
          lastVideoTs = -1;
          lastAudioTs = -1;
          muxerTarget = new ArrayBufferTarget();
          const audioMuxCodec = msg.audioMuxCodec === 'opus' ? 'opus' : 'aac';
          muxer = new Muxer({
            target: muxerTarget,
            video: {
              codec: 'avc',
              width: Number(msg.width) || preset.width,
              height: Number(msg.height) || preset.height,
              frameRate: Number(msg.fps) || preset.fps,
            },
            audio: msg.hasAudioTrack
              ? {
                  codec: audioMuxCodec,
                  numberOfChannels: Number(msg.channels) || 2,
                  sampleRate: Number(msg.sampleRate) || 48000,
                }
              : undefined,
            fastStart: 'in-memory',
            firstTimestampBehavior: 'offset',
          });
        }
        return;
      }

      if (msg.type === 'sczh:export:videoChunk' && muxer) {
        try {
          const data = msg.data as ArrayBuffer;
          const dc = msg.decoderConfig as {
            codec: string;
            codedWidth?: number;
            codedHeight?: number;
            description?: ArrayBuffer;
          } | null;
          const frameDur = Math.round(1_000_000 / preset.fps);
          let ts = Number(msg.timestamp) || 0;
          if (ts <= lastVideoTs) ts = lastVideoTs + frameDur;
          lastVideoTs = ts;
          muxer.addVideoChunkRaw(
            new Uint8Array(data),
            msg.chunkType === 'key' ? 'key' : 'delta',
            ts,
            Number(msg.duration) || frameDur,
            dc ? { decoderConfig: dc } : undefined,
          );
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
        return;
      }

      if (msg.type === 'sczh:export:audioChunk' && muxer) {
        try {
          const data = msg.data as ArrayBuffer;
          const dc = msg.decoderConfig as {
            codec: string;
            sampleRate: number;
            numberOfChannels: number;
            description?: ArrayBuffer;
          } | null;
          let ts = Number(msg.timestamp) || 0;
          if (ts <= lastAudioTs) ts = lastAudioTs + 1000;
          lastAudioTs = ts;
          muxer.addAudioChunkRaw(
            new Uint8Array(data),
            msg.chunkType === 'key' ? 'key' : 'delta',
            ts,
            Number(msg.duration) || 0,
            dc ? { decoderConfig: dc } : undefined,
          );
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
        return;
      }

      if (msg.type === 'sczh:export:progress') {
        req.onProgress?.({
          phase: String(msg.phase || 'working'),
          progress: Number(msg.progress) || 0,
          detail: String(msg.detail || ''),
          frame: typeof msg.frame === 'number' ? msg.frame : undefined,
          durationSec: typeof msg.durationSec === 'number' ? msg.durationSec : undefined,
        });
        return;
      }

      if (msg.type === 'sczh:export:error') {
        fail(new Error(String(msg.message || '离线导出失败')));
        return;
      }

      if (msg.type === 'sczh:export:done') {
        try {
          let mp4Blob: Blob | null = null;
          if (!assOnly && muxer && muxerTarget) {
            muxer.finalize();
            mp4Blob = new Blob([muxerTarget.buffer], { type: 'video/mp4' });
          }

          const encodedFrames = Number(msg.encodedFrames) || 0;
          const fps = Number(msg.fps) || preset.fps;
          const durationSec = Number(msg.durationSec) || encodedFrames / Math.max(1, fps);
          const subtitleChanges = Array.isArray(msg.subtitleChanges)
            ? (msg.subtitleChanges as SubtitleFrameChange[])
            : [];

          let assContent: string | null = null;
          let assEventCount = 0;
          if (wantAss) {
            const ass = generateAssSubtitle({
              title: req.title,
              mediaFilename: mp4Filename,
              encodedFrames: Math.max(1, encodedFrames),
              fps,
              subtitleChanges,
              trackLines,
              mode: req.subtitleMode,
              useCharacterColors: req.useCharacterColors,
            });
            assContent = ass.content;
            assEventCount = ass.eventCount;
          }

          const wavBuf = msg.audioFallbackWav as ArrayBuffer | null;
          const wavBlob = wavBuf ? new Blob([wavBuf], { type: 'audio/wav' }) : null;

          req.onProgress?.({
            phase: 'done',
            progress: 100,
            detail: assOnly ? 'ASS 字幕生成完成！' : 'MP4 封装与字幕生成完成！',
          });

          succeed({
            mp4Blob,
            mp4Filename: mp4Blob ? mp4Filename : null,
            assContent,
            assFilename: assContent ? assFilename : null,
            assEventCount,
            wavBlob,
            wavFilename: wavBlob ? wavFilename : null,
            encodedFrames,
            fps,
            durationSec,
            hasEmbeddedAudio: Boolean(msg.hasAudioTrack),
          });
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      }
    };

    window.addEventListener('message', onMessage);
    document.body.appendChild(iframe);
  });
}
