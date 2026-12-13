import JSZip from 'jszip';
import type {
  AllowlistConfig,
  AllowlistEntry,
  AppSettings,
  CatalogChapterGroup,
  CatalogStatusIndex,
  CatalogStoryEntry,
  GitHubUser,
  RepoManifest,
  WhisperVoiceListResponse,
  WhisperVoiceTrack,
} from '../types/catalog';
import { ensureDesktopAssetCacheProxy } from './desktop-asset-cache';
import { normalizeStoryCsv, parseStoryCsvInfo } from './lint-core';

const DB_NAME = 'sc-translation-studio-db';
const STORE_NAME = 'kv';
const CACHE_MANIFEST_KEY = 'manifest';
const CACHE_CATALOG_KEY = 'catalog-status';
const CACHE_ALLOWLIST_KEY = 'allowlist';

export const DEFAULT_SETTINGS: AppSettings = {
  dataRepoOwner: 'Yiyiko',
  dataRepoName: 'SCTranslationData-zh',
  mirrorBaseUrls: [
    'https://yiyiko.github.io/SCTranslationData-zh',
    'https://cdn.jsdelivr.net/gh/Yiyiko/SCTranslationData-zh@gh-pages',
    'https://raw.githubusercontent.com/Yiyiko/SCTranslationData-zh/gh-pages',
  ],
  customMirrorUrl: '',
  cardArtBaseUrl: 'https://assets.283-studio.org/assets',
  performanceAssetBaseUrl: 'https://assets.283-studio.org/assets',
  defaultPreviewMode: 'quick',
  enableDesktopAssetCache: true,
  githubOAuthClientId: '',
  autoCheckUpdatesOnStart: true,
  themeMode: 'system',
  useUnitAurora: true,
};

const LEGACY_CARD_ART_BASE = 'https://service.sc-viewer.top/convert/cache';
const LEGACY_PERF_ASSET_BASE = 'https://service.sc-viewer.top/custom';

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem('sczh-studio-settings');
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged: AppSettings = { ...DEFAULT_SETTINGS, ...parsed };
    // Auto-migrate legacy sc-viewer defaults to our self-hosted Cloudflare R2 gateway
    if (merged.cardArtBaseUrl.trim().replace(/\/+$/, '') === LEGACY_CARD_ART_BASE) {
      merged.cardArtBaseUrl = DEFAULT_SETTINGS.cardArtBaseUrl;
    }
    if (merged.performanceAssetBaseUrl.trim().replace(/\/+$/, '') === LEGACY_PERF_ASSET_BASE) {
      merged.performanceAssetBaseUrl = DEFAULT_SETTINGS.performanceAssetBaseUrl;
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem('sczh-studio-settings', JSON.stringify(settings));
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota errors
  }
}

export async function idbDelete(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export function getActiveMirrors(settings: AppSettings): string[] {
  const list: string[] = [];
  if (settings.customMirrorUrl.trim()) {
    list.push(settings.customMirrorUrl.trim().replace(/\/+$/, ''));
  }
  for (const m of settings.mirrorBaseUrls) {
    const clean = m.trim().replace(/\/+$/, '');
    if (clean && !list.includes(clean)) list.push(clean);
  }
  return list;
}

export async function fetchWithMirrorFallback(
  relPath: string,
  settings: AppSettings,
  bustCache = false,
): Promise<{ text: string; mirror: string }> {
  const mirrors = getActiveMirrors(settings);
  const cleanRel = relPath.replace(/^\/+/, '');
  const qs = bustCache ? `?t=${Date.now()}` : '';
  let lastError: Error | null = null;

  for (const base of mirrors) {
    const url = `${base}/${cleanRel}${qs}`;
    try {
      const resp = await fetch(url, { cache: bustCache ? 'no-store' : 'default' });
      if (!resp.ok) {
        lastError = new Error(`HTTP ${resp.status} (${url})`);
        continue;
      }
      const text = await resp.text();
      return { text, mirror: base };
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
    }
  }

  throw lastError ?? new Error(`所有镜像源均无法拉取 ${cleanRel}`);
}

export interface HotUpdateResult {
  catalog: CatalogStatusIndex;
  manifest: RepoManifest | null;
  allowlist: AllowlistConfig | null;
  updatedFromRemote: boolean;
  previousStoryCount: number | null;
  mirrorUsed: string;
}

/**
 * Startup hot-update engine:
 * 1. Returns cached catalog & allowlist instantaneously if available.
 * 2. Checks lightweight remote `meta/manifest.json` (~1KB); if SHA256 changed, fetches fresh data.
 */
export async function loadCachedCatalog(): Promise<{
  catalog: CatalogStatusIndex | null;
  manifest: RepoManifest | null;
  allowlist: AllowlistConfig | null;
}> {
  const [catalog, manifest, allowlist] = await Promise.all([
    idbGet<CatalogStatusIndex>(CACHE_CATALOG_KEY),
    idbGet<RepoManifest>(CACHE_MANIFEST_KEY),
    idbGet<AllowlistConfig>(CACHE_ALLOWLIST_KEY),
  ]);
  return { catalog, manifest, allowlist };
}

export async function saveCachedAllowlist(allowlist: AllowlistConfig): Promise<void> {
  await idbSet(CACHE_ALLOWLIST_KEY, allowlist);
}

export function isUserAdmin(
  allowlist: AllowlistConfig | null,
  user: GitHubUser | null,
  settings: AppSettings,
): boolean {
  if (!user) return false;
  if (user.login.toLowerCase() === settings.dataRepoOwner.toLowerCase()) return true;
  if (!allowlist) return false;
  const loginLower = user.login.toLowerCase();
  return allowlist.admins.some(
    (a) =>
      a.enabled &&
      ((a.id !== null && a.id === user.id) || (a.id === null && a.login.toLowerCase() === loginLower)),
  );
}

export function isUserAllowlisted(
  allowlist: AllowlistConfig | null,
  user: GitHubUser | null,
  settings: AppSettings,
): boolean {
  if (!user) return false;
  if (isUserAdmin(allowlist, user, settings)) return true;
  if (!allowlist) return true;
  const loginLower = user.login.toLowerCase();
  const match = (e: AllowlistEntry) =>
    e.enabled &&
    ((e.id !== null && e.id === user.id) || (e.id === null && e.login.toLowerCase() === loginLower));
  return allowlist.admins.some(match) || allowlist.translators.some(match);
}

export async function checkAndSyncHotUpdate(
  settings: AppSettings,
  forceRefresh = false,
): Promise<HotUpdateResult> {
  const cached = await loadCachedCatalog();
  const { text: manifestText, mirror } = await fetchWithMirrorFallback(
    'meta/manifest.json',
    settings,
    true,
  );
  const remoteManifest = JSON.parse(manifestText) as RepoManifest;

  const sameCatalogHash =
    !forceRefresh &&
    cached.catalog &&
    cached.manifest &&
    cached.manifest.files.catalogStatus.sha256 === remoteManifest.files.catalogStatus.sha256;

  const sameAllowlistHash =
    !forceRefresh &&
    cached.allowlist &&
    cached.manifest?.files.allowlist?.sha256 &&
    remoteManifest.files.allowlist?.sha256 &&
    cached.manifest.files.allowlist.sha256 === remoteManifest.files.allowlist.sha256;

  let allowlist = cached.allowlist;
  if (!sameAllowlistHash && remoteManifest.files.allowlist?.path) {
    try {
      const { text: alText } = await fetchWithMirrorFallback(
        remoteManifest.files.allowlist.path,
        settings,
        true,
      );
      allowlist = JSON.parse(alText) as AllowlistConfig;
      await idbSet(CACHE_ALLOWLIST_KEY, allowlist);
    } catch {
      // Keep cached allowlist if transient failure
    }
  }

  if (sameCatalogHash && cached.catalog) {
    await idbSet(CACHE_MANIFEST_KEY, remoteManifest);
    return {
      catalog: cached.catalog,
      manifest: remoteManifest,
      allowlist,
      updatedFromRemote: false,
      previousStoryCount: cached.catalog.stats.humanFull,
      mirrorUsed: mirror,
    };
  }

  const { text: catalogText } = await fetchWithMirrorFallback(
    remoteManifest.files.catalogStatus.path,
    settings,
    true,
  );
  const catalog = JSON.parse(catalogText) as CatalogStatusIndex;
  await Promise.all([
    idbSet(CACHE_MANIFEST_KEY, remoteManifest),
    idbSet(CACHE_CATALOG_KEY, catalog),
  ]);

  return {
    catalog,
    manifest: remoteManifest,
    allowlist,
    updatedFromRemote: true,
    previousStoryCount: cached.catalog?.stats.humanFull ?? null,
    mirrorUsed: mirror,
  };
}

export function getPortraitUrl(filename: string, settings: AppSettings): string {
  // Bundled local official portrait loads instantaneously offline; remote mirror is fallback via onError
  return `./portraits/${filename}`;
}

export function getRemotePortraitUrl(filename: string, settings: AppSettings): string {
  const base = getActiveMirrors(settings)[0];
  return `${base}/assets/portraits/${filename}`;
}

export function getCardAssetUrl(relPath: string | null | undefined, settings: AppSettings): string | null {
  if (!relPath) return null;
  if (/^https?:\/\//i.test(relPath)) return relPath;
  const base = (settings.cardArtBaseUrl || DEFAULT_SETTINGS.cardArtBaseUrl).replace(/\/+$/, '');
  return `${base}/${relPath.replace(/^\/+/, '')}`;
}

/**
 * Derives the self-hosted asset gateway origin (e.g. `https://assets.283-studio.org`)
 * from `performanceAssetBaseUrl` or `cardArtBaseUrl`. Returns null for third-party mirrors
 * that do not expose `/api/whisper/:id`.
 */
export function resolveAssetGatewayOrigin(settings: AppSettings): string | null {
  const candidates = [
    settings.performanceAssetBaseUrl,
    settings.cardArtBaseUrl,
    DEFAULT_SETTINGS.performanceAssetBaseUrl,
  ];
  for (const raw of candidates) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.toLowerCase().includes('sc-viewer.top')) continue;
      return parsed.origin;
    } catch {
      continue;
    }
  }
  return null;
}

export function normalizeWhisperTrackList(
  payload: Partial<WhisperVoiceListResponse> | null | undefined,
  gatewayOrigin: string,
): WhisperVoiceTrack[] {
  if (!payload || !Array.isArray(payload.tracks)) return [];
  const origin = gatewayOrigin.replace(/\/+$/, '');
  return payload.tracks
    .filter(
      (t): t is WhisperVoiceTrack =>
        Boolean(t && typeof t.filename === 'string' && typeof t.url === 'string' && t.url.length > 0),
    )
    .map((t) => ({
      ...t,
      url: /^https?:\/\//i.test(t.url) ? t.url : `${origin}/${t.url.replace(/^\/+/, '')}`,
      title: (t.title || t.filename.replace(/\.[^.]+$/, '')).trim(),
      size: Number.isFinite(t.size) ? t.size : 0,
      contentType: t.contentType || 'audio/mp4',
    }))
    .sort((a, b) =>
      a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: 'base' }),
    );
}

export async function fetchWhisperCardIndex(
  settings: AppSettings,
  bustCache = false,
): Promise<Set<string>> {
  const origin = resolveAssetGatewayOrigin(settings);
  if (!origin) return new Set();
  const qs = bustCache ? `?t=${Date.now()}` : '';
  try {
    const resp = await fetch(`${origin}/api/whisper/index${qs}`, {
      cache: bustCache ? 'no-store' : 'default',
    });
    if (!resp.ok) return new Set();
    const data = (await resp.json()) as { supportIdolIds?: unknown };
    if (!Array.isArray(data.supportIdolIds)) return new Set();
    return new Set(
      data.supportIdolIds
        .map((id) => String(id || '').trim())
        .filter((id) => /^\d{6,12}$/.test(id)),
    );
  } catch {
    return new Set();
  }
}

export async function fetchWhisperVoicesForCard(
  supportIdolId: string | null | undefined,
  settings: AppSettings,
  bustCache = false,
): Promise<WhisperVoiceTrack[]> {
  const cleanId = (supportIdolId || '').trim();
  if (!/^\d{6,12}$/.test(cleanId)) return [];
  const origin = resolveAssetGatewayOrigin(settings);
  if (!origin) return [];
  const qs = bustCache ? `?t=${Date.now()}` : '';
  try {
    const resp = await fetch(`${origin}/api/whisper/${encodeURIComponent(cleanId)}${qs}`, {
      cache: bustCache ? 'no-store' : 'default',
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as Partial<WhisperVoiceListResponse>;
    return normalizeWhisperTrackList(data, origin);
  } catch {
    return [];
  }
}

export function encodeRepoRelPath(relPath: string): string {
  return relPath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export interface PreviewCsvFetchResult {
  csvText: string;
  source: 'human' | 'ai' | 'template';
  sourceLabel: string;
  mirrorUsed: string;
}

/**
 * Fetch the best available CSV for a story in Studio's Local Story Previewer:
 * human uploaded `data/story/...` (main / gh-pages mirrors) -> `ai/story/...` -> raw template.
 */
export async function fetchStoryCsvForPreview(
  story: CatalogStoryEntry,
  settings: AppSettings,
): Promise<PreviewCsvFetchResult> {
  const qs = `?t=${Date.now()}`;
  const mirrors = getActiveMirrors(settings);
  const rawMainBase = `https://raw.githubusercontent.com/${settings.dataRepoOwner}/${settings.dataRepoName}/main`;
  const jsdelivrMainBase = `https://cdn.jsdelivr.net/gh/${settings.dataRepoOwner}/${settings.dataRepoName}@main`;

  if (story.dataRelPath) {
    const encoded = encodeRepoRelPath(story.dataRelPath);
    const candidates = [...mirrors, rawMainBase, jsdelivrMainBase];
    for (const base of candidates) {
      try {
        const resp = await fetch(`${base}/${encoded}${qs}`, { cache: 'no-store' });
        if (resp.ok) {
          return {
            csvText: await resp.text(),
            source: 'human',
            sourceLabel: '已上传人工译文（主库最新）',
            mirrorUsed: base,
          };
        }
      } catch {
        // Try next mirror
      }
    }
  }

  if (story.aiRelPath) {
    try {
      const { text, mirror } = await fetchWithMirrorFallback(story.aiRelPath, settings, true);
      return {
        csvText: text,
        source: 'ai',
        sourceLabel: 'AI 参考译文（待人工补翻）',
        mirrorUsed: mirror,
      };
    } catch {
      // Fall through to raw template
    }
  }

  const tplPath = `templates/story/${story.cat}/${story.storyId}.csv`;
  const { text, mirror } = await fetchWithMirrorFallback(tplPath, settings, true);
  return {
    csvText: text,
    source: 'template',
    sourceLabel: '日文原文模板（尚未翻译）',
    mirrorUsed: mirror,
  };
}

export interface StoryVisualCue {
  bgUrl: string | null;
  voiceUrl: string | null;
  charLabel: string | null;
}

const rawScenarioJsonCache = new Map<string, Record<string, unknown>[]>();

/**
 * Fetches raw official enza scenario JSON from sc-viewer cache (with fallback to performance asset mirror)
 * and caches up to 20 recently viewed episodes in memory so Quick Mode visual cues and Performance Mode
 * never download the same JSON twice.
 */
export async function fetchRawScenarioJson(
  infoPath: string | null | undefined,
  settings: AppSettings,
): Promise<Record<string, unknown>[] | null> {
  if (!infoPath) return null;
  const cleanInfo = infoPath.replace(/^\/+/, '');
  const primaryBase = (settings.cardArtBaseUrl || DEFAULT_SETTINGS.cardArtBaseUrl).replace(/\/+$/, '');
  const perfBase = (
    settings.performanceAssetBaseUrl || DEFAULT_SETTINGS.performanceAssetBaseUrl
  ).replace(/\/+$/, '');
  const cacheKey = `${primaryBase}|${perfBase}|${cleanInfo}`;
  const cached = rawScenarioJsonCache.get(cacheKey);
  if (cached) return cached;

  const bases = primaryBase === perfBase ? [primaryBase] : [primaryBase, perfBase];
  if (!bases.includes(LEGACY_CARD_ART_BASE)) {
    bases.push(LEGACY_CARD_ART_BASE);
  }
  if (isTauriRuntime() && settings.enableDesktopAssetCache) {
    const proxy = await ensureDesktopAssetCacheProxy(perfBase, primaryBase);
    if (proxy?.localJsonBaseUrl) {
      bases.unshift(proxy.localJsonBaseUrl);
    }
  }
  for (const base of bases) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(`${base}/json/${cleanInfo}`, { signal: controller.signal });
      if (!resp.ok) continue;
      const arr = (await resp.json()) as unknown;
      if (!Array.isArray(arr)) continue;
      const typed = arr.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
      if (rawScenarioJsonCache.size >= 20) {
        const oldest = rawScenarioJsonCache.keys().next().value;
        if (oldest) rawScenarioJsonCache.delete(oldest);
      }
      rawScenarioJsonCache.set(cacheKey, typed);
      return typed;
    } catch {
      // Try next candidate base
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Best-effort, non-blocking fetch of raw official story JSON from sc-viewer cache
 * to enrich the 16:9 previewer with real scene backgrounds (`bg`) and optional audio cues.
 */
export async function fetchStoryVisualCues(
  infoPath: string | null | undefined,
  settings: AppSettings,
): Promise<{ byId: Map<string, StoryVisualCue>; bySeq: StoryVisualCue[] } | null> {
  if (!infoPath) return null;
  const base = (settings.cardArtBaseUrl || DEFAULT_SETTINGS.cardArtBaseUrl).replace(/\/+$/, '');
  const arr = await fetchRawScenarioJson(infoPath, settings);
  if (!arr) return null;

  const byId = new Map<string, StoryVisualCue>();
  const bySeq: StoryVisualCue[] = [];
  let currentBg: string | null = null;

  for (const item of arr) {
    if (typeof item.bg === 'string' && item.bg.trim()) {
      const bgClean = item.bg.trim();
      currentBg = bgClean.includes('/')
        ? `${base}/${bgClean.replace(/^\/+/, '')}`
        : `${base}/images/event/bg/${bgClean}.jpg`;
    }
    if (item.text || item.select) {
      const voiceRaw = typeof item.voice === 'string' && item.voice.trim() ? item.voice.trim() : null;
      const cue: StoryVisualCue = {
        bgUrl: currentBg,
        voiceUrl: voiceRaw ? `${base}/sounds/voice/events/${voiceRaw}.m4a` : null,
        charLabel: typeof item.charLabel === 'string' ? item.charLabel : null,
      };
      bySeq.push(cue);
      if (item.id !== undefined && item.id !== null) {
        const idKey = String(item.id).trim();
        if (idKey && idKey !== '0' && !byId.has(idKey)) {
          byId.set(idKey, cue);
        }
      }
    }
  }
  return { byId, bySeq };
}

export async function fetchRawTemplateCsv(
  story: CatalogStoryEntry,
  settings: AppSettings,
  options: { translatorName?: string; includeAiDraft?: boolean } = {},
): Promise<{ filename: string; content: string }> {
  const relPath =
    options.includeAiDraft && story.aiRelPath
      ? story.aiRelPath
      : `templates/story/${story.cat}/${story.storyId}.csv`;

  const { text } = await fetchWithMirrorFallback(relPath, settings, false);
  const normalized = normalizeStoryCsv(text, {
    infoPath: story.infoPath,
    translator: options.translatorName ?? '',
  });
  const baseFilename = story.suggestedPath.split('/').pop() ?? `${story.storyId}.csv`;
  return { filename: baseFilename, content: normalized };
}

export async function fetchAiReferenceCsv(
  story: CatalogStoryEntry | null | undefined,
  settings: AppSettings,
): Promise<string | null> {
  if (!story?.aiRelPath) return null;
  try {
    const { text } = await fetchWithMirrorFallback(story.aiRelPath, settings, false);
    return text;
  } catch {
    return null;
  }
}

/**
 * Lightweight live check on GitHub `main` right before submitting from the editor,
 * catching the race where another translator claimed/uploaded an untranslated or AI story
 * while the current user was translating it locally.
 */
export async function checkLiveStoryCloudStatus(
  story: CatalogStoryEntry,
  settings: AppSettings,
): Promise<{ existsOnMain: boolean; translator: string | null }> {
  const targetRel = story.dataRelPath ?? story.suggestedPath;
  if (!targetRel) return { existsOnMain: false, translator: null };

  const encoded = encodeRepoRelPath(targetRel);
  const qs = `?t=${Date.now()}`;
  const rawMainUrl = `https://raw.githubusercontent.com/${settings.dataRepoOwner}/${settings.dataRepoName}/main/${encoded}${qs}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(rawMainUrl, { cache: 'no-store', signal: controller.signal });
    if (!resp.ok) return { existsOnMain: false, translator: null };
    const text = await resp.text();
    const info = parseStoryCsvInfo(text);
    return { existsOnMain: true, translator: info.translator || null };
  } catch {
    return { existsOnMain: false, translator: null };
  } finally {
    clearTimeout(timer);
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function openLocalCsvWithPath(): Promise<{
  name: string;
  content: string;
  filePath: string;
} | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { readTextFile } = await import('@tauri-apps/plugin-fs');
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'CSV 剧情文件', extensions: ['csv'] }],
  });
  if (!selected || Array.isArray(selected)) return null;
  const content = await readTextFile(selected);
  const name = selected.split(/[\\/]/).pop() ?? 'local.csv';
  return { name, content, filePath: selected };
}

export async function saveCsvFileLocally(
  csvContent: string,
  suggestedFilename: string,
  options: { existingPath?: string | null; forceSaveAs?: boolean } = {},
): Promise<{ savedPath: string | null; method: 'tauri_overwrite' | 'tauri_save_as' | 'browser_download' } | null> {
  if (isTauriRuntime()) {
    try {
      const { writeTextFile } = await import('@tauri-apps/plugin-fs');
      if (options.existingPath && !options.forceSaveAs) {
        await writeTextFile(options.existingPath, csvContent);
        return { savedPath: options.existingPath, method: 'tauri_overwrite' };
      }
      const { save } = await import('@tauri-apps/plugin-dialog');
      const targetPath = await save({
        defaultPath: suggestedFilename,
        filters: [{ name: 'CSV 剧情文件', extensions: ['csv'] }],
      });
      if (!targetPath) return null; // User cancelled Save As dialog
      await writeTextFile(targetPath, csvContent);
      return { savedPath: targetPath, method: 'tauri_save_as' };
    } catch {
      // Gracefully fall back to browser download if native dialog/fs fails
    }
  }

  triggerFileDownload(new Blob([csvContent], { type: 'text/csv;charset=utf-8' }), suggestedFilename);
  return { savedPath: null, method: 'browser_download' };
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * One-click export of an entire Card or Event as a canonically named `.zip` archive
 * ready for translators to translate and drag straight back into the Uploader!
 */
export async function exportChapterTemplatesZip(
  chapter: CatalogChapterGroup,
  stories: CatalogStoryEntry[],
  settings: AppSettings,
  options: { translatorName?: string; includeAiDraft?: boolean; onProgress?: (done: number, total: number) => void } = {},
): Promise<{ zipName: string; exportedCount: number }> {
  const zip = new JSZip();
  const folderName = chapter.title.replace(/[\\/:*?"<>|]/g, '_').trim() || chapter.chapterKey;
  const folder = zip.folder(folderName)!;

  let done = 0;
  for (const story of stories) {
    try {
      const { filename, content } = await fetchRawTemplateCsv(story, settings, options);
      folder.file(filename, content);
      done += 1;
      options.onProgress?.(done, stories.length);
    } catch {
      // Skip stories lacking raw template
    }
  }

  folder.file(
    'README_翻译说明.txt',
    [
      `卡片/活动：${chapter.title}`,
      `共导出 ${done} 话标准原文模板（UTF-8 无 BOM + LF）。`,
      `翻译完成后，请保持每份 CSV 末尾的 info 行不变，填入 trans 列译文与 译者 行署名，`,
      `直接将整个文件夹重新打包为 .zip 或多选 .csv 拖入 SC Translation Studio 即可一键校验、自动重命名并留名提交！`,
    ].join('\n'),
  );

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const zipName = `${folderName}.zip`;
  triggerFileDownload(blob, zipName);
  return { zipName, exportedCount: done };
}
