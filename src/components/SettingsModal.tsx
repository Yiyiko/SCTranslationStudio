import { useState } from 'react';
import { RefreshCw, Save, Settings, Sparkles, X } from 'lucide-react';
import { APP_VERSION, type AppUpdateInfo } from '../lib/updater';
import type { AppSettings } from '../types/catalog';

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

  if (!open) return null;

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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-sky-600" />
            <h2 className="text-base font-semibold text-slate-900">数据源、热更新与 OAuth 设置</h2>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-6">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">目标数据仓库 Owner</label>
              <input
                type="text"
                value={draft.dataRepoOwner}
                onChange={(e) => setDraft({ ...draft, dataRepoOwner: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">目标数据仓库名称</label>
              <input
                type="text"
                value={draft.dataRepoName}
                onChange={(e) => setDraft({ ...draft, dataRepoName: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              自定义加速镜像地址（可选，优先于默认 GitHub Pages / jsDelivr）
            </label>
            <input
              type="text"
              value={draft.customMirrorUrl}
              onChange={(e) => setDraft({ ...draft, customMirrorUrl: e.target.value })}
              placeholder="例如：https://yiyiko.github.io/SCTranslationData-zh 或本地调试地址"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              GitHub OAuth App Client ID（可选，用于免 Token 设备码一键登录）
            </label>
            <input
              type="text"
              value={draft.githubOAuthClientId}
              onChange={(e) => setDraft({ ...draft, githubOAuthClientId: e.target.value })}
              placeholder="Ov23li..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm"
            />
          </div>

          <label className="flex items-center gap-2.5 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={draft.autoCheckUpdatesOnStart}
              onChange={(e) => setDraft({ ...draft, autoCheckUpdatesOnStart: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-sky-600"
            />
            每次启动自动检测资源索引热更新与客户端新版本
          </label>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => void onForceHotUpdate()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              立即热更资源索引
            </button>
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleAppUpdateCheck()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-600" />
              检测客户端更新 (v{APP_VERSION})
            </button>
          </div>
          {updateMsg && <p className="text-xs text-sky-700">{updateMsg}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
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
