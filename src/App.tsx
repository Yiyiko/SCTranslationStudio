import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Bot,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileArchive,
  Github,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Upload,
  UserCheck,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { ChapterDrawer } from './components/ChapterDrawer';
import { SettingsModal } from './components/SettingsModal';
import { UploadModal } from './components/UploadModal';
import {
  checkAndSyncHotUpdate,
  exportChapterTemplatesZip,
  getPortraitUrl,
  getRemotePortraitUrl,
  loadCachedCatalog,
  loadSettings,
  saveSettings,
} from './lib/data-service';
import { loadAuthSession, saveAuthSession } from './lib/github-auth';
import { APP_VERSION, checkAppBinaryUpdate, type AppUpdateInfo } from './lib/updater';
import type {
  AppSettings,
  AuthSession,
  CatalogChapterGroup,
  CatalogStatusIndex,
  CatalogStoryEntry,
  RepoManifest,
  StorySubCategory,
} from './types/catalog';

type StatusFilter = 'all' | 'ai_only' | 'need_work' | 'human_full' | 'mine';

const SUB_CATEGORY_TABS: Array<{ key: 'all' | StorySubCategory; label: string }> = [
  { key: 'all', label: '全部分类' },
  { key: 'p_card', label: 'P卡剧情' },
  { key: 's_card', label: 'S卡剧情' },
  { key: 'produce_arc', label: '培育主线' },
  { key: 'event', label: '活动剧情' },
  { key: 'special', label: '特别剧情' },
  { key: 'daily_misc', label: '日常与杂项' },
];

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [session, setSession] = useState<AuthSession | null>(() => loadAuthSession());
  const [catalog, setCatalog] = useState<CatalogStatusIndex | null>(null);
  const [manifest, setManifest] = useState<RepoManifest | null>(null);
  const [syncing, setSyncing] = useState(true);
  const [syncError, setSyncError] = useState('');
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [toast, setToast] = useState('');

  // 4-Level Navigation State (imas-story style: Unit -> Character -> SubCategory & Chronological Timeline -> Chapter Drawer)
  const [selectedUnitId, setSelectedUnitId] = useState<string>('all');
  const [selectedCharId, setSelectedCharId] = useState<string>('all'); // 'all' | '__unit_events__' | char.id
  const [subCategory, setSubCategory] = useState<'all' | StorySubCategory>('all');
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
  }>({ open: false, stories: [], title: '' });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickZipKey, setQuickZipKey] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 4500);
  }, []);

  const runHotUpdate = useCallback(
    async (cfg: AppSettings, force = false) => {
      setSyncing(true);
      setSyncError('');
      try {
        const res = await checkAndSyncHotUpdate(cfg, force);
        setCatalog(res.catalog);
        setManifest(res.manifest);
        if (res.updatedFromRemote) {
          const delta =
            res.previousStoryCount !== null
              ? res.catalog.stats.humanFull - res.previousStoryCount
              : null;
          showToast(
            delta && delta > 0
              ? `资源索引已热更新：新增 ${delta} 篇人工全译剧情！`
              : `已热更新最新资源索引（共 ${res.catalog.stats.totalStories} 段剧情）`,
          );
        }
      } catch (e) {
        setSyncError(e instanceof Error ? e.message : String(e));
      } finally {
        setSyncing(false);
      }
    },
    [showToast],
  );

  // Startup lifecycle: instant cache paint -> silent hot-update -> binary update check
  useEffect(() => {
    let active = true;
    (async () => {
      const cached = await loadCachedCatalog();
      if (active && cached.catalog) {
        setCatalog(cached.catalog);
        setManifest(cached.manifest);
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

  // Fast lookup indexes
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

  // Unit & Character aggregated stats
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

  const activeUnit = useMemo(
    () => catalog?.units.find((u) => u.id === selectedUnitId) ?? null,
    [catalog, selectedUnitId],
  );

  const visibleCharacters = useMemo(() => {
    if (!catalog || selectedUnitId === 'all') return [];
    return catalog.characters.filter((c) => c.unitId === selectedUnitId);
  }, [catalog, selectedUnitId]);

  // Years available for current selection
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

  // Filtered & chronologically sorted chapters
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
      if (subCategory !== 'all' && ch.subCategory !== subCategory) return false;
      if (selectedYear !== 'all' && ch.year !== selectedYear) return false;

      if (statusFilter === 'ai_only' && ch.aiOnlyCount === 0) return false;
      if (statusFilter === 'need_work' && ch.humanPartialCount === 0 && ch.untranslatedCount === 0) return false;
      if (statusFilter === 'human_full' && ch.humanFullCount < ch.totalStories) return false;
      if (statusFilter === 'mine') {
        if (!uid) return false;
        const eps = storiesByChapter.get(ch.chapterKey) ?? [];
        if (!eps.some((e) => e.ownerGithubId === uid)) return false;
      }

      if (q) {
        const eps = storiesByChapter.get(ch.chapterKey) ?? [];
        const hitChapter =
          ch.title.toLowerCase().includes(q) ||
          (ch.charNameZh?.toLowerCase().includes(q) ?? false) ||
          (ch.charNameJp?.toLowerCase().includes(q) ?? false) ||
          ch.translators.some((t) => t.toLowerCase().includes(q));
        if (hitChapter) return true;
        return eps.some(
          (e) =>
            e.storyId.includes(q) ||
            e.title.toLowerCase().includes(q) ||
            e.titleZh.toLowerCase().includes(q) ||
            e.translator.toLowerCase().includes(q),
        );
      }

      return true;
    });

    const sorted = [...list].sort((a, b) => {
      const da = a.releaseDate ?? (sortOrder === 'desc' ? '0000-00-00' : '9999-99-99');
      const db = b.releaseDate ?? (sortOrder === 'desc' ? '0000-00-00' : '9999-99-99');
      if (da !== db) return sortOrder === 'desc' ? db.localeCompare(da) : da.localeCompare(db);
      return sortOrder === 'desc' ? b.timelineOrder - a.timelineOrder : a.timelineOrder - b.timelineOrder;
    });

    return sorted;
  }, [
    catalog,
    selectedUnitId,
    selectedCharId,
    subCategory,
    selectedYear,
    statusFilter,
    searchQuery,
    sortOrder,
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

  const themeAccent = activeUnit?.color ?? '#0284c7';

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-slate-50">
      {/* Subtle Top Unit Color Strip */}
      <div
        className="h-1 w-full transition-colors duration-300"
        style={{ backgroundColor: themeAccent }}
      />

      {/* Sticky Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <img
              src={getPortraitUrl('unit_283.webp', settings)}
              alt="283"
              className="h-8 w-auto object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900">
                  SC Translation Studio
                </h1>
                <span className="rounded-full bg-sky-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200">
                  v{APP_VERSION}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                闪耀色彩汉化协作管理台 · {settings.dataRepoOwner}/{settings.dataRepoName}
              </p>
            </div>
          </div>

          {/* Global Instant Search */}
          <div className="relative order-3 w-full md:order-2 md:max-w-md md:flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(60);
              }}
              placeholder="秒搜卡名、活动名、角色、剧情 ID、译者昵称..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-10 pr-4 text-sm text-slate-800 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>

          {/* Right Action Buttons */}
          <div className="order-2 flex items-center gap-2 md:order-3">
            <button
              type="button"
              onClick={() => void runHotUpdate(settings, true)}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              title={manifest ? `当前索引提交 ${manifest.commit} · 点击强制热更新` : '刷新资源索引'}
            >
              <RefreshCw className={`h-3.5 w-3.5 text-sky-600 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{syncing ? '热更中...' : '热更索引'}</span>
            </button>

            <button
              type="button"
              onClick={() => setUploadState({ open: true, stories: [], title: '' })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-sky-700"
            >
              <Upload className="h-3.5 w-3.5" />
              上传译文包
            </button>

            {session ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-1 pl-1.5 pr-2.5">
                <img
                  src={session.user.avatar_url}
                  alt={session.user.login}
                  className="h-6 w-6 rounded-full"
                />
                <span className="max-w-[90px] truncate text-xs font-semibold text-slate-800">
                  {session.translatorDisplayName}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    saveAuthSession(null);
                    setSession(null);
                    showToast('已退出 GitHub 登录');
                  }}
                  className="ml-0.5 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                  title="退出登录"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Github className="h-3.5 w-3.5" />
                登录留名
              </button>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              title="数据源与更新设置"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Binary App Auto-Update Notification Banner */}
      {appUpdate?.hasUpdate && (
        <div className="border-b border-sky-200 bg-sky-50 px-4 py-2.5">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs text-sky-900">
            <span className="flex items-center gap-2 font-medium">
              <Sparkles className="h-4 w-4 text-sky-600" />
              检测到客户端新版本 <strong>v{appUpdate.latestVersion}</strong>（当前 v{appUpdate.currentVersion}）
            </span>
            {appUpdate.canInstallInApp && appUpdate.installFn ? (
              <button
                type="button"
                onClick={() => void appUpdate.installFn?.()}
                className="rounded-lg bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-700"
              >
                一键下载并重启更新
              </button>
            ) : (
              <a
                href={appUpdate.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-700"
              >
                前往下载新版
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {syncError && !catalog && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-sm text-rose-800">
            <p className="font-semibold">无法连接汉化资源仓库索引</p>
            <p className="mt-1 text-xs text-rose-600">{syncError}</p>
            <button
              type="button"
              onClick={() => void runHotUpdate(settings, true)}
              className="mt-3 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
            >
              重试拉取
            </button>
          </div>
        )}

        {!catalog && !syncError && (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500">
            <Loader2 className="h-9 w-9 animate-spin text-sky-600" />
            <p className="mt-3 text-sm font-medium">正在从 SCTranslationData-zh 热加载全量剧情索引...</p>
          </div>
        )}

        {catalog && (
          <>
            {/* Management Status Filter & KPI Bar */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`rounded-2xl border p-3.5 text-left transition ${
                  statusFilter === 'all'
                    ? 'border-sky-400 bg-sky-50/50 ring-2 ring-sky-400/20'
                    : 'border-slate-200/80 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-[11px] font-medium text-slate-500">全库剧情总计</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {catalog.stats.totalStories.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  {catalog.stats.totalChapters.toLocaleString()} 个卡面/活动组
                </div>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'ai_only' ? 'all' : 'ai_only')}
                className={`rounded-2xl border p-3.5 text-left transition ${
                  statusFilter === 'ai_only'
                    ? 'border-violet-500 bg-violet-50 ring-2 ring-violet-500/25'
                    : 'border-violet-200/80 bg-violet-50/30 hover:border-violet-300'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-violet-700">
                  <span>纯 AI 待人工补翻</span>
                  <Bot className="h-4 w-4" />
                </div>
                <div className="mt-1 text-xl font-bold text-violet-900">
                  {catalog.stats.aiOnly.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-violet-600">点击一键筛出待补翻</div>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'need_work' ? 'all' : 'need_work')}
                className={`rounded-2xl border p-3.5 text-left transition ${
                  statusFilter === 'need_work'
                    ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/25'
                    : 'border-slate-200/80 bg-white hover:border-amber-300'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-amber-700">
                  <span>部分漏译 / 未翻译</span>
                  <Clock className="h-4 w-4" />
                </div>
                <div className="mt-1 text-xl font-bold text-amber-900">
                  {(catalog.stats.humanPartial + catalog.stats.untranslated).toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  漏译 {catalog.stats.humanPartial} · 未译 {catalog.stats.untranslated}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'human_full' ? 'all' : 'human_full')}
                className={`rounded-2xl border p-3.5 text-left transition ${
                  statusFilter === 'human_full'
                    ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/25'
                    : 'border-slate-200/80 bg-white hover:border-emerald-300'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-emerald-700">
                  <span>已人工全译</span>
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="mt-1 text-xl font-bold text-emerald-900">
                  {catalog.stats.humanFull.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-emerald-600">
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
                className={`col-span-2 rounded-2xl border p-3.5 text-left transition sm:col-span-1 ${
                  statusFilter === 'mine'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200/80 bg-white hover:border-slate-300'
                }`}
              >
                <div
                  className={`flex items-center justify-between text-[11px] font-medium ${
                    statusFilter === 'mine' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  <span>我上传的译文</span>
                  <UserCheck className="h-4 w-4" />
                </div>
                <div className="mt-1 text-sm font-bold">
                  {session ? `@${session.user.login}` : '登录后查看'}
                </div>
                <div
                  className={`mt-0.5 text-[11px] ${
                    statusFilter === 'mine' ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  支持本人随时修订更新
                </div>
              </button>
            </section>

            {/* LEVEL 1: Official Unit Selector Grid (imas-story style) */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  一级分类 · 选择组合（官网公式徽章）
                </h2>
                {selectedUnitId !== 'all' && (
                  <button
                    type="button"
                    onClick={() => handleSelectUnit('all')}
                    className="text-xs font-medium text-sky-600 hover:text-sky-700"
                  >
                    返回全游戏时序
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-10">
                {/* All Units card */}
                <button
                  type="button"
                  onClick={() => handleSelectUnit('all')}
                  className={`flex flex-col items-center justify-between rounded-2xl border p-3 text-center transition ${
                    selectedUnitId === 'all'
                      ? 'border-sky-500 bg-sky-50/70 shadow-sm ring-2 ring-sky-500/20'
                      : 'border-slate-200/80 bg-white hover:border-slate-300 hover:shadow-xs'
                  }`}
                >
                  <div className="flex h-10 items-center justify-center">
                    <Sparkles className="h-6 w-6 text-sky-600" />
                  </div>
                  <div className="mt-1.5 text-xs font-bold text-slate-800">全游戏时序</div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    {catalog.stats.totalStories} 段
                  </div>
                </button>

                {catalog.units.map((unit) => {
                  const st = unitStats.get(unit.id) ?? { total: 0, human: 0, ai: 0 };
                  const pct = st.total > 0 ? Math.round((st.human / st.total) * 100) : 0;
                  const isSelected = selectedUnitId === unit.id;

                  return (
                    <button
                      key={unit.id}
                      type="button"
                      onClick={() => handleSelectUnit(unit.id)}
                      style={
                        isSelected
                          ? { borderColor: unit.color, backgroundColor: `${unit.accentColor}66` }
                          : undefined
                      }
                      className={`group flex flex-col items-center justify-between rounded-2xl border p-2.5 text-center transition ${
                        isSelected
                          ? 'shadow-sm ring-2 ring-black/5'
                          : 'border-slate-200/80 bg-white hover:border-slate-300 hover:shadow-xs'
                      }`}
                    >
                      <div className="flex h-10 w-full items-center justify-center px-1">
                        <img
                          src={getPortraitUrl(unit.logoFile, settings)}
                          alt={unit.name}
                          className="max-h-9 max-w-full object-contain transition group-hover:scale-105"
                          onError={(e) => {
                            const img = e.currentTarget as HTMLImageElement;
                            if (!img.dataset.fallback) {
                              img.dataset.fallback = '1';
                              img.src = getRemotePortraitUrl(unit.logoFile, settings);
                            }
                          }}
                        />
                      </div>
                      <div className="mt-1 w-full">
                        <div className="truncate text-[11px] font-bold text-slate-800">
                          {unit.shortName}
                        </div>
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: unit.color }}
                          />
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span>人工 {pct}%</span>
                          {st.ai > 0 && <span className="font-semibold text-violet-600">AI {st.ai}</span>}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* LEVEL 2: Official Character Portraits Ribbon (when a unit is chosen) */}
            {selectedUnitId !== 'all' && visibleCharacters.length > 0 && (
              <section className="space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  二级分类 · {activeUnit?.nameZh} 成员（官网公式立绘）
                </h2>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCharId('all');
                      setVisibleLimit(60);
                    }}
                    className={`flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-left transition ${
                      selectedCharId === 'all'
                        ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold">全组成员</div>
                      <div
                        className={`text-[10px] ${
                          selectedCharId === 'all' ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        含个人卡与组合活动
                      </div>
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
                            ? { borderColor: ch.color, boxShadow: `0 0 0 2px ${ch.color}40` }
                            : undefined
                        }
                        className={`group flex items-center gap-3 rounded-2xl border bg-white p-2 pr-4 text-left transition ${
                          isSelected ? 'shadow-sm' : 'border-slate-200/90 hover:border-slate-300'
                        }`}
                      >
                        <div
                          className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border-2 bg-slate-100"
                          style={{ borderColor: ch.color }}
                        >
                          <img
                            src={getPortraitUrl(ch.portraitFile, settings)}
                            alt={ch.nameZh}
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
                          <div className="text-sm font-bold text-slate-900">{ch.nameZh}</div>
                          <div className="text-[11px] text-slate-400">{ch.nameJp}</div>
                          <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                            <span className="text-emerald-700">人工 {st.human}</span>
                            {st.ai > 0 && (
                              <span className="font-semibold text-violet-600">AI待翻 {st.ai}</span>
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
                    className={`flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-left transition ${
                      selectedCharId === '__unit_events__'
                        ? 'border-sky-600 bg-sky-50 text-sky-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold">本组合活动剧情</div>
                      <div className="text-[10px] text-slate-400">按活动实装时序浏览</div>
                    </div>
                  </button>
                </div>
              </section>
            )}

            {/* LEVEL 3: Category Tabs + Chronological Year Timeline + Card/Event List */}
            <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
              {/* Toolbar */}
              <div className="space-y-3 border-b border-slate-100 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* SubCategory Tabs */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SUB_CATEGORY_TABS.map((t) => (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => {
                          setSubCategory(t.key);
                          setVisibleLimit(60);
                        }}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                          subCategory === t.key
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {/* Sort Order Toggle */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400">
                      共 {filteredChapters.length} 组结果
                    </span>
                    <button
                      type="button"
                      onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ArrowDownUp className="h-3.5 w-3.5 text-sky-600" />
                      {sortOrder === 'desc' ? '最新时间倒序' : '实装时序正序'}
                    </button>
                  </div>
                </div>

                {/* Year Timeline Strip */}
                {availableYears.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                      <Calendar className="h-3.5 w-3.5" />
                      年份时序：
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedYear('all')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                        selectedYear === 'all'
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      全部年份
                    </button>
                    {availableYears.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => setSelectedYear(yr)}
                        className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                          selectedYear === yr
                            ? 'bg-sky-600 text-white'
                            : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {yr}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Card / Event Rows */}
              {filteredChapters.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-400">
                  当前筛选条件下暂无匹配的卡片或剧情，试试切换筛选器或清空搜索词。
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredChapters.slice(0, visibleLimit).map((ch) => {
                    const humanPct = Math.round(
                      ((ch.humanFullCount + ch.humanPartialCount * 0.5) / Math.max(1, ch.totalStories)) * 100,
                    );
                    const chObj = ch.charId
                      ? catalog.characters.find((c) => c.id === ch.charId)
                      : null;

                    return (
                      <div
                        key={ch.chapterKey}
                        className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition hover:bg-slate-50/80"
                      >
                        <div
                          onClick={() => setActiveChapterKey(ch.chapterKey)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5"
                        >
                          {/* Mini character avatar or type pill */}
                          {chObj ? (
                            <img
                              src={getPortraitUrl(chObj.portraitFile, settings)}
                              alt={chObj.nameZh}
                              className="h-11 w-11 shrink-0 rounded-xl border object-cover object-top"
                              style={{ borderColor: chObj.color }}
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-xs font-bold text-sky-700">
                              283
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                                {ch.releaseDate ?? '无日期'}
                              </span>
                              <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
                                {ch.typeLabel}
                              </span>
                              {ch.charNameZh && (
                                <span className="text-xs font-semibold text-slate-700">
                                  {ch.charNameZh}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 truncate text-sm font-bold text-slate-900">
                              {ch.title}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                              <span>共 {ch.totalStories} 话</span>
                              {ch.humanFullCount > 0 && (
                                <span className="font-medium text-emerald-700">
                                  人工全译 {ch.humanFullCount}
                                </span>
                              )}
                              {ch.humanPartialCount > 0 && (
                                <span className="font-medium text-amber-700">
                                  部分漏译 {ch.humanPartialCount}
                                </span>
                              )}
                              {ch.aiOnlyCount > 0 && (
                                <span className="inline-flex items-center gap-1 rounded bg-violet-50 px-1.5 py-0.5 font-semibold text-violet-700">
                                  <Bot className="h-3 w-3" />
                                  纯AI待补翻 {ch.aiOnlyCount}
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

                        {/* Progress + Quick Actions */}
                        <div className="flex shrink-0 items-center gap-2">
                          <div className="hidden w-24 sm:block">
                            <div className="mb-1 flex justify-between text-[10px] text-slate-400">
                              <span>人工度</span>
                              <span>{humanPct}%</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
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
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            title="一键导出整卡标准未译原文压缩包 (.zip)"
                          >
                            {quickZipKey === ch.chapterKey ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FileArchive className="h-3.5 w-3.5 text-sky-600" />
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
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            <Download className="hidden" />
                            <Upload className="h-3.5 w-3.5" />
                            <span className="hidden md:inline">提交</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveChapterKey(ch.chapterKey)}
                            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            title="展开各话详情"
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
                        className="rounded-xl border border-slate-200 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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

      {/* Modals & Drawers */}
      <ChapterDrawer
        chapter={activeChapter}
        stories={activeChapter ? (storiesByChapter.get(activeChapter.chapterKey) ?? []) : []}
        settings={settings}
        session={session}
        onClose={() => setActiveChapterKey(null)}
        onOpenUpload={(stories, title) => {
          setUploadState({ open: true, stories, title });
        }}
        onToast={showToast}
      />

      <UploadModal
        open={uploadState.open}
        onClose={() => setUploadState({ open: false, stories: [], title: '' })}
        contextTitle={uploadState.title}
        targetStories={uploadState.stories}
        catalogByInfo={catalogByInfo}
        catalogByStoryId={catalogByStoryId}
        session={session}
        settings={settings}
        onRequestLogin={() => setAuthModalOpen(true)}
        onSubmittedRefresh={() => runHotUpdate(settings, true)}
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
          showToast('设置已保存');
        }}
        onForceHotUpdate={() => runHotUpdate(settings, true)}
        onCheckAppUpdate={checkAppBinaryUpdate}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
