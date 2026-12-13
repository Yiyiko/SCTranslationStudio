import { useMemo } from 'react';
import {
  ExternalLink,
  HeartHandshake,
  Scale,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { AllowlistConfig, CatalogStatusIndex } from '../types/catalog';

interface ContributorsModalProps {
  open: boolean;
  catalog: CatalogStatusIndex | null;
  allowlist: AllowlistConfig | null;
  onClose: () => void;
}

interface CoreCreditItem {
  name: string;
  badge: string;
  role: string;
  detail: string;
  link?: { label: string; href: string };
}

const CORE_CREDITS: readonly CoreCreditItem[] = [
  {
    name: 'ミナカゼ',
    badge: '演出引擎 · 画质优化 · 监听方案',
    role: '闪耀色彩剧情工坊（Shiny Scenario Workshop）作者',
    detail:
      '打造「闪耀色彩剧情工坊」，提供演出播放器高 DPI 清晰度渲染、立绘淡出顺序与选项点击修复、S 卡静态演出图回退，以及新剧情更新监听与官服资源采集优化思路。',
  },
  {
    name: '煉金術式',
    badge: '剧情工坊 · AGPLv3 协议提出',
    role: 'ShinyScenarioWorkshop 开源仓库与 AGPLv3 规范提出者',
    detail:
      '维护「闪耀色彩剧情工坊」开源仓库（1Lianjinshushi/ShinyScenarioWorkshop），并提出采用 GNU AGPL-3.0-only 开源协议规范，推动演出播放器衍生改进在社区内透明共享与合规传承。',
    link: {
      label: 'GitHub: 1Lianjinshushi/ShinyScenarioWorkshop',
      href: 'https://github.com/1Lianjinshushi/ShinyScenarioWorkshop',
    },
  },
  {
    name: 'STARY（AsaHikari）',
    badge: '播放器原作者 · 监听联合贡献',
    role: 'AsaHikari/ShinyScenarioViewer 原作者',
    detail:
      '开源 Web ADV 演出播放器引擎（AGPLv3）原作者，并联合贡献游戏新剧情更新监听工具（ShinyScenarioUpdateMonitor），奠定了本地可视化演出预览的核心基础。',
    link: {
      label: 'GitHub: AsaHikari/ShinyScenarioViewer',
      href: 'https://github.com/AsaHikari/ShinyScenarioViewer',
    },
  },
  {
    name: '有机物',
    badge: '初期汉化库',
    role: '项目早期汉化数据基础提供者',
    detail:
      '提供了项目初期的核心汉化语料与译文库，使闪耀色彩中文翻译工作台与汉化工程得以顺利起步。',
  },
  {
    name: '迷糊',
    badge: '资源站与剧情库',
    role: 'sc-viewer 资料与剧情资源站维护者',
    detail:
      '长期维护 service.sc-viewer.top 闪耀色彩剧情脚本与卡面素材资源站，为社区预览、索引同步与历史剧情归档提供了稳定基础设施。',
  },
  {
    name: 'biuuu',
    badge: '上游汉化框架',
    role: 'biuuu/ShinyColors（MIT）原作者',
    detail:
      '原版闪耀色彩浏览器汉化插件作者，其 webpack 注入、文本替换与 API 拦截架构为本项目插件与监听方案提供了重要参考。',
    link: {
      label: 'GitHub: biuuu/ShinyColors',
      href: 'https://github.com/biuuu/ShinyColors',
    },
  },
];

const IGNORED_TRANSLATOR_RE =
  /^(?:ai|ai参考|ai初翻|ai翻译|机翻|机器翻译|deepseek|gemini|gpt|openai|claude|unknown|未知|暂无|无|-|—|\/)$/i;

/**
 * Collects unique human translator display names without attaching any story counts.
 */
export function collectTranslatorDirectory(
  catalog: CatalogStatusIndex | null,
  allowlist: AllowlistConfig | null,
): string[] {
  const map = new Map<string, string>();
  const addName = (raw: string | undefined | null) => {
    if (!raw) return;
    const parts = raw
      .split(/[,，、/&｜|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const p of parts) {
      if (p.length > 48 || IGNORED_TRANSLATOR_RE.test(p)) continue;
      if (/^ai[\s_-]/i.test(p) || /deepseek|gemini|gpt-/i.test(p)) continue;
      const key = p.toLowerCase();
      if (!map.has(key)) map.set(key, p);
    }
  };

  if (catalog) {
    for (const st of catalog.stories) {
      if (st.ownershipSource === 'ai' || st.status === 'ai_only') continue;
      addName(st.translator);
    }
    for (const ch of catalog.chapters) {
      for (const t of ch.translators ?? []) addName(t);
    }
  }

  if (allowlist) {
    for (const entry of [...(allowlist.admins ?? []), ...(allowlist.translators ?? [])]) {
      if (!entry.enabled) continue;
      addName(entry.displayName || entry.login);
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.localeCompare(b, 'zh-Hans-CN', { sensitivity: 'base' }),
  );
}

export function ContributorsModal({
  open,
  catalog,
  allowlist,
  onClose,
}: ContributorsModalProps) {
  const translators = useMemo(
    () => collectTranslatorDirectory(catalog, allowlist),
    [catalog, allowlist],
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="ag-glass-strong flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/60 px-6 py-4 dark:border-white/10">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-300">
              <HeartHandshake className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                致谢与贡献 · Contributors &amp; Credits
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                感谢所有为闪耀色彩中文社区贡献代码、工具、资料与译文的每一位制作人
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Core Contributors */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              核心技术、工具与资料贡献
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {CORE_CREDITS.map((item) => (
                <div
                  key={item.name}
                  className="ag-glass-card flex flex-col justify-between rounded-2xl p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {item.name}
                      </span>
                      <span className="rounded-full bg-sky-500/12 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                        {item.badge}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      {item.role}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {item.detail}
                    </p>
                  </div>
                  {item.link && (
                    <a
                      href={item.link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                    >
                      {item.link.label}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Community Translators Directory (no episode counts) */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Users className="h-3.5 w-3.5 text-fuchsia-500" />
                社区译者名录
              </div>
              <span className="text-[11px] text-slate-400">
                以下按署名汇总展示，不分先后、不计篇数，诚挚致谢每一份付出
              </span>
            </div>
            {translators.length > 0 ? (
              <div className="ag-glass-card flex flex-wrap gap-1.5 rounded-2xl p-4">
                {translators.map((name) => (
                  <span
                    key={name}
                    className="ag-glass-pill rounded-lg px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {name}
                  </span>
                ))}
              </div>
            ) : (
              <div className="ag-glass-card rounded-2xl p-4 text-xs text-slate-400">
                正在加载社区译者名录...
              </div>
            )}
          </section>

          {/* Open-Source Licenses */}
          <section className="space-y-2 rounded-2xl border border-slate-200/60 bg-white/40 p-4 text-xs text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
            <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <Scale className="h-3.5 w-3.5 text-emerald-500" />
              开源许可与免责声明
            </div>
            <p className="leading-relaxed">
              内置 Web ADV 演出播放器及其画质/兼容性补丁衍生自{' '}
              <strong>STARY（AsaHikari）/ShinyScenarioViewer</strong> 与{' '}
              <strong>ミナカゼ &amp; 煉金術式 / 闪耀色彩剧情工坊（1Lianjinshushi/ShinyScenarioWorkshop）</strong>，遵循由煉金術式提出采用的 <strong>GNU AGPL-3.0-only</strong> 开源协议；部分前端组件使用{' '}
              <code>mp4-muxer</code>（MIT）。本项目为非官方粉丝汉化协作工具，与 Bandai Namco Entertainment 及原游戏服务无关，游戏名称、图像、音频及剧本文本版权均归原权利方所有。
            </p>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-200/60 px-6 py-3 dark:border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="ag-accent-btn rounded-xl px-4 py-2 text-xs font-semibold text-white"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
