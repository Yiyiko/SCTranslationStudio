import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  BookmarkCheck,
  Bot,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Crown,
  ExternalLink,
  FileArchive,
  FileText,
  Github,
  Hash,
  Headphones,
  HeartHandshake,
  Loader2,
  LogOut,
  Megaphone,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { AdminWhitelistModal } from './components/AdminWhitelistModal';
import { AnnouncementModal } from './components/AnnouncementModal';
import { AuthModal } from './components/AuthModal';
import { BatchVideoExportModal } from './components/BatchVideoExportModal';
import { ChapterDrawer } from './components/ChapterDrawer';
import { ContributorsModal } from './components/ContributorsModal';
import { SettingsModal } from './components/SettingsModal';
import {
  StoryPreviewModal,
  type StoryPreviewLaunchPayload,
} from './components/StoryPreviewModal';
import { TxtToCsvModal } from './components/TxtToCsvModal';
import { UploadModal } from './components/UploadModal';
import {
  LATEST_ANNOUNCEMENT_VERSION,
  STUDIO_ANNOUNCEMENTS,
  loadSeenAnnouncementVersion,
  markAnnouncementSeen,
} from './lib/announcements';
import { fetchClaimsMap } from './lib/claims-service';
import {
  checkAndSyncHotUpdate,
  exportChapterTemplatesZip,
  fetchWhisperCardIndex,
  getCardAssetUrl,
  getPortraitUrl,
  getRemotePortraitUrl,
  isUserAdmin,
  isUserAllowlisted,
  loadCachedCatalog,
  loadSettings,
  saveSettings,
} from './lib/data-service';
import { loadAuthSession, saveAuthSession } from './lib/github-auth';
import {
  isVideoExportOwner,
  loadAdminVideoExportEnabled,
  saveAdminVideoExportEnabled,
} from './lib/offline-video-exporter';
import { applyThemeToDocument } from './lib/theme';
import { APP_VERSION, checkAppBinaryUpdate, type AppUpdateInfo } from './lib/updater';
import type {
  AllowlistConfig,
  AppSettings,
  AuthSession,
  CatalogChapterGroup,
  CatalogStatusIndex,
  CatalogStoryEntry,
  RepoManifest,
  StoryClaimRecord,
  StorySubCategory,
  ThemeMode,
} from './types/catalog';

type StatusFilter = 'all' | 'ai_only' | 'need_work' | 'human_full' | 'mine' | 'claimed' | 'my_claims';
type SubCategoryTabKey = 'all' | StorySubCategory | 'whisper';

const HIDE_EMPTY_CHAPTERS_KEY = 'sczh-studio-hide-empty-chapters';

const SUB_CATEGORY_TABS: Array<{ key: SubCategoryTabKey; label: string }> = [
  { key: 'all', label: '全部分类' },
  { key: 'p_card', label: 'P卡剧情' },
  { key: 's_card', label: 'S卡剧情' },
  { key: 'whisper', label: '耳语语音' },
  { key: 'produce_arc', label: '培育主线' },
  { key: 'event', label: '活动剧情' },
  { key: 'special', label: '特别剧情' },
  { key: 'daily_misc', label: '日常与杂项' },
];

function loadHideEmptyChaptersPreference(): boolean {
  try {
    return localStorage.getItem(HIDE_EMPTY_CHAPTERS_KEY) !== 'false';
  } catch {
    return true;
  }
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [session, setSession] = useState<AuthSession | null>(() => loadAuthSession());
  const [catalog, setCatalog] = useState<CatalogStatusIndex | null>(null);
  const [manifest, setManifest] = useState<RepoManifest | null>(null);
  const [allowlist, setAllowlist] = useState<AllowlistConfig | null>(null);
  const [claimsMap, setClaimsMap] = useState<Map<string, StoryClaimRecord>>(() => new Map());
  const [whisperCardIds, setWhisperCardIds] = useState<Set<string>>(() => new Set());
  const [syncing, setSyncing] = useState(true);
  const [syncError, setSyncError] = useState('');
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [toast, setToast] = useState('');

  // 4-Level Navigation State (imas-story style: Unit -> Idol -> SubCategory & Chronological Timeline -> Drawer)
  const [selectedUnitId, setSelectedUnitId] = useState<string>('all');
  const [selectedCharId, setSelectedCharId] = useState<string>('all');
  const [subCategory, setSubCategory] = useState<SubCategoryTabKey>('all');
  const [hideEmptyChapters, setHideEmptyChapters] = useState<boolean>(() =>
    loadHideEmptyChaptersPreference(),
  );
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(60);

  // Modals & Drawers
  const [activeChapterKey, setActiveChapterKey] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<{
    open: boolean;
    stories: CatalogStoryEntry[];
    title: string;
    preloadedFile?: { name: string; content: string } | null;
  }>({ open: false, stories: [], title: '', preloadedFile: null });
  const [txtModalState, setTxtModalState] = useState<{
    open: boolean;
    story: CatalogStoryEntry | null;
  }>({ open: false, story: null });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adminWhitelistOpen, setAdminWhitelistOpen] = useState(false);
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [contributorsOpen, setContributorsOpen] = useState(false);
  const [announcementBannerDismissed, setAnnouncementBannerDismissed] = useState(
    () => loadSeenAnnouncementVersion() === LATEST_ANNOUNCEMENT_VERSION,
  );
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    payload: StoryPreviewLaunchPayload | null;
  }>({ open: false, payload: null });
  const [batchVideoExportState, setBatchVideoExportState] = useState<{
    open: boolean;
    chapter: CatalogChapterGroup | null;
    stories: CatalogStoryEntry[];
  }>({ open: false, chapter: null, stories: [] });
  const [adminVideoExportEnabled, setAdminVideoExportEnabled] = useState<boolean>(() =>
    loadAdminVideoExportEnabled(),
  );
  const [quickZipKey, setQuickZipKey] = useState<string | null>(null);

  const latestAnnouncement = STUDIO_ANNOUNCEMENTS[0];
  const hasUnreadAnnouncement = !announcementBannerDismissed;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 4500);
  }, []);

  const activeUnit = useMemo(
    () => catalog?.units.find((u) => u.id === selectedUnitId) ?? null,
    [catalog, selectedUnitId],
  );

  // Apply Antigravity Liquid Glass theme + live system color-scheme listener
  useEffect(() => {
    const aurora = settings.useUnitAurora && activeUnit ? activeUnit.color : null;
    applyThemeToDocument(settings.themeMode, aurora);

    if (settings.themeMode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemeToDocument('system', aurora);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [settings.themeMode, settings.useUnitAurora, activeUnit]);

  const cycleThemeMode = () => {
    const order: ThemeMode[] = ['system', 'light', 'dark'];
    const nextMode = order[(order.indexOf(settings.themeMode) + 1) % order.length];
    const next = { ...settings, themeMode: nextMode };
    saveSettings(next);
    setSettings(next);
    showToast(
      nextMode === 'system'
        ? '主题已切换为：跟随系统自动适配'
        : nextMode === 'light'
          ? '主题已切换为：浅色液态玻璃'
          : '主题已切换为：深色液态玻璃',
    );
  };

  const refreshClaims = useCallback(
    async (cfg: AppSettings, authSession: AuthSession | null) => {
      try {
        const nextMap = await fetchClaimsMap(cfg, authSession);
        setClaimsMap(nextMap);
      } catch {
        // Non-blocking
      }
    },
    [],
  );

  const handleClaimUpdated = useCallback(
    (infoPath: string, nextClaim: StoryClaimRecord | null) => {
      setClaimsMap((prev) => {
        const copy = new Map(prev);
        if (nextClaim) copy.set(infoPath, nextClaim);
        else copy.delete(infoPath);
        return copy;
      });
    },
    [],
  );

  const runHotUpdate = useCallback(
    async (cfg: AppSettings, force = false) => {
      setSyncing(true);
      setSyncError('');
      try {
        const [res, , whisperIds] = await Promise.all([
          checkAndSyncHotUpdate(cfg, force),
          refreshClaims(cfg, session),
          fetchWhisperCardIndex(cfg, force),
        ]);
        setCatalog(res.catalog);
        setManifest(res.manifest);
        setAllowlist(res.allowlist);
        setWhisperCardIds(whisperIds);
        if (res.updatedFromRemote) {
          const delta =
            res.previousStoryCount !== null
              ? res.catalog.stats.humanFull - res.previousStoryCount
              : null;
          showToast(
            delta && delta > 0
              ? `资源索引已热更新：新增 ${delta} 篇人工全译剧情！`
              : `已热更新最新资源索引（共 ${res.catalog.stats.totalStories.toLocaleString()} 段剧情）`,
          );
        }
      } catch (e) {
        setSyncError(e instanceof Error ? e.message : String(e));
      } finally {
        setSyncing(false);
      }
    },
    [showToast, refreshClaims, session],
  );

  // Refresh live claims & whisper card index whenever settings/login change
  useEffect(() => {
    void refreshClaims(settings, session);
  }, [settings, session, refreshClaims]);

  useEffect(() => {
    let active = true;
    void fetchWhisperCardIndex(settings, false).then((ids) => {
      if (active) setWhisperCardIds(ids);
    });
    return () => {
      active = false;
    };
  }, [settings]);

  useEffect(() => {
    let active = true;
    (async () => {
      const cached = await loadCachedCatalog();
      if (active && cached.catalog) {
        setCatalog(cached.catalog);
        setManifest(cached.manifest);
        setAllowlist(cached.allowlist);
      }
      if (active && settings.autoCheckUpdatesOnStart) {
        await runHotUpdate(settings, false);
        const upd = await checkAppBinaryUpdate();
        if (active && upd.hasUpdate) setAppUpdate(upd);
      } else if (active && !cached.catalog) {
        await runHotUpdate(settings, true);
      } else if (active) {
        setSyncing(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const userIsAdmin = useMemo(
    () => isUserAdmin(allowlist, session?.user ?? null, settings),
    [allowlist, session, settings],
  );
  const canShowVideoExport = useMemo(
    () => Boolean(userIsAdmin && isVideoExportOwner(session) && adminVideoExportEnabled),
    [userIsAdmin, session, adminVideoExportEnabled],
  );
  const handleToggleAdminVideoExport = useCallback((next: boolean) => {
    setAdminVideoExportEnabled(next);
    saveAdminVideoExportEnabled(next);
    if (!next) {
      setBatchVideoExportState({ open: false, chapter: null, stories: [] });
    }
  }, []);
  const userIsAllowlisted = useMemo(
    () => isUserAllowlisted(allowlist, session?.user ?? null, settings),
    [allowlist, session, settings],
  );

  // Lookup maps
  const { storiesByChapter, catalogByInfo, catalogByStoryId } = useMemo(() => {
    const byChap = new Map<string, CatalogStoryEntry[]>();
    const byInfo = new Map<string, CatalogStoryEntry>();
    const byId = new Map<string, CatalogStoryEntry>();
    if (catalog) {
      for (const s of catalog.stories) {
        byInfo.set(s.infoPath, s);
        if (!byId.has(s.storyId)) byId.set(s.storyId, s);
        const list = byChap.get(s.chapterKey);
        if (list) list.push(s);
        else byChap.set(s.chapterKey, [s]);
      }
    }
    return { storiesByChapter: byChap, catalogByInfo: byInfo, catalogByStoryId: byId };
  }, [catalog]);

  const unitStats = useMemo(() => {
    const map = new Map<string, { total: number; human: number; ai: number }>();
    if (!catalog) return map;
    for (const s of catalog.stories) {
      const cur = map.get(s.unitId) ?? { total: 0, human: 0, ai: 0 };
      cur.total += 1;
      if (s.status === 'human_full' || s.status === 'human_partial') cur.human += 1;
      if (s.status === 'ai_only') cur.ai += 1;
      map.set(s.unitId, cur);
    }
    return map;
  }, [catalog]);

  const charStats = useMemo(() => {
    const map = new Map<string, { total: number; human: number; ai: number }>();
    if (!catalog) return map;
    for (const s of catalog.stories) {
      if (!s.charId) continue;
      const cur = map.get(s.charId) ?? { total: 0, human: 0, ai: 0 };
      cur.total += 1;
      if (s.status === 'human_full' || s.status === 'human_partial') cur.human += 1;
      if (s.status === 'ai_only') cur.ai += 1;
      map.set(s.charId, cur);
    }
    return map;
  }, [catalog]);

  const visibleCharacters = useMemo(() => {
    if (!catalog || selectedUnitId === 'all') return [];
    return catalog.characters.filter((c) => c.unitId === selectedUnitId);
  }, [catalog, selectedUnitId]);

  const availableYears = useMemo(() => {
    if (!catalog) return [];
    const set = new Set<string>();
    for (const ch of catalog.chapters) {
      if (selectedUnitId !== 'all' && ch.unitId !== selectedUnitId) continue;
      if (selectedCharId === '__unit_events__' && ch.subCategory !== 'event') continue;
      if (selectedCharId !== 'all' && selectedCharId !== '__unit_events__' && ch.charId !== selectedCharId) continue;
      set.add(ch.year);
    }
    return Array.from(set).sort((a, b) => {
      if (a === '未归档日期') return 1;
      if (b === '未归档日期') return -1;
      return b.localeCompare(a);
    });
  }, [catalog, selectedUnitId, selectedCharId]);

  const whisperTabCount = useMemo(() => {
    if (!catalog || whisperCardIds.size === 0) return 0;
    let count = 0;
    for (const ch of catalog.chapters) {
      if (selectedUnitId !== 'all' && ch.unitId !== selectedUnitId) continue;
      if (selectedCharId === '__unit_events__') continue;
      if (selectedCharId !== 'all' && ch.charId !== selectedCharId) continue;
      if (ch.cardCode && whisperCardIds.has(ch.cardCode)) count += 1;
    }
    return count;
  }, [catalog, selectedUnitId, selectedCharId, whisperCardIds]);

  // Filtered & chronologically sorted chapters (supports 10-digit cardCode search + JP/ZH alias search)
  const filteredChapters = useMemo(() => {
    if (!catalog) return [];
    const q = searchQuery.trim().toLowerCase();
    const uid = session?.user.id ?? null;

    const list = catalog.chapters.filter((ch) => {
      if (selectedUnitId !== 'all' && ch.unitId !== selectedUnitId) return false;
      if (selectedCharId === '__unit_events__' && ch.subCategory !== 'event') return false;
      if (selectedCharId !== 'all' && selectedCharId !== '__unit_events__' && ch.charId !== selectedCharId) {
        return false;
      }
      if (subCategory === 'whisper') {
        if (!ch.cardCode || !whisperCardIds.has(ch.cardCode)) return false;
      } else {
        if (subCategory !== 'all' && ch.subCategory !== subCategory) return false;
        if (hideEmptyChapters && (ch.totalStories === 0 || ch.isPlaceholder)) return false;
      }
      if (selectedYear !== 'all' && ch.year !== selectedYear) return false;

      if (statusFilter === 'ai_only' && ch.aiOnlyCount === 0) return false;
      if (
        statusFilter === 'need_work' &&
        ch.humanPartialCount === 0 &&
        ch.untranslatedCount === 0 &&
        !ch.isPlaceholder
      ) {
        return false;
      }
      if (statusFilter === 'human_full' && (ch.isPlaceholder || ch.humanFullCount < ch.totalStories)) {
        return false;
      }
      if (statusFilter === 'mine') {
        if (!uid) return false;
        const eps = storiesByChapter.get(ch.chapterKey) ?? [];
        if (!eps.some((e) => e.ownerGithubId === uid)) return false;
      }
      if (statusFilter === 'claimed') {
        const eps = storiesByChapter.get(ch.chapterKey) ?? [];
        if (!eps.some((e) => claimsMap.has(e.infoPath))) return false;
      }
      if (statusFilter === 'my_claims') {
        if (!uid) return false;
        const eps = storiesByChapter.get(ch.chapterKey) ?? [];
        if (!eps.some((e) => claimsMap.get(e.infoPath)?.claimerGithubId === uid)) return false;
      }

      if (q) {
        const eps = storiesByChapter.get(ch.chapterKey) ?? [];
        const hitChapter =
          ch.title.toLowerCase().includes(q) ||
          (ch.cardCode?.toLowerCase().includes(q) ?? false) ||
          (ch.charNameJp?.toLowerCase().includes(q) ?? false) ||
          (ch.charNameZh?.toLowerCase().includes(q) ?? false) ||
          ch.translators.some((t) => t.toLowerCase().includes(q));
        if (hitChapter) return true;
        return eps.some(
          (e) =>
            e.storyId.includes(q) ||
            (e.cardCode?.includes(q) ?? false) ||
            e.title.toLowerCase().includes(q) ||
            e.titleZh.toLowerCase().includes(q) ||
            e.translator.toLowerCase().includes(q),
        );
      }

      return true;
    });

    return [...list].sort((a, b) => {
      const da = a.releaseDate ?? (sortOrder === 'desc' ? '0000-00-00' : '9999-99-99');
      const db = b.releaseDate ?? (sortOrder === 'desc' ? '0000-00-00' : '9999-99-99');
      if (da !== db) return sortOrder === 'desc' ? db.localeCompare(da) : da.localeCompare(db);
      return sortOrder === 'desc' ? b.timelineOrder - a.timelineOrder : a.timelineOrder - b.timelineOrder;
    });
  }, [
    catalog,
    selectedUnitId,
    selectedCharId,
    subCategory,
    hideEmptyChapters,
    whisperCardIds,
    selectedYear,
    statusFilter,
    searchQuery,
    sortOrder,
    claimsMap,
    session,
    storiesByChapter,
  ]);

  const activeChapter = useMemo(
    () => catalog?.chapters.find((c) => c.chapterKey === activeChapterKey) ?? null,
    [catalog, activeChapterKey],
  );

  const handleSelectUnit = (unitId: string) => {
    setSelectedUnitId(unitId);
    setSelectedCharId('all');
    setSelectedYear('all');
    setVisibleLimit(60);
  };

  const handleQuickExportZip = async (ch: CatalogChapterGroup) => {
    const eps = storiesByChapter.get(ch.chapterKey) ?? [];
    setQuickZipKey(ch.chapterKey);
    try {
      const res = await exportChapterTemplatesZip(ch, eps, settings, {
        translatorName: session?.translatorDisplayName ?? '',
      });
      showToast(`已导出整卡原文包：${res.zipName}（${res.exportedCount} 话）`);
    } catch (e) {
      showToast(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setQuickZipKey(null);
    }
  };

  const ThemeIcon =
    settings.themeMode === 'system' ? Monitor : settings.themeMode === 'dark' ? Moon : Sun;

  return (
    <div className="ag-canvas text-slate-900 dark:text-slate-100">
      {/* Floating Antigravity Liquid Glass Top Navbar */}
      <header className="sticky top-0 z-30 px-3 pt-3 sm:px-6">
        <div className="ag-glass-strong mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
          <div className="flex items-center gap-3">
            <img
              src={getPortraitUrl('unit_283.webp', settings)}
              alt="283"
              className="h-8 w-auto object-contain drop-shadow-xs dark:brightness-110"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-slate-900 sm:text-base dark:text-white">
                  SC Translation Studio
                </h1>
                <span className="ag-glass-pill rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                  v{APP_VERSION}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {settings.dataRepoOwner}/{settings.dataRepoName} · 每日 11:30 同步 sc-viewer
              </p>
            </div>
          </div>

          {/* Global Instant Search (Card Code / Name / Idol / Story ID / Translator) */}
          <div className="relative order-3 w-full md:order-2 md:max-w-md md:flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(60);
              }}
              placeholder="搜卡片编号(1040250100)、卡名、偶像、剧情ID、译者..."
              className="ag-glass-input w-full rounded-xl py-2 pl-10 pr-4 text-xs text-slate-800 placeholder:text-slate-400 sm:text-sm dark:text-slate-100"
            />
          </div>

          {/* Right Action Pills */}
          <div className="order-2 flex items-center gap-1.5 sm:gap-2 md:order-3">
            <button
              type="button"
              onClick={() => setAnnouncementOpen(true)}
              className="ag-glass-pill relative inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-sky-700 transition hover:bg-sky-500/15 dark:text-sky-300"
              title="查看译者工作台更新公告与功能说明"
            >
              <Megaphone className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">公告</span>
              {hasUnreadAnnouncement && (
                <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-sky-500 ring-2 ring-white dark:ring-slate-900" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setContributorsOpen(true)}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/15 dark:text-rose-300"
              title="查看核心贡献者、上游来源与社区译者名录"
            >
              <HeartHandshake className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">致谢</span>
            </button>

            {userIsAdmin && (
              <button
                type="button"
                onClick={() => setAdminWhitelistOpen(true)}
                className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 px-3 py-2 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/15 dark:text-amber-300"
                title="管理员控制台：手动同步译文进游戏插件 & 译者白名单管理"
              >
                <Crown className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">管理员</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setTxtModalState({ open: true, story: null })}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-violet-700 transition hover:bg-violet-500/15 dark:text-violet-300"
              title="将纯文本 TXT 一键按行导入 CSV 的 trans 列"
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">TXT→CSV</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setUploadState({ open: true, stories: [], title: '', preloadedFile: null })
              }
              className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white transition"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">上传译文包</span>
            </button>

            <button
              type="button"
              onClick={() => void runHotUpdate(settings, true)}
              disabled={syncing}
              className="ag-glass-pill inline-flex items-center justify-center rounded-xl p-2 text-slate-600 transition hover:bg-white/75 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-white/15"
              title={manifest ? `当前提交 ${manifest.commit} · 点击强制热更新` : '热更新索引'}
            >
              <RefreshCw className={`h-4 w-4 text-sky-500 ${syncing ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={cycleThemeMode}
              className="ag-glass-pill inline-flex items-center justify-center rounded-xl p-2 text-slate-600 transition hover:bg-white/75 dark:text-slate-300 dark:hover:bg-white/15"
              title={`切换外观（当前：${settings.themeMode === 'system' ? '跟随系统' : settings.themeMode === 'dark' ? '深色玻璃' : '浅色玻璃'}）`}
            >
              <ThemeIcon className="h-4 w-4" />
            </button>

            {session ? (
              <div className="ag-glass-pill flex items-center gap-1.5 rounded-xl py-1 pl-1.5 pr-2">
                <img
                  src={session.user.avatar_url}
                  alt={session.user.login}
                  className="h-6 w-6 rounded-full"
                />
                <span className="hidden max-w-[84px] truncate text-xs font-semibold sm:inline">
                  {session.translatorDisplayName}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    saveAuthSession(null);
                    setSession(null);
                    showToast('已退出 GitHub 登录');
                  }}
                  className="rounded p-0.5 text-slate-400 hover:bg-black/10 hover:text-slate-700 dark:hover:bg-white/15 dark:hover:text-white"
                  title="退出登录"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100"
              >
                <Github className="h-3.5 w-3.5" />
                登录
              </button>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="ag-glass-pill rounded-xl p-2 text-slate-600 transition hover:bg-white/75 dark:text-slate-300 dark:hover:bg-white/15"
              title="主题、数据源与更新设置"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Binary App Auto-Update Banner */}
      {appUpdate?.hasUpdate && (
        <div className="mx-auto mt-3 max-w-7xl px-3 sm:px-6">
          <div className="ag-glass flex flex-wrap items-center justify-between gap-2 rounded-2xl border-sky-500/35 px-4 py-2.5 text-xs text-sky-900 dark:text-sky-200">
            <span className="flex items-center gap-2 font-medium">
              <Sparkles className="h-4 w-4 text-sky-500" />
              检测到客户端新版本 <strong>v{appUpdate.latestVersion}</strong>（当前 v{appUpdate.currentVersion}）
            </span>
            {appUpdate.canInstallInApp && appUpdate.installFn ? (
              <button
                type="button"
                onClick={() => void appUpdate.installFn?.()}
                className="ag-accent-btn rounded-xl px-3 py-1 font-semibold text-white"
              >
                一键下载并重启更新
              </button>
            ) : (
              <a
                href={appUpdate.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="ag-accent-btn inline-flex items-center gap-1 rounded-xl px-3 py-1 font-semibold text-white"
              >
                前往下载新版
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <main className="mx-auto max-w-7xl space-y-6 px-3 py-5 sm:px-6">
        {/* Home Page Update Announcement Panel */}
        {latestAnnouncement && !announcementBannerDismissed && (
          <section className="ag-glass relative overflow-hidden rounded-3xl border border-sky-400/35 px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="ag-accent-btn inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white">
                    <Megaphone className="h-3 w-3" />
                    更新公告 v{latestAnnouncement.version}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {latestAnnouncement.date}
                  </span>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    {latestAnnouncement.title}
                  </h2>
                </div>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {latestAnnouncement.summary}
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-[11px] text-slate-700 dark:text-slate-200">
                  {latestAnnouncement.highlights.slice(0, 3).map((item, idx) => (
                    <span key={idx} className="truncate">
                      • {item.split('：')[0]}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAnnouncementOpen(true)}
                  className="ag-accent-btn rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white"
                >
                  查看完整公告
                </button>
                <button
                  type="button"
                  onClick={() => {
                    markAnnouncementSeen(LATEST_ANNOUNCEMENT_VERSION);
                    setAnnouncementBannerDismissed(true);
                  }}
                  className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                  title="收起首页公告条（可随时从顶部「公告」按钮重新打开）"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </section>
        )}

        {syncError && !catalog && (
          <div className="ag-glass rounded-3xl border-rose-500/30 p-8 text-center text-sm text-rose-700 dark:text-rose-300">
            <p className="font-semibold">无法连接汉化资源仓库索引</p>
            <p className="mt-1 text-xs opacity-80">{syncError}</p>
            <button
              type="button"
              onClick={() => void runHotUpdate(settings, true)}
              className="mt-4 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
            >
              重试拉取
            </button>
          </div>
        )}

        {!catalog && !syncError && (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 dark:text-slate-400">
            <Loader2 className="h-9 w-9 animate-spin text-sky-500" />
            <p className="mt-3 text-sm font-medium">正在从 SCTranslationData-zh 热加载全量剧情索引...</p>
          </div>
        )}

        {catalog && (
          <>
            {/* Management Status Filter & KPI Glass Tiles */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`ag-glass-card rounded-2xl p-4 text-left ${
                  statusFilter === 'all' ? 'ring-2 ring-sky-500/50' : ''
                }`}
              >
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">全库剧情总计</div>
                <div className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {catalog.stats.totalStories.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  {catalog.stats.totalChapters.toLocaleString()} 个卡面/活动组
                </div>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'ai_only' ? 'all' : 'ai_only')}
                className={`ag-glass-card rounded-2xl p-4 text-left ${
                  statusFilter === 'ai_only'
                    ? 'border-violet-500/60 bg-violet-500/15 ring-2 ring-violet-500/40'
                    : 'border-violet-500/20'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                  <span>纯 AI 待人工补翻</span>
                  <Bot className="h-4 w-4" />
                </div>
                <div className="mt-1 text-2xl font-bold tracking-tight text-violet-900 dark:text-violet-200">
                  {catalog.stats.aiOnly.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-violet-600/80 dark:text-violet-300/75">
                  一键筛出待补翻
                </div>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'need_work' ? 'all' : 'need_work')}
                className={`ag-glass-card rounded-2xl p-4 text-left ${
                  statusFilter === 'need_work'
                    ? 'border-amber-500/60 bg-amber-500/15 ring-2 ring-amber-500/40'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  <span>部分漏译 / 未翻译</span>
                  <Clock className="h-4 w-4" />
                </div>
                <div className="mt-1 text-2xl font-bold tracking-tight text-amber-900 dark:text-amber-200">
                  {(catalog.stats.humanPartial + catalog.stats.untranslated).toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  漏译 {catalog.stats.humanPartial} · 未译 {catalog.stats.untranslated}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'human_full' ? 'all' : 'human_full')}
                className={`ag-glass-card rounded-2xl p-4 text-left ${
                  statusFilter === 'human_full'
                    ? 'border-emerald-500/60 bg-emerald-500/15 ring-2 ring-emerald-500/40'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <span>已人工全译</span>
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="mt-1 text-2xl font-bold tracking-tight text-emerald-900 dark:text-emerald-200">
                  {catalog.stats.humanFull.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                  占比 {Math.round((catalog.stats.humanFull / Math.max(1, catalog.stats.totalStories)) * 100)}%
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!session) {
                    setAuthModalOpen(true);
                    return;
                  }
                  setStatusFilter(statusFilter === 'mine' ? 'all' : 'mine');
                }}
                className={`ag-glass-card col-span-2 rounded-2xl p-4 text-left sm:col-span-1 ${
                  statusFilter === 'mine' ? 'ring-2 ring-sky-500/50' : ''
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <span>我上传的译文</span>
                  <UserCheck className="h-4 w-4 text-sky-500" />
                </div>
                <div className="mt-1.5 truncate text-sm font-bold text-slate-900 dark:text-white">
                  {session ? `@${session.user.login}` : '登录后查看'}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">支持本人随时修订</div>
              </button>
            </section>

            {/* LEVEL 1: Official Unit Selector Grid (Original Official Names) */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  UNIT · 组合筛选（公式ロゴ）
                </h2>
                {selectedUnitId !== 'all' && (
                  <button
                    type="button"
                    onClick={() => handleSelectUnit('all')}
                    className="text-xs font-semibold text-sky-600 hover:text-sky-500 dark:text-sky-400"
                  >
                    返回全游戏时序
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-10">
                <button
                  type="button"
                  onClick={() => handleSelectUnit('all')}
                  className={`ag-glass-card flex flex-col items-center justify-between rounded-2xl p-3 text-center ${
                    selectedUnitId === 'all' ? 'ring-2 ring-sky-500/55' : ''
                  }`}
                >
                  <div className="flex h-10 items-center justify-center">
                    <Sparkles className="h-6 w-6 text-sky-500" />
                  </div>
                  <div className="mt-1.5 text-xs font-bold text-slate-800 dark:text-white">ALL</div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    {catalog.stats.totalStories} 段
                  </div>
                </button>

                {catalog.units.map((unit) => {
                  const st = unitStats.get(unit.id) ?? { total: 0, human: 0, ai: 0 };
                  const pct = st.total > 0 ? Math.round((st.human / st.total) * 100) : 0;
                  const isSelected = selectedUnitId === unit.id;
                  const displayUnitName =
                    unit.id === 'other' ? '283 Production' : unit.name;

                  return (
                    <button
                      key={unit.id}
                      type="button"
                      onClick={() => handleSelectUnit(unit.id)}
                      style={
                        isSelected
                          ? {
                              borderColor: unit.color,
                              boxShadow: `0 0 0 2px ${unit.color}55, 0 12px 30px -10px ${unit.color}55`,
                            }
                          : undefined
                      }
                      className="ag-glass-card group flex flex-col items-center justify-between rounded-2xl p-2.5 text-center"
                      title={displayUnitName}
                    >
                      <div className="flex h-10 w-full items-center justify-center px-1">
                        <img
                          src={getPortraitUrl(unit.logoFile, settings)}
                          alt={displayUnitName}
                          className="max-h-9 max-w-full object-contain transition group-hover:scale-105 dark:drop-shadow-[0_1px_6px_rgba(255,255,255,0.22)]"
                          onError={(e) => {
                            const img = e.currentTarget as HTMLImageElement;
                            if (!img.dataset.fallback) {
                              img.dataset.fallback = '1';
                              img.src = getRemotePortraitUrl(unit.logoFile, settings);
                            }
                          }}
                        />
                      </div>
                      <div className="mt-1.5 w-full">
                        <div className="truncate text-[10px] font-bold text-slate-800 dark:text-slate-100">
                          {displayUnitName}
                        </div>
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/10">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${pct}%`, backgroundColor: unit.color }}
                          />
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span>{pct}%</span>
                          {st.ai > 0 && (
                            <span className="font-semibold text-violet-600 dark:text-violet-300">
                              AI {st.ai}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* LEVEL 2: Official Idol Portraits Ribbon (Original JP Names) */}
            {selectedUnitId !== 'all' && visibleCharacters.length > 0 && (
              <section className="space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  IDOL · {activeUnit?.id === 'other' ? '283 Production' : activeUnit?.name}
                </h2>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCharId('all');
                      setVisibleLimit(60);
                    }}
                    className={`ag-glass-card flex items-center gap-2.5 rounded-2xl px-4 py-2.5 text-left ${
                      selectedCharId === 'all' ? 'ring-2 ring-sky-500/55' : ''
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">全员</div>
                      <div className="text-[10px] text-slate-400">个人卡 + 组合活动</div>
                    </div>
                  </button>

                  {visibleCharacters.map((ch) => {
                    const st = charStats.get(ch.id) ?? { total: 0, human: 0, ai: 0 };
                    const isSelected = selectedCharId === ch.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          setSelectedCharId(ch.id);
                          setVisibleLimit(60);
                        }}
                        style={
                          isSelected
                            ? {
                                borderColor: ch.color,
                                boxShadow: `0 0 0 2px ${ch.color}66`,
                              }
                            : undefined
                        }
                        className="ag-glass-card group flex items-center gap-3 rounded-2xl p-2 pr-4 text-left"
                      >
                        <div
                          className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border-2 bg-slate-100 dark:bg-slate-800"
                          style={{ borderColor: ch.color }}
                        >
                          <img
                            src={getPortraitUrl(ch.portraitFile, settings)}
                            alt={ch.nameJp}
                            className="h-full w-full object-cover object-top transition group-hover:scale-105"
                            onError={(e) => {
                              const img = e.currentTarget as HTMLImageElement;
                              if (!img.dataset.fallback) {
                                img.dataset.fallback = '1';
                                img.src = getRemotePortraitUrl(ch.portraitFile, settings);
                              } else {
                                img.style.display = 'none';
                              }
                            }}
                          />
                        </div>
                        <div>
                          <div className="text-sm font-bold text-slate-900 dark:text-white">
                            {ch.nameJp}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                            <span className="text-emerald-700 dark:text-emerald-400">人工 {st.human}</span>
                            {st.ai > 0 && (
                              <span className="font-semibold text-violet-600 dark:text-violet-300">
                                AI {st.ai}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCharId('__unit_events__');
                      setSubCategory('all');
                      setVisibleLimit(60);
                    }}
                    className={`ag-glass-card flex items-center gap-2 rounded-2xl px-4 py-2.5 text-left ${
                      selectedCharId === '__unit_events__' ? 'ring-2 ring-sky-500/55' : ''
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        シナリオイベント
                      </div>
                      <div className="text-[10px] text-slate-400">本组合活动剧情</div>
                    </div>
                  </button>
                </div>
              </section>
            )}

            {/* LEVEL 3: Category Tabs + Chronological Timeline + HD Card Art List */}
            <section className="ag-glass overflow-hidden rounded-3xl">
              <div className="space-y-3 border-b border-slate-200/60 px-5 py-4 dark:border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SUB_CATEGORY_TABS.map((t) => {
                      const isWhisperTab = t.key === 'whisper';
                      return (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => {
                            setSubCategory(t.key);
                            if (isWhisperTab) setStatusFilter('all');
                            setVisibleLimit(60);
                          }}
                          className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                            subCategory === t.key
                              ? isWhisperTab
                                ? 'bg-fuchsia-600 text-white shadow-sm'
                                : 'ag-accent-btn text-white'
                              : isWhisperTab
                                ? 'ag-glass-pill border border-fuchsia-400/40 text-fuchsia-700 hover:bg-fuchsia-500/15 dark:text-fuchsia-300'
                                : 'ag-glass-pill text-slate-600 hover:bg-white/75 dark:text-slate-300 dark:hover:bg-white/15'
                          }`}
                        >
                          {isWhisperTab && <Headphones className="h-3.5 w-3.5" />}
                          {t.label}
                          {isWhisperTab && whisperTabCount > 0 && (
                            <span className="font-mono text-[10px] opacity-85">
                              ({whisperTabCount})
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {claimsMap.size > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setStatusFilter(statusFilter === 'claimed' ? 'all' : 'claimed')
                        }
                        className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                          statusFilter === 'claimed'
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'ag-glass-pill border border-amber-400/40 text-amber-800 hover:bg-amber-500/15 dark:text-amber-200'
                        }`}
                        title="仅看当前有译者认领翻译中的卡片"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        翻译中 ({claimsMap.size})
                      </button>
                    )}
                    {session && (
                      <button
                        type="button"
                        onClick={() =>
                          setStatusFilter(statusFilter === 'my_claims' ? 'all' : 'my_claims')
                        }
                        className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                          statusFilter === 'my_claims'
                            ? 'ag-accent-btn text-white'
                            : 'ag-glass-pill text-slate-600 hover:bg-white/75 dark:text-slate-300'
                        }`}
                        title="仅看我本人已认领的话数"
                      >
                        <BookmarkCheck className="h-3.5 w-3.5 text-sky-500" />
                        我认领的 (
                        {
                          Array.from(claimsMap.values()).filter(
                            (c) => c.claimerGithubId === session.user.id,
                          ).length
                        }
                        )
                      </button>
                    )}
                    {subCategory !== 'whisper' && (
                      <label
                        className="ag-glass-pill inline-flex cursor-pointer select-none items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-white/75 dark:text-slate-300 dark:hover:bg-white/15"
                        title="默认隐藏无剧情脚本的占位卡片；耳语语音专属 S 卡请直接切换到「耳语语音」栏查看"
                      >
                        <input
                          type="checkbox"
                          checked={hideEmptyChapters}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setHideEmptyChapters(next);
                            try {
                              localStorage.setItem(
                                HIDE_EMPTY_CHAPTERS_KEY,
                                next ? 'true' : 'false',
                              );
                            } catch {
                              // Ignore storage restriction
                            }
                          }}
                          className="h-3.5 w-3.5 rounded accent-sky-500"
                        />
                        隐藏无剧情卡
                      </label>
                    )}
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      共 {filteredChapters.length} 组结果
                    </span>
                    <button
                      type="button"
                      onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                      className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-white/75 dark:text-slate-200 dark:hover:bg-white/15"
                    >
                      <ArrowDownUp className="h-3.5 w-3.5 text-sky-500" />
                      {sortOrder === 'desc' ? '最新时间倒序' : '实装时序正序'}
                    </button>
                  </div>
                </div>

                {availableYears.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                      <Calendar className="h-3.5 w-3.5" />
                      年份：
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedYear('all')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                        selectedYear === 'all'
                          ? 'ag-accent-btn text-white'
                          : 'ag-glass-pill text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      全部
                    </button>
                    {availableYears.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => setSelectedYear(yr)}
                        className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                          selectedYear === yr
                            ? 'ag-accent-btn text-white'
                            : 'ag-glass-pill text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {yr}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {filteredChapters.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-400">
                  当前筛选条件下暂无匹配的卡片或剧情，试试切换筛选器或清空搜索词。
                </div>
              ) : (
                <div className="divide-y divide-slate-200/50 dark:divide-white/8">
                  {filteredChapters.slice(0, visibleLimit).map((ch) => {
                    const humanPct = Math.round(
                      ((ch.humanFullCount + ch.humanPartialCount * 0.5) / Math.max(1, ch.totalStories)) * 100,
                    );
                    const chObj = ch.charId
                      ? catalog.characters.find((c) => c.id === ch.charId)
                      : null;
                    const cardThumbUrl = getCardAssetUrl(ch.thumbPath, settings);
                    const isEventBanner = ch.subCategory === 'event' && Boolean(cardThumbUrl);
                    const hasWhisperAudio = Boolean(ch.cardCode && whisperCardIds.has(ch.cardCode));
                    const chapterEps = storiesByChapter.get(ch.chapterKey) ?? [];
                    const chapterClaims = chapterEps
                      .map((e) => claimsMap.get(e.infoPath))
                      .filter((c): c is StoryClaimRecord => Boolean(c));

                    return (
                      <div
                        key={ch.chapterKey}
                        className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition hover:bg-white/45 dark:hover:bg-white/[0.04]"
                      >
                        <div
                          onClick={() => setActiveChapterKey(ch.chapterKey)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5"
                        >
                          {/* HD Card Thumbnail / Event Banner (fallback to official idol portrait) */}
                          {cardThumbUrl ? (
                            <img
                              src={cardThumbUrl}
                              alt={ch.title}
                              loading="lazy"
                              className={
                                isEventBanner
                                  ? 'h-12 w-24 shrink-0 rounded-xl border border-white/40 object-cover shadow-xs dark:border-white/15'
                                  : 'h-12 w-12 shrink-0 rounded-xl border border-white/40 object-cover shadow-xs dark:border-white/15'
                              }
                              onError={(e) => {
                                const img = e.currentTarget as HTMLImageElement;
                                if (chObj && !img.dataset.fallback) {
                                  img.dataset.fallback = '1';
                                  img.src = getPortraitUrl(chObj.portraitFile, settings);
                                } else {
                                  img.style.display = 'none';
                                }
                              }}
                            />
                          ) : chObj ? (
                            <img
                              src={getPortraitUrl(chObj.portraitFile, settings)}
                              alt={chObj.nameJp}
                              className="h-12 w-12 shrink-0 rounded-xl border-2 object-cover object-top"
                              style={{ borderColor: chObj.color }}
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            <div className="ag-glass-pill flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-sky-600 dark:text-sky-300">
                              283
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="ag-glass-pill rounded-md px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                {ch.releaseDate ?? '无日期'}
                              </span>
                              <span className="rounded-md bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                                {ch.typeLabel}
                              </span>
                              {ch.cardCode && (
                                <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-900/6 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-white/10 dark:text-slate-300">
                                  <Hash className="h-2.5 w-2.5" />
                                  {ch.cardCode}
                                </span>
                              )}
                              {hasWhisperAudio && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-fuchsia-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-fuchsia-700 dark:text-fuchsia-300">
                                  <Headphones className="h-2.5 w-2.5" />
                                  耳语语音
                                </span>
                              )}
                              {ch.charNameJp && (
                                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                  {ch.charNameJp}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 truncate text-sm font-bold text-slate-900 dark:text-white">
                              {ch.title}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                              {ch.isPlaceholder ? (
                                hasWhisperAudio ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-fuchsia-500/12 px-1.5 py-0.5 font-medium text-fuchsia-700 dark:text-fuchsia-300">
                                    已收录 S 卡耳语语音 · 点开抽屉在线试听 / 下载
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded bg-slate-500/12 px-1.5 py-0.5 font-medium text-slate-600 dark:text-slate-300">
                                    卡片占位 · 暂无剧情脚本（可看卡图 / 待补充）
                                  </span>
                                )
                              ) : (
                                <span>共 {ch.totalStories} 话</span>
                              )}
                              {ch.humanFullCount > 0 && (
                                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                                  人工全译 {ch.humanFullCount}
                                </span>
                              )}
                              {ch.humanPartialCount > 0 && (
                                <span className="font-medium text-amber-700 dark:text-amber-400">
                                  部分漏译 {ch.humanPartialCount}
                                </span>
                              )}
                              {ch.aiOnlyCount > 0 && (
                                <span className="inline-flex items-center gap-1 rounded bg-violet-500/12 px-1.5 py-0.5 font-semibold text-violet-700 dark:text-violet-300">
                                  <Bot className="h-3 w-3" />
                                  纯AI待补翻 {ch.aiOnlyCount}
                                </span>
                              )}
                              {ch.untranslatedCount > 0 && (
                                <span className="inline-flex items-center gap-1 rounded bg-rose-500/12 px-1.5 py-0.5 font-semibold text-rose-700 dark:text-rose-300">
                                  新卡未译 {ch.untranslatedCount}
                                </span>
                              )}
                              {chapterClaims.length > 0 && (
                                <span
                                  className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-800 dark:text-amber-200"
                                  title={chapterClaims
                                    .map((c) => `${c.claimerDisplayName} (@${c.claimerLogin})`)
                                    .join('、')}
                                >
                                  <Clock className="h-3 w-3" />
                                  翻译中 {chapterClaims.length}（
                                  {chapterClaims[0].claimerDisplayName}
                                  {chapterClaims.length > 1 ? ' 等' : ''}）
                                </span>
                              )}
                              {ch.translators.length > 0 && (
                                <span className="truncate text-slate-400">
                                  译者：{ch.translators.slice(0, 3).join('、')}
                                  {ch.translators.length > 3 ? ` 等${ch.translators.length}人` : ''}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <div className="hidden w-24 sm:block">
                            <div className="mb-1 flex justify-between text-[10px] text-slate-400">
                              <span>人工度</span>
                              <span>{humanPct}%</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/10">
                              <div
                                className="h-full rounded-full bg-emerald-500"
                                style={{ width: `${humanPct}%` }}
                              />
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={quickZipKey === ch.chapterKey}
                            onClick={() => void handleQuickExportZip(ch)}
                            className="ag-glass-pill inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-white/75 disabled:opacity-50 dark:text-slate-200 dark:hover:bg-white/15"
                            title="一键导出整卡标准未译原文压缩包 (.zip)"
                          >
                            {quickZipKey === ch.chapterKey ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FileArchive className="h-3.5 w-3.5 text-sky-500" />
                            )}
                            <span className="hidden md:inline">原文包</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setUploadState({
                                open: true,
                                stories: storiesByChapter.get(ch.chapterKey) ?? [],
                                title: ch.title,
                                preloadedFile: null,
                              })
                            }
                            className="ag-accent-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-white"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            <span className="hidden md:inline">提交</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveChapterKey(ch.chapterKey)}
                            className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                            title="展开卡面立绘与各话详情"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {filteredChapters.length > visibleLimit && (
                    <div className="py-4 text-center">
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((n) => n + 80)}
                        className="ag-glass-pill rounded-xl px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-white/75 dark:text-slate-200 dark:hover:bg-white/15"
                      >
                        加载更多（剩余 {filteredChapters.length - visibleLimit} 组）
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Drawers & Modals */}
      <ChapterDrawer
        chapter={activeChapter}
        stories={activeChapter ? (storiesByChapter.get(activeChapter.chapterKey) ?? []) : []}
        allChapters={catalog?.chapters ?? []}
        storiesByChapter={storiesByChapter}
        settings={settings}
        session={session}
        isAdmin={userIsAdmin}
        canShowVideoExport={canShowVideoExport}
        claimsMap={claimsMap}
        onRequestLogin={() => setAuthModalOpen(true)}
        onClaimUpdated={handleClaimUpdated}
        onClose={() => setActiveChapterKey(null)}
        onOpenUpload={(stories, title) => {
          setUploadState({ open: true, stories, title, preloadedFile: null });
        }}
        onOpenTxtImport={(story) => {
          setTxtModalState({ open: true, story });
        }}
        onOpenPreview={(payload) => {
          setPreviewState({ open: true, payload });
        }}
        onOpenBatchVideoExport={(chapter, stories) => {
          setBatchVideoExportState({ open: true, chapter, stories });
        }}
        onRetractedRefresh={() => runHotUpdate(settings, true)}
        onToast={showToast}
      />

      <TxtToCsvModal
        open={txtModalState.open}
        onClose={() => setTxtModalState({ open: false, story: null })}
        initialStory={txtModalState.story}
        allStories={catalog?.stories ?? []}
        settings={settings}
        session={session}
        onSendToUploader={(filename, csvContent, story) => {
          setUploadState({
            open: true,
            stories: story ? [story] : [],
            title: story ? `${story.cardOrEventName} #${story.part}` : filename,
            preloadedFile: { name: filename, content: csvContent },
          });
        }}
        onOpenPreview={(payload) => {
          setPreviewState({ open: true, payload });
        }}
        onToast={showToast}
      />

      <UploadModal
        open={uploadState.open}
        onClose={() =>
          setUploadState({ open: false, stories: [], title: '', preloadedFile: null })
        }
        contextTitle={uploadState.title}
        targetStories={uploadState.stories}
        preloadedFile={uploadState.preloadedFile}
        catalogByInfo={catalogByInfo}
        catalogByStoryId={catalogByStoryId}
        claimsMap={claimsMap}
        session={session}
        settings={settings}
        allowlist={allowlist}
        isAllowlisted={userIsAllowlisted}
        isAdmin={userIsAdmin}
        onRequestLogin={() => setAuthModalOpen(true)}
        onOpenPreview={(payload) => {
          setPreviewState({ open: true, payload });
        }}
        onSubmittedRefresh={() => runHotUpdate(settings, true)}
      />

      <StoryPreviewModal
        open={previewState.open}
        payload={previewState.payload}
        characters={catalog?.characters ?? []}
        settings={settings}
        session={session}
        isAdmin={userIsAdmin}
        canShowVideoExport={canShowVideoExport}
        catalogByInfo={catalogByInfo}
        claimsMap={claimsMap}
        onSubmitEditedCsv={({ name, content, story, title }) => {
          setPreviewState({ open: false, payload: null });
          setUploadState({
            open: true,
            stories: story ? [story] : [],
            title,
            preloadedFile: { name, content },
          });
        }}
        onOpenBatchVideoExport={(chapterKey) => {
          const ch = catalog?.chapters.find((c) => c.chapterKey === chapterKey) ?? null;
          if (!ch) return;
          const eps = storiesByChapter.get(ch.chapterKey) ?? [];
          setBatchVideoExportState({ open: true, chapter: ch, stories: eps });
        }}
        onClose={() => setPreviewState({ open: false, payload: null })}
        onToast={showToast}
      />

      <BatchVideoExportModal
        open={batchVideoExportState.open && canShowVideoExport}
        anchorChapter={batchVideoExportState.chapter}
        anchorStories={batchVideoExportState.stories}
        allChapters={catalog?.chapters ?? []}
        storiesByChapter={storiesByChapter}
        settings={settings}
        session={session}
        isAdmin={userIsAdmin}
        ownerFeatureEnabled={canShowVideoExport}
        onClose={() => setBatchVideoExportState({ open: false, chapter: null, stories: [] })}
        onToast={showToast}
      />

      <AnnouncementModal
        open={announcementOpen}
        onClose={() => {
          setAnnouncementOpen(false);
          setAnnouncementBannerDismissed(true);
        }}
      />

      <ContributorsModal
        open={contributorsOpen}
        catalog={catalog}
        allowlist={allowlist}
        onClose={() => setContributorsOpen(false)}
      />

      <AdminWhitelistModal
        open={adminWhitelistOpen}
        onClose={() => setAdminWhitelistOpen(false)}
        session={session}
        settings={settings}
        currentAllowlist={allowlist}
        onAllowlistUpdated={(next) => setAllowlist(next)}
        adminVideoExportEnabled={adminVideoExportEnabled}
        onToggleAdminVideoExport={handleToggleAdminVideoExport}
        onCatalogSyncCompleted={() => void runHotUpdate(settings, true)}
        onToast={showToast}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        settings={settings}
        onAuthenticated={(s) => {
          setSession(s);
          showToast(`欢迎，${s.translatorDisplayName} (@${s.user.login})！`);
        }}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSave={(next) => {
          saveSettings(next);
          setSettings(next);
          showToast('设置已保存并生效');
        }}
        onForceHotUpdate={() => runHotUpdate(settings, true)}
        onCheckAppUpdate={checkAppBinaryUpdate}
      />

      {/* Glass Toast */}
      {toast && (
        <div className="ag-glass-strong fixed bottom-5 right-5 z-50 rounded-2xl px-4 py-2.5 text-xs font-semibold text-slate-900 shadow-2xl dark:text-white">
          {toast}
        </div>
      )}
    </div>
  );
}
