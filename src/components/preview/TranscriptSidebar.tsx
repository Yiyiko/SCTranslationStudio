import type { RefObject } from 'react';
import { CheckCircle2, Languages } from 'lucide-react';
import type { ParsedStoryPreview, PreviewLineItem } from '../../lib/story-preview';

export type LineFilter = 'all' | 'issues' | 'missing' | 'width' | 'glossary' | 'modified';

interface TranscriptSidebarProps {
  parsed: ParsedStoryPreview | null;
  filteredLines: PreviewLineItem[];
  currentIndex: number;
  lineFilter: LineFilter;
  onChangeFilter: (next: LineFilter) => void;
  onSelectLine: (index: number) => void;
  activeRowRef: RefObject<HTMLButtonElement | null>;
  modifiedIndices: ReadonlySet<number>;
  glossaryWarningIndices: ReadonlySet<number>;
  editMode: boolean;
}

export function TranscriptSidebar({
  parsed,
  filteredLines,
  currentIndex,
  lineFilter,
  onChangeFilter,
  onSelectLine,
  activeRowRef,
  modifiedIndices,
  glossaryWarningIndices,
  editMode,
}: TranscriptSidebarProps) {
  const modifiedCount = modifiedIndices.size;
  const glossaryCount = glossaryWarningIndices.size;

  const filterButtons: Array<readonly [LineFilter, string]> = parsed
    ? [
        ['all', `全部(${parsed.lines.length})`],
        ['issues', `问题(${parsed.stats.warningLineCount + glossaryCount})`],
        ['missing', `漏译(${parsed.stats.missingCount})`],
        ['width', `超宽(${parsed.stats.overRecommendedCount})`],
        ...(glossaryCount > 0
          ? ([['glossary', `术语(${glossaryCount})`]] as Array<readonly [LineFilter, string]>)
          : []),
        ...(editMode || modifiedCount > 0
          ? ([['modified', `已改(${modifiedCount})`]] as Array<readonly [LineFilter, string]>)
          : []),
      ]
    : [];

  return (
    <aside className="flex w-full shrink-0 flex-col border-t border-slate-200/60 bg-slate-50/45 lg:w-88 lg:border-l lg:border-t-0 dark:border-white/10 dark:bg-white/[0.02]">
      <div className="border-b border-slate-200/60 p-3.5 dark:border-white/10">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
            <Languages className="h-3.5 w-3.5 text-sky-500" />
            台词速览与验错导航
          </span>
          {parsed && (
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              已译 {parsed.stats.translatedLines}/{parsed.stats.totalLines}
            </span>
          )}
        </div>

        {parsed && (
          <>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
              {parsed.stats.missingCount === 0 && parsed.stats.warningLineCount === 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  全话 0 漏译 · 0 排版建议
                </span>
              ) : (
                <>
                  {parsed.stats.missingCount > 0 && (
                    <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">
                      漏译 {parsed.stats.missingCount}
                    </span>
                  )}
                  {parsed.stats.overRecommendedCount > 0 && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-300">
                      超20字 {parsed.stats.overRecommendedCount}
                    </span>
                  )}
                  {parsed.stats.hardOverflowCount > 0 && (
                    <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">
                      超24字 {parsed.stats.hardOverflowCount}
                    </span>
                  )}
                  {parsed.stats.tooManyLinesCount > 0 && (
                    <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">
                      超3行 {parsed.stats.tooManyLinesCount}
                    </span>
                  )}
                </>
              )}
              {modifiedCount > 0 && (
                <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-sky-700 dark:text-sky-300">
                  已修改 {modifiedCount}
                </span>
              )}
              {glossaryCount > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-300">
                  术语提醒 {glossaryCount}
                </span>
              )}
            </div>

            {/* Filter Pills */}
            <div className="mt-2.5 flex flex-wrap gap-1">
              {filterButtons.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => onChangeFilter(k)}
                  className={`flex-1 basis-[22%] rounded-lg px-1 py-1 text-[10px] font-semibold transition ${
                    lineFilter === k
                      ? 'ag-accent-btn text-white'
                      : 'ag-glass-pill text-slate-600 hover:bg-white/75 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {filteredLines.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">当前筛选下无记录</div>
        ) : (
          filteredLines.map((line) => {
            const active = line.index === currentIndex;
            const hasGlossaryWarn = glossaryWarningIndices.has(line.index);
            const hasWarn = line.issues.length > 0 || line.isTooManyLines || hasGlossaryWarn;
            const isModified = modifiedIndices.has(line.index);
            return (
              <button
                key={`${line.csvLineNo}-${line.index}`}
                ref={active ? activeRowRef : undefined}
                type="button"
                onClick={() => onSelectLine(line.index)}
                className={`w-full rounded-xl border p-2.5 text-left text-xs transition ${
                  active
                    ? 'border-sky-500/70 bg-sky-500/15 ring-1 ring-sky-400/40'
                    : line.isUntranslated || line.isHardOverflow
                      ? 'border-rose-400/35 bg-rose-500/5 hover:bg-rose-500/10'
                      : hasWarn
                        ? 'border-amber-400/35 bg-amber-500/5 hover:bg-amber-500/10'
                        : 'border-slate-200/60 bg-white/60 hover:bg-white/90 dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.08]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 text-[10px]">
                  <span className="flex min-w-0 items-center gap-1 truncate font-bold text-slate-700 dark:text-slate-200">
                    {isModified && (
                      <span
                        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500"
                        title="本句已修改"
                      />
                    )}
                    <span className="truncate">
                      #{line.index + 1} {line.isSelect ? '【选项】' : line.speaker || '旁白'}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-slate-400">
                    {line.maxLineWidth}字 · L{line.csvLineNo}
                  </span>
                </div>
                <div className="mt-1 line-clamp-2 leading-snug text-slate-800 dark:text-slate-100">
                  {line.isUntranslated ? (
                    <span className="text-rose-600 dark:text-rose-400">
                      [未译] {line.textJp.replace(/\n/g, ' / ')}
                    </span>
                  ) : (
                    line.transZh.replace(/\n/g, ' ↵ ')
                  )}
                </div>
                {line.issues.length > 0 ? (
                  <div className="mt-1 truncate text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    ⚠ {line.issues[0].message}
                  </div>
                ) : hasGlossaryWarn ? (
                  <div className="mt-1 truncate text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    ⚠ 疑似术语/人名不统一（点击查看替换建议）
                  </div>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
