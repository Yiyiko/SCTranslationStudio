import { CheckCircle2, Megaphone, Sparkles, X } from 'lucide-react';
import {
  LATEST_ANNOUNCEMENT_VERSION,
  STUDIO_ANNOUNCEMENTS,
  markAnnouncementSeen,
} from '../lib/announcements';

interface AnnouncementModalProps {
  open: boolean;
  onClose: () => void;
}

export function AnnouncementModal({ open, onClose }: AnnouncementModalProps) {
  if (!open) return null;

  const handleClose = () => {
    markAnnouncementSeen(LATEST_ANNOUNCEMENT_VERSION);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-md">
      <div className="ag-glass-strong flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="ag-accent-btn flex h-9 w-9 items-center justify-center rounded-2xl text-white">
              <Megaphone className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                译者工作台 · 更新公告与使用提示
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                当前最新版本 v{LATEST_ANNOUNCEMENT_VERSION} · 随时可从顶部「公告」按钮再次查看
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {STUDIO_ANNOUNCEMENTS.map((item, idx) => (
            <div
              key={item.version}
              className={`rounded-2xl border p-4 ${
                idx === 0
                  ? 'border-sky-400/45 bg-sky-500/[0.07] dark:bg-sky-500/[0.11]'
                  : 'border-slate-200/65 bg-white/55 dark:border-white/10 dark:bg-white/[0.03]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="ag-glass-pill rounded-full px-2.5 py-0.5 font-mono text-xs font-bold text-sky-700 dark:text-sky-300">
                    v{item.version}
                  </span>
                  {item.badge && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-bold text-white">
                      <Sparkles className="h-2.5 w-2.5" />
                      {item.badge}
                    </span>
                  )}
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                </div>
                <span className="font-mono text-[11px] text-slate-400">{item.date}</span>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {item.summary}
              </p>

              <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {item.highlights.map((h, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>

              {item.tips && item.tips.length > 0 && (
                <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-900 dark:text-amber-200">
                  <div className="font-bold">💡 实用小贴士：</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {item.tips.map((t, j) => (
                      <li key={j}>{t}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-200/60 px-6 py-3.5 dark:border-white/10">
          <button
            type="button"
            onClick={handleClose}
            className="ag-accent-btn rounded-xl px-5 py-2 text-xs font-semibold text-white"
          >
            我知道了
          </button>
        </div>
      </div>
    </div>
  );
}
