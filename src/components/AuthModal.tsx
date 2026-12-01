import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Github, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import {
  loginWithPersonalToken,
  pollDeviceOAuthToken,
  startDeviceOAuthFlow,
  type DeviceCodeResponse,
} from '../lib/github-auth';
import type { AppSettings, AuthSession } from '../types/catalog';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onAuthenticated: (session: AuthSession) => void;
}

export function AuthModal({ open, onClose, settings, onAuthenticated }: AuthModalProps) {
  const hasOAuthClient = Boolean(settings.githubOAuthClientId.trim());
  const [tab, setTab] = useState<'pat' | 'device'>(hasOAuthClient ? 'device' : 'pat');
  const [pat, setPat] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [deviceInfo, setDeviceInfo] = useState<DeviceCodeResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setDeviceInfo(null);
      setError('');
      setLoading(false);
    }
  }, [open]);

  if (!open) return null;

  const handlePatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pat.trim()) return;
    setLoading(true);
    setError('');
    try {
      const session = await loginWithPersonalToken(pat, displayName);
      onAuthenticated(session);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleStartDeviceFlow = async () => {
    if (!settings.githubOAuthClientId.trim()) {
      setError('尚未在设置中填写 GitHub OAuth Client ID，请先使用右侧 Token 快速登录或在设置中配置。');
      return;
    }
    setLoading(true);
    setError('');
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const info = await startDeviceOAuthFlow(settings.githubOAuthClientId);
      setDeviceInfo(info);
      window.open(info.verification_uri, '_blank', 'noopener,noreferrer');
      const session = await pollDeviceOAuthToken(
        settings.githubOAuthClientId,
        info.device_code,
        info.interval,
        ac.signal,
      );
      if (displayName.trim()) {
        session.translatorDisplayName = displayName.trim();
      }
      onAuthenticated(session);
      onClose();
    } catch (err) {
      if (!ac.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-md">
      <div className="ag-glass-strong w-full max-w-lg overflow-hidden rounded-3xl">
        <div className="flex items-center justify-between border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900">
              <Github className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">登录 GitHub 译者账号</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">提交的译文将以本人身份 Commit 并在新仓库 Contributors 留名</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-600 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6">
          <div className="mb-5 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setTab('pat')}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                tab === 'pat' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              GitHub Token 快捷登录（推荐）
            </button>
            <button
              type="button"
              onClick={() => setTab('device')}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                tab === 'device' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              OAuth 浏览器设备授权
            </button>
          </div>

          <div className="mb-4">
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              译者署名昵称（写入 CSV 末尾 译者 行，留空默认使用 GitHub 昵称）
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="例如：巡礼 / 魚見 / 你的译者常用ID"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>

          {tab === 'pat' ? (
            <form onSubmit={handlePatSubmit} className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700">
                    Personal Access Token (classic)
                  </label>
                  <a
                    href="https://github.com/settings/tokens/new?description=SC%20Translation%20Studio&scopes=public_repo,read:user"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:text-sky-700"
                  >
                    一键生成 Token（自动勾选 public_repo）
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="password"
                    value={pat}
                    onChange={(e) => setPat(e.target.value)}
                    placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                    required
                    className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3.5 font-mono text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                  />
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-xl bg-sky-50/70 p-3 text-xs text-sky-800">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
                <span>
                  Token 仅保存在你本机本地缓存中，只用于自动 Fork、以你本人 GitHub 账号提交译文分支与创建 PR，不会上传至任何第三方服务器。
                </span>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">{error}</div>
              )}

              <button
                type="submit"
                disabled={loading || !pat.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                验证并登录 GitHub
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              {deviceInfo ? (
                <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-5 text-center">
                  <p className="text-xs text-slate-600">请在打开的 GitHub 页面输入以下 8 位授权码：</p>
                  <div className="my-3 font-mono text-3xl font-bold tracking-widest text-slate-900">
                    {deviceInfo.user_code}
                  </div>
                  <div className="flex items-center justify-center gap-2 text-xs text-sky-700">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在等待浏览器确认授权...
                  </div>
                  <a
                    href={deviceInfo.verification_uri}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-600 underline"
                  >
                    重新打开 {deviceInfo.verification_uri}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-slate-600">
                    使用 GitHub OAuth Device Flow 授权，无需复制 Token。请在「设置」中填入仓库管理员提供的 OAuth App Client ID。
                  </p>
                  <button
                    type="button"
                    onClick={handleStartDeviceFlow}
                    disabled={loading}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <Github className="h-4 w-4" />
                    获取授权码并打开 GitHub
                  </button>
                </div>
              )}
              {error && (
                <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">{error}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
