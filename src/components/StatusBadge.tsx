import { Bot, CheckCircle2, Clock, Lock, Pencil, ShieldAlert, Sparkles } from 'lucide-react';
import type { CatalogStoryEntry, StoryTranslationStatus } from '../types/catalog';

export function StatusBadge({
  status,
  coveragePct,
}: {
  status: StoryTranslationStatus;
  coveragePct?: number;
}) {
  if (status === 'human_full') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200/80">
        <CheckCircle2 className="h-3.5 w-3.5" />
        人工全译
      </span>
    );
  }
  if (status === 'human_partial') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-200/80">
        <Clock className="h-3.5 w-3.5" />
        人工部分 {coveragePct !== undefined ? `${coveragePct}%` : ''}
      </span>
    );
  }
  if (status === 'ai_only') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-700 ring-1 ring-violet-200/80">
        <Bot className="h-3.5 w-3.5" />
        仅 AI 待补翻
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200/80">
      <Sparkles className="h-3.5 w-3.5" />
      未翻译
    </span>
  );
}

export function OwnershipBadge({
  story,
  currentUserId,
}: {
  story: CatalogStoryEntry;
  currentUserId: number | null;
}) {
  if (story.status === 'ai_only' || story.status === 'untranslated') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
        <Sparkles className="h-3 w-3" />
        可认领自动合入
      </span>
    );
  }
  if (story.ownerGithubId !== null && currentUserId !== null && story.ownerGithubId === currentUserId) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        <Pencil className="h-3 w-3" />
        我的译文（可修订）
      </span>
    );
  }
  if (story.ownerGithubId !== null) {
    return (
      <span
        title={`归属 @${story.ownerGithubLogin ?? story.translator}，受防删改门禁保护`}
        className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
      >
        <Lock className="h-3 w-3" />
        @{story.ownerGithubLogin ?? story.translator} 受保护
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-700">
      <ShieldAlert className="h-3 w-3" />
      历史译文保护
    </span>
  );
}
