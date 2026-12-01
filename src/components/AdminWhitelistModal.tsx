import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  ExternalLink,
  Loader2,
  Power,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { saveCachedAllowlist } from '../lib/data-service';
import {
  fetchAllowlistFromGitHubMain,
  lookupGitHubUserByLogin,
  saveAllowlistToGitHubMain,
} from '../lib/github-allowlist';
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
  onToast: (msg: string) => void;
}

export function AdminWhitelistModal({
  open,
  onClose,
  session,
  settings,
  currentAllowlist,
  onAllowlistUpdated,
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

  const refreshFromMain = async () => {
    if (!session) return;
    setLoading(true);
    setError('');
    try {
      const { config: fresh, sha } = await fetchAllowlistFromGitHubMain(settings, session.token);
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
    }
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

  const pendingIssuesUrl = `https://github.com/${settings.dataRepoOwner}/${settings.dataRepoName}/issues?q=is%3Aissue+is%3Aopen+label%3Awhitelist-request`;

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
                译者白名单管理（仅管理员可见）
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                绑定 GitHub 不可变数字 ID · 双层锁死（客户端预检 + 云端 Gatekeeper 强拦截）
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
