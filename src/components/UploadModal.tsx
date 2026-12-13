import { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileArchive,
  FileCheck2,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { formatRemainingClaimDays } from '../lib/claims-service';
import { getWhitelistRequestIssueUrl } from '../lib/github-allowlist';
import {
  submitTranslationsToGitHub,
  type SubmissionResult,
  type SubmitProgressEvent,
} from '../lib/github-submit';
import { isPureAiTranslator, stageSubmissionFile, type StagedSubmissionFile } from '../lib/lint-core';
import type {
  AllowlistConfig,
  AppSettings,
  AuthSession,
  CatalogStoryEntry,
  StoryClaimRecord,
} from '../types/catalog';
import type { StoryPreviewLaunchPayload } from './StoryPreviewModal';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  contextTitle: string;
  targetStories: CatalogStoryEntry[];
  preloadedFile?: { name: string; content: string } | null;
  catalogByInfo: Map<string, CatalogStoryEntry>;
  catalogByStoryId: Map<string, CatalogStoryEntry>;
  claimsMap?: Map<string, StoryClaimRecord>;
  session: AuthSession | null;
  settings: AppSettings;
  allowlist: AllowlistConfig | null;
  isAllowlisted: boolean;
  isAdmin: boolean;
  onRequestLogin: () => void;
  onOpenPreview: (payload: StoryPreviewLaunchPayload) => void;
  onSubmittedRefresh: () => Promise<void>;
}

export function UploadModal({
  open,
  onClose,
  contextTitle,
  targetStories,
  preloadedFile,
  catalogByInfo,
  catalogByStoryId,
  claimsMap,
  session,
  settings,
  allowlist,
  isAllowlisted,
  isAdmin,
  onRequestLogin,
  onOpenPreview,
  onSubmittedRefresh,
}: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [staged, setStaged] = useState<StagedSubmissionFile[]>([]);
  const [renameConfirmed, setRenameConfirmed] = useState(true);
  const [proxyEnabled, setProxyEnabled] = useState(false);
  const [proxyTranslatorName, setProxyTranslatorName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<SubmitProgressEvent | null>(null);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [expandedFileIdx, setExpandedFileIdx] = useState<number | null>(null);

  const allowlistMode = allowlist?.mode ?? 'strict';
  const isStrictBlocked = Boolean(session && !isAllowlisted && allowlistMode === 'strict');
  const isReviewUnlisted = Boolean(session && !isAllowlisted && allowlistMode === 'review');
  const proxyNameTrimmed = proxyTranslatorName.trim();
  const isProxyMissingName = proxyEnabled && !proxyNameTrimmed;
  const isProxyAiName = proxyEnabled && Boolean(proxyNameTrimmed) && isPureAiTranslator(proxyNameTrimmed);

  useEffect(() => {
    if (!open || !preloadedFile) return;
    const forcedSingle = targetStories.length === 1 ? targetStories[0] : null;
    const item = stageSubmissionFile({
      originalName: preloadedFile.name,
      rawContent: preloadedFile.content,
      catalogByInfo,
      catalogByStoryId,
      currentUserId: session?.user.id ?? null,
      currentUserLogin: session?.user.login ?? null,
      fallbackTranslatorName: session?.translatorDisplayName ?? '',
      overrideTranslatorName: proxyEnabled && proxyNameTrimmed ? proxyNameTrimmed : undefined,
      forcedStory: forcedSingle,
      isAdmin,
    });
    setStaged([item]);
    setResult(null);
    setSubmitError('');
  }, [open, preloadedFile, targetStories, catalogByInfo, catalogByStoryId, session, isAdmin]);

  // Live re-stage existing files whenever proxy-upload toggle or proxy translator name changes
  useEffect(() => {
    const override = proxyEnabled && proxyNameTrimmed ? proxyNameTrimmed : undefined;
    setStaged((prev) => {
      if (prev.length === 0) return prev;
      return prev.map((existing) =>
        stageSubmissionFile({
          originalName: existing.originalName,
          rawContent: existing.originalContent,
          catalogByInfo,
          catalogByStoryId,
          currentUserId: session?.user.id ?? null,
          currentUserLogin: session?.user.login ?? null,
          fallbackTranslatorName: session?.translatorDisplayName ?? '',
          overrideTranslatorName: override,
          forcedStory: existing.matchedStory,
          isAdmin,
        }),
      );
    });
  }, [proxyEnabled, proxyNameTrimmed, catalogByInfo, catalogByStoryId, session, isAdmin]);

  const summary = useMemo(() => {
    const blocked = staged.filter(
      (f) => f.permissionStatus === 'blocked_other_owner' || f.permissionStatus === 'unmatched' || f.errorCount > 0,
    );
    const adminReview = staged.filter((f) => f.permissionStatus === 'admin_review');
    const ready = staged.filter(
      (f) =>
        f.errorCount === 0 &&
        f.acceptedRepoPath.trim() !== '' &&
        f.permissionStatus !== 'blocked_other_owner' &&
        f.permissionStatus !== 'unmatched',
    );
    return { blocked, adminReview, ready };
  }, [staged]);

  if (!open) return null;

  const ingestFileList = async (fileList: FileList | File[]) => {
    setParsing(true);
    setSubmitError('');
    setResult(null);
    const items: Array<{ name: string; content: string }> = [];

    try {
      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.zip')) {
          const zip = await JSZip.loadAsync(file);
          for (const [entryName, entry] of Object.entries(zip.files)) {
            if (entry.dir || !entryName.toLowerCase().endsWith('.csv')) continue;
            if (entryName.includes('__MACOSX')) continue;
            const text = await entry.async('string');
            items.push({ name: `${file.name}/${entryName}`, content: text });
          }
        } else if (lower.endsWith('.csv')) {
          const text = await file.text();
          items.push({ name: file.name, content: text });
        }
      }

      const forcedSingle = targetStories.length === 1 && items.length === 1 ? targetStories[0] : null;
      const override = proxyEnabled && proxyNameTrimmed ? proxyNameTrimmed : undefined;
      const nextStaged = items.map((item) =>
        stageSubmissionFile({
          originalName: item.name,
          rawContent: item.content,
          catalogByInfo,
          catalogByStoryId,
          currentUserId: session?.user.id ?? null,
          currentUserLogin: session?.user.login ?? null,
          fallbackTranslatorName: session?.translatorDisplayName ?? '',
          overrideTranslatorName: override,
          forcedStory: forcedSingle,
          isAdmin,
        }),
      );

      setStaged((prev) => {
        const map = new Map(prev.map((p) => [p.infoPath ?? p.originalName, p]));
        for (const n of nextStaged) {
          map.set(n.infoPath ?? n.originalName, n);
        }
        return Array.from(map.values());
      });
    } catch (e) {
      setSubmitError(`文件解析失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setParsing(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files?.length) {
      void ingestFileList(e.dataTransfer.files);
    }
  };

  const handleSubmit = async () => {
    if (!session) {
      onRequestLogin();
      return;
    }
    if (
      isStrictBlocked ||
      isProxyMissingName ||
      isProxyAiName ||
      summary.ready.length === 0 ||
      summary.blocked.length > 0 ||
      !renameConfirmed
    ) {
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    setResult(null);
    try {
      const res = await submitTranslationsToGitHub({
        files: summary.ready,
        session,
        settings,
        titleSummary: contextTitle || summary.ready[0].matchedStory?.cardOrEventName || '剧情汉化提交',
        proxyTranslatorName: proxyEnabled ? proxyNameTrimmed : undefined,
        onProgress: setProgress,
      });
      setResult(res);
      if (res.state === 'merged') {
        void onSubmittedRefresh();
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const resetAndClose = () => {
    setStaged([]);
    setProxyEnabled(false);
    setProxyTranslatorName('');
    setResult(null);
    setSubmitError('');
    setProgress(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-md">
      <div className="ag-glass-strong flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              译文快捷上传 · 自动重命名与规范校验
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {contextTitle ? `当前定位：${contextTitle} · ` : ''}支持直接拖入整卡 .zip 压缩包或多选 .csv，自动检测重命名、归属权保护并留名提交
            </p>
          </div>
          <button
            onClick={resetAndClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-600 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {!session && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              <span>请先登录 GitHub 译者账号，提交的译文才能校验白名单、登记归属并在仓库 Contributors 留名。</span>
              <button
                type="button"
                onClick={onRequestLogin}
                className="shrink-0 rounded-xl bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900"
              >
                立即登录
              </button>
            </div>
          )}

          {/* Allowlist Verification Banner */}
          {session && isStrictBlocked && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200">
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <div>
                  <div className="font-bold">
                    当前账号 @{session.user.login} 尚未加入译者白名单（严格模式）
                  </div>
                  <p className="mt-0.5 opacity-90">
                    仓库已启用双层白名单保护，仅白名单内的认证译者可提交译文（未授权 PR 亦会被云端门禁自动关闭）。你仍可拖入文件做本地体检，或点击右侧申请加入白名单。
                  </p>
                </div>
              </div>
              <a
                href={getWhitelistRequestIssueUrl(settings, session.user.login)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 font-semibold text-white transition hover:bg-rose-700"
              >
                <UserPlus className="h-3.5 w-3.5" />
                申请加入译者白名单
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}

          {session && isReviewUnlisted && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <div className="font-bold">
                    当前账号 @{session.user.login} 不在白名单内（审核模式）
                  </div>
                  <p className="mt-0.5 opacity-90">
                    仍可正常提交 PR，但会转入管理员人工审核队列而不会自动合入；加入白名单后即可享受秒级自动合入。
                  </p>
                </div>
              </div>
              <a
                href={getWhitelistRequestIssueUrl(settings, session.user.login)}
                target="_blank"
                rel="noreferrer"
                className="ag-glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
              >
                <UserPlus className="h-3.5 w-3.5" />
                申请白名单
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}

          {session && isAllowlisted && (
            <div className="flex items-center justify-between rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                白名单已认证：@{session.user.login}
                {isAdmin ? '（仓库管理员）' : '（认证译者）'}
              </span>
              <span className="text-[11px] opacity-80">
                门禁模式：{allowlistMode === 'strict' ? '严格白名单' : '白名单直通 + 访客审核'}
              </span>
            </div>
          )}

          {/* Proxy Translator Upload Toggle (Default OFF) */}
          <div className="ag-glass rounded-2xl px-4 py-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <Users className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    代其他译者上传（为其他译者署名）
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    默认关闭；开启后可将本次上传所有 CSV 的「译者」署名统一设为目标译者昵称，并在 PR 说明中记录由你代传
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={proxyEnabled}
                onClick={() => setProxyEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  proxyEnabled ? 'bg-sky-500' : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                    proxyEnabled ? 'translate-x-5.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {proxyEnabled && (
              <div className="mt-3 border-t border-slate-200/60 pt-3 dark:border-white/10">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  被代传译者的署名（必填 · 将实时写入下方所有文件 CSV 的「译者」行）
                </label>
                <input
                  type="text"
                  value={proxyTranslatorName}
                  onChange={(e) => setProxyTranslatorName(e.target.value)}
                  placeholder="请输入目标译者昵称，例如：真乃推 / 某某译者"
                  className="ag-glass-input mt-1.5 w-full rounded-xl px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 dark:text-white"
                />
                {isProxyMissingName && (
                  <p className="mt-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    ⚠️ 请先填写目标译者署名，填好后方可提交
                  </p>
                )}
                {isProxyAiName && (
                  <p className="mt-1.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    ❌ 人工译文提交通道禁止署名为纯 AI 模型名，请填写真实译者昵称
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Drop Zone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 px-6 py-8 text-center transition hover:border-sky-400 hover:bg-sky-50/30"
          >
            <input
              ref={inputRef}
              type="file"
              accept=".zip,.csv"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void ingestFileList(e.target.files);
                e.target.value = '';
              }}
            />
            {parsing ? (
              <Loader2 className="h-8 w-8 animate-spin text-sky-600" />
            ) : (
              <UploadCloud className="h-9 w-9 text-sky-600" />
            )}
            <p className="mt-2 text-sm font-semibold text-slate-800">
              拖拽整卡压缩包（.zip）或剧情文件（.csv）到此处，或点击选择文件
            </p>
            <p className="mt-1 text-xs text-slate-500">
              程序会自动剥离 Excel BOM、规范化换行符、依据 info 逻辑路径给出统一标准重命名建议，并拦截任何误删改他人译文的操作
            </p>
          </div>

          {/* Staged Rename & Lint Preview Table */}
          {staged.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  智能重命名建议与规范体检（共 {staged.length} 份文件）
                </h3>
                <button
                  type="button"
                  onClick={() => setStaged([])}
                  className="text-xs text-slate-500 hover:text-rose-600"
                >
                  清空列表
                </button>
              </div>

              <div className="space-y-2.5">
                {staged.map((item, idx) => {
                  const isBlocked =
                    item.permissionStatus === 'blocked_other_owner' ||
                    item.permissionStatus === 'unmatched' ||
                    item.errorCount > 0;
                  const isExpanded = expandedFileIdx === idx;

                  return (
                    <div
                      key={`${item.originalName}-${idx}`}
                      className={`rounded-xl border p-3.5 text-xs ${
                        isBlocked
                          ? 'border-rose-200 bg-rose-50/40'
                          : item.permissionStatus === 'admin_review'
                            ? 'border-amber-200 bg-amber-50/30'
                            : 'border-emerald-200 bg-emerald-50/25'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          {/* Original -> Canonical Rename Preview */}
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                            <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-slate-600 ring-1 ring-slate-200">
                              <FileArchive className="h-3 w-3 text-slate-400" />
                              {item.originalName}
                            </span>
                            <ArrowRight className="h-3.5 w-3.5 text-sky-600" />
                            <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-2 py-0.5 font-semibold text-sky-900 ring-1 ring-sky-200">
                              <FileCheck2 className="h-3 w-3 text-sky-600" />
                              {item.suggestedRepoPath ?? '未匹配到标准路径'}
                            </span>
                          </div>

                          {/* Permission & Translator status */}
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            {item.permissionStatus === 'blocked_other_owner' ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                                <Lock className="h-3.5 w-3.5" />
                                {item.permissionMessage}
                              </span>
                            ) : item.permissionStatus === 'admin_review' ? (
                              <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                                <ShieldAlert className="h-3.5 w-3.5" />
                                {item.permissionMessage}
                              </span>
                            ) : item.permissionStatus === 'unmatched' ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                {item.permissionMessage}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                <Sparkles className="h-3.5 w-3.5" />
                                {item.permissionMessage}
                              </span>
                            )}
                          </div>

                          {(() => {
                            const otherClaim = item.infoPath ? claimsMap?.get(item.infoPath) : null;
                            if (!otherClaim || otherClaim.claimerGithubId === session?.user.id) {
                              return null;
                            }
                            return (
                              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] text-amber-900">
                                <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                                <span>
                                  防撞车提醒：该话正由 <strong>{otherClaim.claimerDisplayName}</strong> (@
                                  {otherClaim.claimerLogin}) 认领翻译中（
                                  {formatRemainingClaimDays(otherClaim.expiresAt)}）。
                                </span>
                                <a
                                  href={otherClaim.issueUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-0.5 font-semibold underline"
                                >
                                  查看 #{otherClaim.issueNumber}
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              </div>
                            );
                          })()}

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                            <span>署名：<strong>{item.translator || '未填写'}</strong></span>
                            <span>
                              规范体检：
                              {item.errorCount > 0 ? (
                                <strong className="text-rose-600">{item.errorCount} 个错误（必须修复）</strong>
                              ) : (
                                <strong className="text-emerald-700">0 错误</strong>
                              )}
                              {item.warningCount > 0 && ` · ${item.warningCount} 条排版建议`}
                            </span>
                            {item.issues.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setExpandedFileIdx(isExpanded ? null : idx)}
                                className="font-medium text-sky-600 underline"
                              >
                                {isExpanded ? '收起明细' : '查看校验明细'}
                              </button>
                            )}
                          </div>

                          {isExpanded && item.issues.length > 0 && (
                            <div className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-lg bg-white p-2.5 font-mono text-[11px] ring-1 ring-slate-200">
                              {item.issues.slice(0, 30).map((iss, j) => (
                                <div
                                  key={j}
                                  className={iss.severity === 'error' ? 'text-rose-700' : 'text-amber-700'}
                                >
                                  [{iss.severity.toUpperCase()}] 第 {iss.line} 行 ({iss.rule}): {iss.message}
                                </div>
                              ))}
                              {item.issues.length > 30 && (
                                <div className="text-slate-400">... 其余 {item.issues.length - 30} 条已省略</div>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenPreview({
                                title: item.matchedStory
                                  ? `${item.matchedStory.cardOrEventName} #${item.matchedStory.part}`
                                  : item.originalName,
                                initialCsv: {
                                  name: item.suggestedRepoPath ?? item.originalName,
                                  content: item.normalizedContent,
                                  sourceLabel: '上传前本地试看（已含当前署名）',
                                  story: item.matchedStory,
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-500/25 dark:text-emerald-300"
                            title="上传前直接模拟 16:9 游戏对话框检查换行与错漏"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            预览效果
                          </button>
                          <button
                            type="button"
                            onClick={() => setStaged((prev) => prev.filter((_, i) => i !== idx))}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-rose-600"
                            title="移除该文件"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <label className="flex items-center gap-2 rounded-xl bg-sky-50/70 px-3.5 py-2.5 text-xs font-medium text-sky-900">
                <input
                  type="checkbox"
                  checked={renameConfirmed}
                  onChange={(e) => setRenameConfirmed(e.target.checked)}
                  className="h-4 w-4 rounded border-sky-300 text-sky-600"
                />
                我已核对上述「标准路径重命名建议」与译者署名，同意统一按规范路径上传至新仓库
              </label>
            </div>
          )}

          {/* Live Submission Progress & Result */}
          {progress && submitting && (
            <div className="flex items-center gap-3 rounded-xl bg-sky-50 px-4 py-3 text-xs font-medium text-sky-900">
              <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
              <span>{progress.message}</span>
            </div>
          )}

          {submitError && (
            <div className="rounded-xl bg-rose-50 px-4 py-3 text-xs text-rose-700">
              提交失败：{submitError}
            </div>
          )}

          {result && (
            <div
              className={`rounded-2xl border p-4 text-xs ${
                result.state === 'merged'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : result.state === 'rejected'
                    ? 'border-rose-200 bg-rose-50 text-rose-900'
                    : 'border-sky-200 bg-sky-50 text-sky-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <CheckCircle2 className="h-5 w-5" />
                  {result.state === 'merged'
                    ? `PR #${result.prNumber} 已通过门禁并自动合入主库！（已登记 Contributors 留名）`
                    : result.state === 'needs_admin_review'
                      ? `PR #${result.prNumber} 已创建，因涉及历史人工译文已转交管理员审核`
                      : result.state === 'rejected'
                        ? `PR #${result.prNumber} 未通过云端门禁校验`
                        : `PR #${result.prNumber} 已创建，云端 Gatekeeper 正在处理中`}
                </div>
                <a
                  href={result.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-semibold text-slate-800 shadow-xs hover:bg-slate-50"
                >
                  查看 PR
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
              {result.gatekeeperComment && (
                <pre className="mt-2.5 whitespace-pre-wrap rounded-xl bg-white/80 p-3 font-sans text-[11px] text-slate-700">
                  {result.gatekeeperComment}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {isStrictBlocked ? (
              <span className="font-medium text-rose-600 dark:text-rose-400">
                当前账号未在白名单内，无法提交（请先申请加入译者白名单）
              </span>
            ) : isProxyMissingName ? (
              <span className="font-medium text-amber-600 dark:text-amber-400">
                已开启代其他译者上传，请先填写目标译者署名
              </span>
            ) : isProxyAiName ? (
              <span className="font-medium text-rose-600 dark:text-rose-400">
                目标译者署名不能为纯 AI 模型名
              </span>
            ) : summary.blocked.length > 0 ? (
              <span className="font-medium text-rose-600 dark:text-rose-400">
                存在 {summary.blocked.length} 份文件被权限保护拦截或含错误，请移除或修复后再提交
              </span>
            ) : (
              <span>
                已就绪 {summary.ready.length} 份规范译文
                {proxyEnabled && proxyNameTrimmed ? `（代「${proxyNameTrimmed}」署名上传）` : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={resetAndClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={
                submitting ||
                isStrictBlocked ||
                isProxyMissingName ||
                isProxyAiName ||
                summary.ready.length === 0 ||
                summary.blocked.length > 0 ||
                !renameConfirmed
              }
              onClick={() => void handleSubmit()}
              className="ag-accent-btn inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {proxyEnabled && proxyNameTrimmed
                ? `代「${proxyNameTrimmed}」署名并提交至 GitHub`
                : '确认统一命名并留名提交至 GitHub'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
