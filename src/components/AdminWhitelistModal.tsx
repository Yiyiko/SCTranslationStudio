import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  Crown,
  ExternalLink,
  Loader2,
  Power,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { saveCachedAllowlist } from '../lib/data-service';
import { isVideoExportOwner } from '../lib/offline-video-exporter';
import {
  fetchAllowlistFromGitHubMain,
  lookupGitHubUserByLogin,
  saveAllowlistToGitHubMain,
} from '../lib/github-allowlist';
import {
  DEFAULT_PLUGIN_REPO,
  fetchLatestCatalogSyncRun,
  fetchLatestPluginSyncRun,
  fetchPluginSyncStatus,
  getCatalogSyncActionsUrl,
  getPluginActionsUrl,
  triggerPluginSync,
  triggerScViewerCardSync,
  type PluginSyncStatus,
  type PluginWorkflowRun,
} from '../lib/github-plugin-sync';
import type {
  AllowlistConfig,
  AllowlistMode,
  AppSettings,
  AuthSession,
} from '../types/catalog';

interface AdminWhitelistModalProps {
  open: boolean;
  onClose: () => void;
  session: AuthSession | null;
  settings: AppSettings;
  currentAllowlist: AllowlistConfig | null;
  onAllowlistUpdated: (next: AllowlistConfig) => void;
  adminVideoExportEnabled: boolean;
  onToggleAdminVideoExport: (next: boolean) => void;
  onCatalogSyncCompleted?: () => void;
  onToast: (msg: string) => void;
}

export function AdminWhitelistModal({
  open,
  onClose,
  session,
  settings,
  currentAllowlist,
  onAllowlistUpdated,
  adminVideoExportEnabled,
  onToggleAdminVideoExport,
  onCatalogSyncCompleted,
  onToast,
}: AdminWhitelistModalProps) {
  const [config, setConfig] = useState<AllowlistConfig | null>(currentAllowlist);
  const [fileSha, setFileSha] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [newLogin, setNewLogin] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newNote, setNewNote] = useState('');

  const [pluginStatus, setPluginStatus] = useState<PluginSyncStatus | null>(null);
  const [pluginStatusLoading, setPluginStatusLoading] = useState(false);
  const [syncTriggering, setSyncTriggering] = useState(false);
  const [scvTriggering, setScvTriggering] = useState(false);
  const [activeSyncRun, setActiveSyncRun] = useState<PluginWorkflowRun | null>(null);
  const [activeCatalogRun, setActiveCatalogRun] = useState<PluginWorkflowRun | null>(null);
  const [syncNotice, setSyncNotice] = useState('');
  const [syncError, setSyncError] = useState('');
  const pollTimerRef = useRef<number | null>(null);
  const catalogPollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (catalogPollTimerRef.current !== null) {
      window.clearTimeout(catalogPollTimerRef.current);
      catalogPollTimerRef.current = null;
    }
  };

  const refreshPluginStatus = async () => {
    if (!session) return;
    setPluginStatusLoading(true);
    try {
      const status = await fetchPluginSyncStatus(settings, session.token);
      setPluginStatus(status);
      if (
        status.latestRun &&
        (status.latestRun.status === 'queued' || status.latestRun.status === 'in_progress')
      ) {
        setActiveSyncRun(status.latestRun);
      }
    } catch {
      // Non-fatal: keep panel usable even if manifest probe fails
    } finally {
      setPluginStatusLoading(false);
    }
  };

  const refreshFromMain = async () => {
    if (!session) return;
    setLoading(true);
    setError('');
    try {
      const [{ config: fresh, sha }] = await Promise.all([
        fetchAllowlistFromGitHubMain(settings, session.token),
        refreshPluginStatus(),
      ]);
      setConfig(fresh);
      setFileSha(sha);
      await saveCachedAllowlist(fresh);
      onAllowlistUpdated(fresh);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && session) {
      void refreshFromMain();
    } else {
      stopPolling();
    }
    return () => stopPolling();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session]);

  if (!open || !session) return null;

  const commitChange = async (next: AllowlistConfig, msg: string) => {
    if (!fileSha) {
      setError('尚未加载最新文件 SHA，请先点击刷新。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await saveAllowlistToGitHubMain({
        nextConfig: next,
        sha: fileSha,
        session,
        settings,
        commitMessage: msg,
      });
      setConfig(saved.config);
      setFileSha(saved.sha);
      await saveCachedAllowlist(saved.config);
      onAllowlistUpdated(saved.config);
      onToast('白名单已提交至主仓库，约 40 秒后全球热更生效');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleAddTranslator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config || !newLogin.trim()) return;
    setSaving(true);
    setError('');
    try {
      const ghUser = await lookupGitHubUserByLogin(newLogin, session.token);
      const existsIdx = config.translators.findIndex(
        (t) =>
          (t.id !== null && t.id === ghUser.id) ||
          t.login.toLowerCase() === ghUser.login.toLowerCase(),
      );
      const entry = {
        id: ghUser.id,
        login: ghUser.login,
        displayName: (newDisplayName.trim() || ghUser.name || ghUser.login).trim(),
        note: newNote.trim() || undefined,
        enabled: true,
        addedAt: new Date().toISOString(),
        addedBy: session.user.login,
      };
      const nextTranslators = [...config.translators];
      if (existsIdx >= 0) {
        nextTranslators[existsIdx] = { ...nextTranslators[existsIdx], ...entry };
      } else {
        nextTranslators.push(entry);
      }
      await commitChange(
        { ...config, translators: nextTranslators },
        `chore(allowlist): add translator @${ghUser.login} (${ghUser.id})`,
      );
      setNewLogin('');
      setNewDisplayName('');
      setNewNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (idx: number) => {
    if (!config) return;
    const target = config.translators[idx];
    const nextList = config.translators.map((t, i) =>
      i === idx ? { ...t, enabled: !t.enabled } : t,
    );
    await commitChange(
      { ...config, translators: nextList },
      `chore(allowlist): ${target.enabled ? 'disable' : 'enable'} @${target.login}`,
    );
  };

  const handleRemove = async (idx: number) => {
    if (!config) return;
    const target = config.translators[idx];
    const nextList = config.translators.filter((_, i) => i !== idx);
    await commitChange(
      { ...config, translators: nextList },
      `chore(allowlist): remove @${target.login}`,
    );
  };

  const handleModeChange = async (mode: AllowlistMode) => {
    if (!config || config.mode === mode) return;
    await commitChange({ ...config, mode }, `chore(allowlist): switch mode to ${mode}`);
  };

  const startPollPluginSync = (triggeredAtMs: number, prevRunId: number | null) => {
    stopPolling();
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const latest = await fetchLatestPluginSyncRun(settings, session.token);
        if (latest) {
          const isNewRun =
            (prevRunId !== null && latest.id !== prevRunId) ||
            Date.parse(latest.createdAt) >= triggeredAtMs - 15_000;
          if (isNewRun) {
            setActiveSyncRun(latest);
            if (latest.status === 'completed') {
              stopPolling();
              if (latest.conclusion === 'success') {
                setSyncNotice(
                  '✅ 译文已同步并构建完成！GitHub Pages 约 30 秒发布生效，游戏内刷新页面即可加载最新译文。',
                );
                onToast('游戏插件译文同步完成，约 30 秒后刷新游戏生效');
              } else {
                setSyncError(`同步任务结束（${latest.conclusion ?? 'failed'}），请点击右侧链接查看 Actions 日志。`);
              }
              void refreshPluginStatus();
              return;
            }
            setSyncNotice(
              latest.status === 'queued'
                ? '已触发同步任务，正在排队等待 GitHub Actions 分配执行器...'
                : '正在同步 SCTranslationData-zh 译文并重新构建游戏插件数据...',
            );
          }
        }
      } catch {
        // ignore transient polling error
      }
      if (attempts < 40) {
        pollTimerRef.current = window.setTimeout(() => {
          void poll();
        }, 4000);
      } else {
        setSyncNotice('同步任务仍在云端运行，可点击右侧链接查看实时进度。');
      }
    };
    pollTimerRef.current = window.setTimeout(() => {
      void poll();
    }, 3500);
  };

  const handleTriggerPluginSync = async () => {
    setSyncTriggering(true);
    setSyncError('');
    setSyncNotice('正在向 ShinyColors-zh 发送手动同步指令...');
    const prevRunId = pluginStatus?.latestRun?.id ?? activeSyncRun?.id ?? null;
    try {
      const res = await triggerPluginSync({ session, settings });
      const viaLabel =
        res.method === 'workflow_dispatch'
          ? 'Workflow Dispatch'
          : res.method === 'repository_dispatch'
            ? 'Repository Dispatch'
            : '同步触发标记';
      setSyncNotice(`已通过 ${viaLabel} 触发同步任务，正在监听构建进度...`);
      onToast('已触发 ShinyColors-zh 游戏插件同步，约 1 分钟后生效');
      startPollPluginSync(Date.parse(res.triggeredAt), prevRunId);
    } catch (e) {
      setSyncNotice('');
      setSyncError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncTriggering(false);
    }
  };

  const startPollCatalogSync = (triggeredAtMs: number, prevRunId: number | null) => {
    if (catalogPollTimerRef.current !== null) {
      window.clearTimeout(catalogPollTimerRef.current);
      catalogPollTimerRef.current = null;
    }
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const latest = await fetchLatestCatalogSyncRun(settings, session.token);
        if (latest) {
          const isNewRun =
            (prevRunId !== null && latest.id !== prevRunId) ||
            Date.parse(latest.createdAt) >= triggeredAtMs - 15_000;
          if (isNewRun) {
            setActiveCatalogRun(latest);
            if (latest.status === 'completed') {
              if (catalogPollTimerRef.current !== null) {
                window.clearTimeout(catalogPollTimerRef.current);
                catalogPollTimerRef.current = null;
              }
              if (latest.conclusion === 'success') {
                setSyncNotice(
                  '✅ R2 新卡/剧情索引与原文模板已同步完成！正在自动刷新工作台目录（若尚未生效约 15 秒后再次刷新即可）。',
                );
                onToast('R2 新卡与剧情同步完成，正在热更新工作台目录...');
                onCatalogSyncCompleted?.();
                catalogPollTimerRef.current = window.setTimeout(() => {
                  onCatalogSyncCompleted?.();
                }, 15_000);
              } else {
                setSyncError(
                  `R2 同步任务结束（${latest.conclusion ?? 'failed'}），请点击上方 R2 同步进度链接查看 Actions 日志。`,
                );
              }
              return;
            }
            setSyncNotice(
              latest.status === 'queued'
                ? '已触发 R2 目录同步任务，正在排队等待 GitHub Actions 分配执行器...'
                : '正在从 R2 网关拉取新卡/新剧情并重新编译工作台目录与原文 CSV 模板...',
            );
          }
        }
      } catch {
        // ignore transient polling error
      }
      if (attempts < 45) {
        catalogPollTimerRef.current = window.setTimeout(() => {
          void poll();
        }, 4000);
      } else {
        setSyncNotice('R2 同步任务仍在云端运行，可点击上方 R2 同步进度链接查看实时日志。');
      }
    };
    catalogPollTimerRef.current = window.setTimeout(() => {
      void poll();
    }, 3500);
  };

  const handleTriggerScViewerSync = async () => {
    setScvTriggering(true);
    setSyncError('');
    setSyncNotice('正在触发 R2（assets.283-studio.org）新卡与剧情目录同步...');
    let prevRunId = activeCatalogRun?.id ?? null;
    try {
      const prevRun = await fetchLatestCatalogSyncRun(settings, session.token);
      if (prevRun) prevRunId = prevRun.id;
    } catch {
      // non-fatal
    }
    try {
      const res = await triggerScViewerCardSync({ session, settings });
      const viaLabel = res.method === 'workflow_dispatch' ? 'Workflow Dispatch' : '触发文件';
      setSyncNotice(`已通过 ${viaLabel} 触发 R2 新卡/剧情同步任务，正在监听构建进度...`);
      onToast('已触发 R2 新卡/剧情同步，完成后将自动刷新工作台目录');
      startPollCatalogSync(Date.parse(res.triggeredAt), prevRunId);
    } catch (e) {
      setSyncNotice('');
      setSyncError(e instanceof Error ? e.message : String(e));
    } finally {
      setScvTriggering(false);
    }
  };

  const formatLocalTime = (iso: string | null | undefined): string => {
    if (!iso) return '未知';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const pendingIssuesUrl = `https://github.com/${settings.dataRepoOwner}/${settings.dataRepoName}/issues?q=is%3Aissue+is%3Aopen+label%3Awhitelist-request`;
  const pluginActionsUrl =
    activeSyncRun?.htmlUrl ??
    pluginStatus?.latestRun?.htmlUrl ??
    getPluginActionsUrl(settings.dataRepoOwner, DEFAULT_PLUGIN_REPO);
  const catalogActionsUrl =
    activeCatalogRun?.htmlUrl ??
    getCatalogSyncActionsUrl(settings.dataRepoOwner, settings.dataRepoName);
  const pluginSyncRunning =
    syncTriggering ||
    activeSyncRun?.status === 'queued' ||
    activeSyncRun?.status === 'in_progress';
  const catalogSyncRunning =
    scvTriggering ||
    activeCatalogRun?.status === 'queued' ||
    activeCatalogRun?.status === 'in_progress';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-md">
      <div className="ag-glass-strong flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="ag-accent-btn flex h-9 w-9 items-center justify-center rounded-2xl text-white">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                管理员控制台（白名单 & 游戏插件同步）
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                一键将译者上传的剧情同步至游戏插件 · 译者白名单双层锁死管理
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void refreshFromMain()}
              className="ag-glass-pill rounded-xl p-2 text-slate-600 hover:bg-white/75 dark:text-slate-300 dark:hover:bg-white/15"
              title="从 main 分支拉取最新白名单"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Primary Owner Private Video Export Switch (Hidden from all non-owner accounts) */}
          {isVideoExportOwner(session) && (
            <div className="ag-glass space-y-2.5 rounded-2xl border border-fuchsia-400/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Video className="h-4 w-4 text-fuchsia-500" />
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    站长私有工具：离线视频 / ASS 导出
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      adminVideoExportEnabled
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {adminVideoExportEnabled ? '已对本人启用' : '已隐藏（默认）'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !adminVideoExportEnabled;
                    onToggleAdminVideoExport(next);
                    onToast(
                      next
                        ? '已为你本人开启离线视频 / ASS 导出入口（仅当前设备生效）'
                        : '已关闭并隐藏离线视频 / ASS 导出入口',
                    );
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                    adminVideoExportEnabled
                      ? 'bg-fuchsia-600 text-white shadow hover:bg-fuchsia-700'
                      : 'ag-glass-pill text-slate-700 hover:bg-white/80 dark:text-slate-200'
                  }`}
                >
                  <Power className="h-3.5 w-3.5" />
                  {adminVideoExportEnabled ? '关闭导出功能' : '开启导出功能'}
                </button>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                仅站长账号（<code className="font-mono">@{session.user.login}</code>）可见此开关。普通用户及其他管理员界面完全不展示任何视频导出按钮；开启后可在剧情抽屉与预览页使用单话及关联卡批量直出。
              </p>
            </div>
          )}

          {/* Manual Sync to ShinyColors-zh Game Plugin */}
          <div className="ag-glass space-y-3 rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CloudUpload className="h-4 w-4 text-sky-500" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  游戏插件译文同步（{settings.dataRepoOwner}/{DEFAULT_PLUGIN_REPO}）
                </span>
                {pluginSyncRunning ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    同步构建中
                  </span>
                ) : pluginStatus?.isUpToDate ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    已同步最新
                  </span>
                ) : pluginStatus?.pluginSyncedCommit && pluginStatus?.dataLatestCommit ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                    有新译文待同步
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-3">
                <a
                  href={catalogActionsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 hover:text-amber-500 dark:text-amber-400"
                >
                  R2 同步进度
                  <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href={pluginActionsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:text-sky-500 dark:text-sky-400"
                >
                  插件同步进度
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 rounded-xl bg-slate-900/5 px-3 py-2 text-[11px] text-slate-600 dark:bg-white/5 dark:text-slate-300 sm:grid-cols-2">
              <div>
                <span className="text-slate-400">游戏插件线上：</span>
                {pluginStatusLoading && !pluginStatus ? (
                  <span>读取中...</span>
                ) : (
                  <>
                    <code className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                      {pluginStatus?.pluginSyncedCommit
                        ? pluginStatus.pluginSyncedCommit.slice(0, 8)
                        : '未知'}
                    </code>
                    {pluginStatus?.pluginVersion && (
                      <span className="ml-1 text-[10px] text-slate-400">
                        (v{pluginStatus.pluginVersion})
                      </span>
                    )}
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      上次同步：{formatLocalTime(pluginStatus?.pluginGeneratedAt)}
                    </div>
                  </>
                )}
              </div>
              <div>
                <span className="text-slate-400">译文仓库最新：</span>
                {pluginStatusLoading && !pluginStatus ? (
                  <span>读取中...</span>
                ) : (
                  <>
                    <code className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                      {pluginStatus?.dataLatestCommit
                        ? pluginStatus.dataLatestCommit.slice(0, 8)
                        : '未知'}
                    </code>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      提交时间：{formatLocalTime(pluginStatus?.dataLatestAt)}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={pluginSyncRunning}
                onClick={() => void handleTriggerPluginSync()}
                className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {pluginSyncRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="h-3.5 w-3.5" />
                )}
                {pluginSyncRunning ? '正在同步进游戏插件...' : '立即同步译文进游戏插件'}
              </button>
              <button
                type="button"
                disabled={catalogSyncRunning}
                onClick={() => void handleTriggerScViewerSync()}
                className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 hover:bg-white/75 disabled:opacity-50 dark:text-slate-200 dark:hover:bg-white/15"
                title="立刻从 R2 网关（assets.283-studio.org）同步最新直采卡图、剧情目录与原文 CSV 模板到工作台"
              >
                {catalogSyncRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                )}
                {catalogSyncRunning ? '正在同步 R2 新资源...' : '立即同步 R2 新卡/剧情到工作台'}
              </button>
            </div>

            {syncNotice && (
              <div className="rounded-xl bg-sky-500/12 px-3.5 py-2 text-[11px] text-sky-800 dark:text-sky-200">
                {syncNotice}
              </div>
            )}
            {syncError && (
              <div className="rounded-xl bg-rose-500/12 px-3.5 py-2 text-[11px] text-rose-700 dark:text-rose-300">
                {syncError}
              </div>
            )}
          </div>

          {/* Gatekeeper Policy Mode */}
          {config && (
            <div className="ag-glass rounded-2xl p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Shield className="h-4 w-4 text-sky-500" />
                  非白名单投稿拦截策略
                </span>
                <a
                  href={pendingIssuesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:text-sky-500 dark:text-sky-400"
                >
                  查看待审批申请 Issue（回复 /approve 即可放行）
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleModeChange('strict')}
                  className={`rounded-xl border p-3 text-left text-xs transition ${
                    config.mode === 'strict'
                      ? 'border-sky-500 bg-sky-500/15 text-sky-900 dark:text-sky-200'
                      : 'ag-glass-pill text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <div className="font-bold">🔒 严格模式（strict · 推荐）</div>
                  <div className="mt-0.5 text-[11px] opacity-80">
                    仅白名单内译者可上传；绕过客户端强提 PR 时云端直接拒绝并自动关闭
                  </div>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleModeChange('review')}
                  className={`rounded-xl border p-3 text-left text-xs transition ${
                    config.mode === 'review'
                      ? 'border-sky-500 bg-sky-500/15 text-sky-900 dark:text-sky-200'
                      : 'ag-glass-pill text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <div className="font-bold">🛡️ 混合审批模式（review）</div>
                  <div className="mt-0.5 text-[11px] opacity-80">
                    白名单内秒级自动合入；白名单外 PR 自动挂起等待管理员人工审核
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Add Translator Form */}
          <form onSubmit={handleAddTranslator} className="ag-glass space-y-3 rounded-2xl p-4">
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
              快速添加译者至白名单（自动解析 GitHub 数字 ID 防改名）
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input
                type="text"
                value={newLogin}
                onChange={(e) => setNewLogin(e.target.value)}
                placeholder="GitHub 用户名（必填）"
                required
                className="ag-glass-input rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
              />
              <input
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="译者常用署名（选填）"
                className="ag-glass-input rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
              />
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="备注（如群昵称，选填）"
                className="ag-glass-input rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={saving || loading || !newLogin.trim()}
              className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
              查询 GitHub ID 并加入白名单
            </button>
          </form>

          {error && (
            <div className="rounded-xl bg-rose-500/12 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Whitelist Member List */}
          {config && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  已授权白名单译者（{config.translators.length} 人）+ 管理员（{config.admins.length} 人）
                </span>
                <span className="font-mono text-[10px]">更新于 {config.updatedAt.slice(0, 16).replace('T', ' ')}</span>
              </div>

              {/* Admins */}
              {config.admins.map((a) => (
                <div
                  key={`admin-${a.login}`}
                  className="ag-glass flex items-center justify-between rounded-xl px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                      <Crown className="h-3 w-3" />
                      管理员
                    </span>
                    <span className="font-bold text-slate-900 dark:text-white">@{a.login}</span>
                    {a.id && <span className="font-mono text-[10px] text-slate-400">ID: {a.id}</span>}
                  </div>
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400">永久授权</span>
                </div>
              ))}

              {/* Translators */}
              {config.translators.length === 0 ? (
                <div className="ag-glass rounded-xl p-6 text-center text-xs text-slate-400">
                  目前白名单内仅有管理员账号。可在上方输入译者 GitHub 用户名添加，或在申请 Issue 下回复 <code className="rounded bg-black/5 px-1 dark:bg-white/10">/approve</code> 自动录入。
                </div>
              ) : (
                config.translators.map((t, idx) => (
                  <div
                    key={`${t.id ?? t.login}-${idx}`}
                    className={`ag-glass flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs ${
                      !t.enabled ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <CheckCircle2
                        className={`h-4 w-4 ${t.enabled ? 'text-emerald-500' : 'text-slate-400'}`}
                      />
                      <span className="font-bold text-slate-900 dark:text-white">@{t.login}</span>
                      {t.displayName && (
                        <span className="rounded bg-sky-500/12 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                          {t.displayName}
                        </span>
                      )}
                      {t.id && <span className="font-mono text-[10px] text-slate-400">ID: {t.id}</span>}
                      {t.note && <span className="text-[11px] text-slate-400">· {t.note}</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleToggleEnabled(idx)}
                        className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-white/75 dark:text-slate-200 dark:hover:bg-white/15"
                      >
                        <Power className="h-3 w-3" />
                        {t.enabled ? '暂停' : '恢复'}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleRemove(idx)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-600"
                        title="移出白名单"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
