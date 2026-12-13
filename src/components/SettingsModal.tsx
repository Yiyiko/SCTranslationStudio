import { useEffect, useState } from 'react';
import {
  FolderOpen,
  HardDrive,
  Monitor,
  Moon,
  RefreshCw,
  Save,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearDesktopAssetCache,
  formatBytesCompact,
  getDesktopAssetCacheStats,
  isDesktopTauri,
  openDesktopAssetCacheDir,
  type DesktopAssetCacheStats,
} from '../lib/desktop-asset-cache';
import { APP_VERSION, type AppUpdateInfo } from '../lib/updater';
import type { AppSettings, ThemeMode } from '../types/catalog';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onForceHotUpdate: () => Promise<void>;
  onCheckAppUpdate: () => Promise<AppUpdateInfo>;
}

export function SettingsModal({
  open,
  onClose,
  settings,
  onSave,
  onForceHotUpdate,
  onCheckAppUpdate,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [checking, setChecking] = useState(false);
  const [updateMsg, setUpdateMsg] = useState('');
  const [cacheStats, setCacheStats] = useState<DesktopAssetCacheStats | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const desktopMode = isDesktopTauri();

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    if (desktopMode) {
      void getDesktopAssetCacheStats().then((st) => setCacheStats(st));
    }
  }, [open, settings, desktopMode]);

  if (!open) return null;

  const handleClearAssetCache = async () => {
    setClearingCache(true);
    try {
      const next = await clearDesktopAssetCache();
      if (next) setCacheStats(next);
    } finally {
      setClearingCache(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  const handleAppUpdateCheck = async () => {
    setChecking(true);
    setUpdateMsg('');
    try {
      const info = await onCheckAppUpdate();
      if (info.hasUpdate) {
        setUpdateMsg(`发现新版本 v${info.latestVersion}！请前往下载或点击顶部更新横幅。`);
      } else {
        setUpdateMsg(`当前 v${info.currentVersion} 已是最新版。`);
      }
    } finally {
      setChecking(false);
    }
  };

  const themeOptions: Array<{ key: ThemeMode; label: string; icon: typeof Monitor }> = [
    { key: 'system', label: '跟随系统主题', icon: Monitor },
    { key: 'light', label: '浅色液态玻璃', icon: Sun },
    { key: 'dark', label: '深色液态玻璃', icon: Moon },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-md">
      <div className="ag-glass-strong flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-sky-500" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              液态玻璃主题、数据源与更新设置
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {/* Theme Mode Picker */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
              外观与主题模式（自动适配系统明暗与强调色）
            </label>
            <div className="grid grid-cols-3 gap-2">
              {themeOptions.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDraft({ ...draft, themeMode: key })}
                  className={`flex flex-col items-center gap-1.5 rounded-2xl border p-3 text-xs font-semibold transition ${
                    draft.themeMode === key
                      ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'ag-glass-pill text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>
            <label className="mt-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={draft.useUnitAurora}
                onChange={(e) => setDraft({ ...draft, useUnitAurora: e.target.checked })}
                className="h-4 w-4 rounded accent-sky-500"
              />
              选中组合时自动切换极光玻璃应援光晕（关闭则始终跟随系统强调色）
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                目标数据仓库 Owner
              </label>
              <input
                type="text"
                value={draft.dataRepoOwner}
                onChange={(e) => setDraft({ ...draft, dataRepoOwner: e.target.value })}
                className="ag-glass-input w-full rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                目标数据仓库名称
              </label>
              <input
                type="text"
                value={draft.dataRepoName}
                onChange={(e) => setDraft({ ...draft, dataRepoName: e.target.value })}
                className="ag-glass-input w-full rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              高清卡图源基址（默认对接自有网关 assets.283-studio.org）
            </label>
            <input
              type="text"
              value={draft.cardArtBaseUrl}
              onChange={(e) => setDraft({ ...draft, cardArtBaseUrl: e.target.value })}
              className="ag-glass-input w-full rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                完整演出素材源 URL（Spine / 音频 / 背景）
              </label>
              <input
                type="text"
                value={draft.performanceAssetBaseUrl}
                onChange={(e) => setDraft({ ...draft, performanceAssetBaseUrl: e.target.value })}
                placeholder="https://assets.283-studio.org/assets"
                className="ag-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                默认预览模式（移动端默认快速）
              </label>
              <select
                value={draft.defaultPreviewMode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaultPreviewMode: e.target.value === 'performance' ? 'performance' : 'quick',
                  })
                }
                className="ag-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
              >
                <option value="quick">快速模式（20/24 字宽标尺校对）</option>
                <option value="performance">完整演出模式（Pixi + Spine 动态立绘）</option>
              </select>
            </div>
          </div>

          {desktopMode && (
            <div className="ag-glass space-y-2.5 rounded-2xl p-3.5">
              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={draft.enableDesktopAssetCache}
                  onChange={(e) =>
                    setDraft({ ...draft, enableDesktopAssetCache: e.target.checked })
                  }
                  className="h-4 w-4 rounded accent-sky-500"
                />
                <HardDrive className="h-4 w-4 text-emerald-500" />
                启用桌面端演出素材本地缓存（Spine 立绘 / 背景 / 语音自动落盘，重复校对秒开）
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 pl-6 text-[11px] text-slate-500 dark:text-slate-400">
                <div>
                  {cacheStats ? (
                    <span>
                      已缓存 <strong className="text-slate-800 dark:text-slate-200">{cacheStats.fileCount}</strong> 个文件 ·{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {formatBytesCompact(cacheStats.totalBytes)}
                      </strong>
                      {cacheStats.hitCount + cacheStats.missCount > 0 && (
                        <>
                          {' '}
                          · 本次命中 {cacheStats.hitCount} / 下载 {cacheStats.missCount}
                        </>
                      )}
                    </span>
                  ) : (
                    <span>正在读取缓存统计...</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void openDesktopAssetCacheDir()}
                    className="ag-glass-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-white/75 dark:text-slate-200"
                  >
                    <FolderOpen className="h-3 w-3 text-sky-500" />
                    打开目录
                  </button>
                  <button
                    type="button"
                    disabled={clearingCache || !cacheStats || cacheStats.fileCount === 0}
                    onClick={() => void handleClearAssetCache()}
                    className="ag-glass-pill inline-flex items-center gap-1 rounded-lg border border-rose-400/35 px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-500/15 disabled:opacity-40 dark:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    {clearingCache ? '清理中...' : '清空缓存'}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              自定义索引加速镜像地址（可选）
            </label>
            <input
              type="text"
              value={draft.customMirrorUrl}
              onChange={(e) => setDraft({ ...draft, customMirrorUrl: e.target.value })}
              placeholder="例如：https://yiyiko.github.io/SCTranslationData-zh"
              className="ag-glass-input w-full rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              GitHub OAuth App Client ID（可选）
            </label>
            <input
              type="text"
              value={draft.githubOAuthClientId}
              onChange={(e) => setDraft({ ...draft, githubOAuthClientId: e.target.value })}
              placeholder="Ov23li..."
              className="ag-glass-input w-full rounded-xl px-3 py-2 font-mono text-sm text-slate-800 dark:text-slate-100"
            />
          </div>

          <label className="ag-glass flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={draft.autoCheckUpdatesOnStart}
              onChange={(e) => setDraft({ ...draft, autoCheckUpdatesOnStart: e.target.checked })}
              className="h-4 w-4 rounded accent-sky-500"
            />
            每次启动自动检测资源索引热更新与客户端新版本（每日 11:30 自动同步新卡）
          </label>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/60 pt-4 dark:border-white/10">
            <button
              type="button"
              onClick={() => void onForceHotUpdate()}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 hover:bg-white/70 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <RefreshCw className="h-3.5 w-3.5 text-sky-500" />
              立即热更资源索引
            </button>
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleAppUpdateCheck()}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 hover:bg-white/70 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-500" />
              检测客户端更新 (v{APP_VERSION})
            </button>
          </div>
          {updateMsg && <p className="text-xs text-sky-600 dark:text-sky-400">{updateMsg}</p>}

          <p className="text-[11px] leading-relaxed text-slate-400">
            完整演出播放内核基于开源项目{' '}
            <a
              href="https://github.com/AsaHikari/ShinyScenarioViewer"
              target="_blank"
              rel="noreferrer"
              className="text-sky-500 underline"
            >
              AsaHikari/ShinyScenarioViewer
            </a>
            （AGPL-3.0-only，补丁源码位于本仓库 <code className="font-mono">public/scenario-player/</code>）。如使用录屏投稿，请按原作者说明注明播放器来源。
          </p>
          </div>

          <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200/60 px-6 py-3.5 dark:border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
            >
              取消
            </button>
            <button
              type="submit"
              className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white"
            >
              <Save className="h-3.5 w-3.5" />
              保存设置
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
