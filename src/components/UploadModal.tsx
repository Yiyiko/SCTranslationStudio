import { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileArchive,
  FileCheck2,
  Loader2,
  Lock,
  ShieldAlert,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  submitTranslationsToGitHub,
  type SubmissionResult,
  type SubmitProgressEvent,
} from '../lib/github-submit';
import { stageSubmissionFile, type StagedSubmissionFile } from '../lib/lint-core';
import type { AppSettings, AuthSession, CatalogStoryEntry } from '../types/catalog';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  contextTitle: string;
  targetStories: CatalogStoryEntry[];
  preloadedFile?: { name: string; content: string } | null;
  catalogByInfo: Map<string, CatalogStoryEntry>;
  catalogByStoryId: Map<string, CatalogStoryEntry>;
  session: AuthSession | null;
  settings: AppSettings;
  onRequestLogin: () => void;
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
  session,
  settings,
  onRequestLogin,
  onSubmittedRefresh,
}: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [staged, setStaged] = useState<StagedSubmissionFile[]>([]);
  const [renameConfirmed, setRenameConfirmed] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<SubmitProgressEvent | null>(null);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [expandedFileIdx, setExpandedFileIdx] = useState<number | null>(null);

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
      forcedStory: forcedSingle,
    });
    setStaged([item]);
    setResult(null);
    setSubmitError('');
  }, [open, preloadedFile, targetStories, catalogByInfo, catalogByStoryId, session]);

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
      const nextStaged = items.map((item) =>
        stageSubmissionFile({
          originalName: item.name,
          rawContent: item.content,
          catalogByInfo,
          catalogByStoryId,
          currentUserId: session?.user.id ?? null,
          currentUserLogin: session?.user.login ?? null,
          fallbackTranslatorName: session?.translatorDisplayName ?? '',
          forcedStory: forcedSingle,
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
    if (summary.ready.length === 0 || summary.blocked.length > 0 || !renameConfirmed) return;

    setSubmitting(true);
    setSubmitError('');
    setResult(null);
    try {
      const res = await submitTranslationsToGitHub({
        files: summary.ready,
        session,
        settings,
        titleSummary: contextTitle || summary.ready[0].matchedStory?.cardOrEventName || '剧情汉化提交',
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
            <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              <span>请先登录 GitHub 译者账号，提交的译文才能以你的身份登记归属并在新仓库 Contributors 留名。</span>
              <button
                type="button"
                onClick={onRequestLogin}
                className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
              >
                立即登录
              </button>
            </div>
          )}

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
            {summary.blocked.length > 0 ? (
              <span className="font-medium text-rose-600 dark:text-rose-400">
                存在 {summary.blocked.length} 份文件被权限保护拦截或含错误，请移除或修复后再提交
              </span>
            ) : (
              <span>已就绪 {summary.ready.length} 份规范译文</span>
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
                summary.ready.length === 0 ||
                summary.blocked.length > 0 ||
                !renameConfirmed
              }
              onClick={() => void handleSubmit()}
              className="ag-accent-btn inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认统一命名并留名提交至 GitHub
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
