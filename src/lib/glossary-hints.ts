import type { PreviewLineItem } from './story-preview';

export interface GlossaryMistranslationRule {
  id: string;
  wrong: string;
  suggested: string;
  reason: string;
  custom?: boolean;
}

export interface GlossaryTermRef {
  jp: string;
  zh: string;
  category: 'idol' | 'unit' | 'term';
}

export interface SpeakerToneHint {
  speakerKeys: readonly string[];
  label: string;
  pCall: string;
  toneTip: string;
}

export interface CustomGlossaryRule {
  id: string;
  wrong: string;
  suggested: string;
  reason?: string;
}

export interface LineGlossaryAnalysis {
  warnings: GlossaryMistranslationRule[];
  termRefs: GlossaryTermRef[];
  speakerHint: SpeakerToneHint | null;
}

const CUSTOM_GLOSSARY_KEY = 'sczh-studio-custom-glossary';

/** Curated from ShinyColors-zh noun-fix.csv + common 283 translation pitfalls. */
export const BUILTIN_MISTRANSLATION_RULES: readonly GlossaryMistranslationRule[] = [
  { id: 'producer', wrong: '制片人', suggested: '制作人', reason: '283 统一译名' },
  { id: 'shacho-1', wrong: '天花板社长', suggested: '天井社长', reason: '天井努社长常见机翻误译' },
  { id: '283-1', wrong: '283制片厂', suggested: '283事务所', reason: '283プロ 统一译名' },
  { id: '283-2', wrong: '283制片公司', suggested: '283事务所', reason: '283プロ 统一译名' },
  { id: '283-3', wrong: '283制片', suggested: '283事务所', reason: '283プロ 统一译名' },
  { id: 'thanks', wrong: '感恩节', suggested: '感谢祭', reason: '感謝祭 统一译名' },
  { id: 'vocal', wrong: '主唱课', suggested: '声乐课', reason: 'Vo 课程统一译名' },
  { id: 'visual', wrong: '视觉课', suggested: '形象课', reason: 'Vi 课程统一译名' },
  { id: 'fans', wrong: '球迷', suggested: '粉丝', reason: 'ファン 常见机翻误译' },
  { id: 'lantica', wrong: '安提卡', suggested: "L'Antica", reason: '组合名建议保留英文或统一写法' },
  { id: 'alstro', wrong: '六出花', suggested: 'ALSTROEMERIA', reason: '组合名常见机翻误译' },
  { id: 'illum-1', wrong: '灯饰之星', suggested: 'illumination STARS', reason: '组合名常见机翻误译' },
  { id: 'illum-2', wrong: '灯饰明星', suggested: 'illumination STARS', reason: '组合名常见机翻误译' },
  { id: 'kogane-1', wrong: '恋爱钟', suggested: '恋钟', reason: '月冈恋钟常见误译' },
  { id: 'kogane-2', wrong: '爱情钟', suggested: '恋钟', reason: '月冈恋钟常见误译' },
  { id: 'hiori-1', wrong: '灯芯织', suggested: '灯织', reason: '风野灯织常见误译' },
  { id: 'hiori-2', wrong: '灯笼织物', suggested: '灯织', reason: '风野灯织常见误译' },
  { id: 'mamimi-1', wrong: '摩美丽', suggested: '摩美美', reason: '田中摩美美常见误译' },
  { id: 'fuyuko-1', wrong: '芙蓉', suggested: '冬优', reason: '黛冬优子常见误译' },
  { id: 'sakuya-1', wrong: '妹妹公主', suggested: '咲耶', reason: '白濑咲耶常见误译' },
  { id: 'choco-1', wrong: 'Choco 学长', suggested: '巧克学姐', reason: 'ちょこ先輩 统一译名' },
  { id: 'choco-2', wrong: 'Choco学长', suggested: '巧克学姐', reason: 'ちょこ先輩 统一译名' },
  { id: 'ptan', wrong: 'Ptan', suggested: 'P碳', reason: 'Pたん 统一译名' },
  { id: 'kaho-kanji', wrong: '果穂', suggested: '果穗', reason: '建议使用简体「穗」' },
  { id: 'madoka-kanji', wrong: '円香', suggested: '圆香', reason: '建议使用简体「圆」' },
  { id: 'natsuha-kanji', wrong: '夏葉', suggested: '夏叶', reason: '建议使用简体「叶」' },
  { id: 'hiori-kanji', wrong: '灯織', suggested: '灯织', reason: '建议使用简体「织」' },
  { id: 'yuika-kanji', wrong: '結華', suggested: '结华', reason: '建议使用简体「结华」' },
  { id: 'kiriko-kanji', wrong: '霧子', suggested: '雾子', reason: '建议使用简体「雾」' },
  { id: 'juri-kanji', wrong: '樹里', suggested: '树里', reason: '建议使用简体「树」' },
  { id: 'kogane-kanji', wrong: '恋鐘', suggested: '恋钟', reason: '建议使用简体「钟」' },
  { id: 'fuyuko-kanji', wrong: '冬優子', suggested: '冬优子', reason: '建议使用简体「优」' },
  { id: 'mei-kanji', wrong: '愛依', suggested: '爱依', reason: '建议使用简体「爱」' },
  { id: 'hinana-kanji', wrong: '雛菜', suggested: '雏菜', reason: '建议使用简体「雏」' },
  { id: 'hazuki-mr', wrong: '叶月先生', suggested: '叶月小姐', reason: '七草叶月为女性事务员' },
];

export const BUILTIN_ORIGINAL_TERMS: readonly GlossaryTermRef[] = [
  // Core SC terms
  { jp: 'プロデューサー', zh: '制作人', category: 'term' },
  { jp: '283プロ', zh: '283事务所', category: 'term' },
  { jp: 'ツバサプロダクション', zh: '283事务所', category: 'term' },
  { jp: 'W.I.N.G.', zh: 'W.I.N.G.', category: 'term' },
  { jp: '感謝祭', zh: '感谢祭', category: 'term' },
  { jp: 'G.R.A.D.', zh: 'G.R.A.D.', category: 'term' },
  { jp: 'S.T.E.P.', zh: 'S.T.E.P.', category: 'term' },
  { jp: 'Landing Point', zh: 'Landing Point', category: 'term' },
  { jp: 'プロデュース', zh: '培育 / 企划', category: 'term' },
  { jp: 'オーディション', zh: '选拔赛 / 试镜', category: 'term' },
  { jp: 'レッスン', zh: '课程 / 训练', category: 'term' },
  { jp: 'フェス', zh: 'Fes / 演出赛', category: 'term' },
  // Units
  { jp: 'イルミネーションスターズ', zh: 'illumination STARS', category: 'unit' },
  { jp: 'イルミネ', zh: '照明星 / illumine', category: 'unit' },
  { jp: 'アンティーカ', zh: "L'Antica", category: 'unit' },
  { jp: '放課後クライマックスガールズ', zh: '放课后CLIMAX GIRLS', category: 'unit' },
  { jp: '放クラ', zh: '放克 / 放课后', category: 'unit' },
  { jp: 'アルストロメリア', zh: 'ALSTROEMERIA', category: 'unit' },
  { jp: 'ストレイライト', zh: 'Straylight', category: 'unit' },
  { jp: 'ノクチル', zh: 'noctchill', category: 'unit' },
  { jp: 'シーズ', zh: 'SHHis', category: 'unit' },
  { jp: 'コメティック', zh: 'CoMETIK', category: 'unit' },
  // Idols & staff
  { jp: '真乃', zh: '真乃', category: 'idol' },
  { jp: '灯織', zh: '灯织', category: 'idol' },
  { jp: 'めぐる', zh: '巡', category: 'idol' },
  { jp: '恋鐘', zh: '恋钟', category: 'idol' },
  { jp: '摩美々', zh: '摩美美', category: 'idol' },
  { jp: '咲耶', zh: '咲耶', category: 'idol' },
  { jp: '結華', zh: '结华', category: 'idol' },
  { jp: '霧子', zh: '雾子', category: 'idol' },
  { jp: '果穂', zh: '果穗', category: 'idol' },
  { jp: '智代子', zh: '智代子', category: 'idol' },
  { jp: 'ちょこ先輩', zh: '巧克学姐', category: 'idol' },
  { jp: '樹里', zh: '树里', category: 'idol' },
  { jp: '凛世', zh: '凛世', category: 'idol' },
  { jp: '夏葉', zh: '夏叶', category: 'idol' },
  { jp: '甘奈', zh: '甘奈', category: 'idol' },
  { jp: '甜花', zh: '甜花', category: 'idol' },
  { jp: '千雪', zh: '千雪', category: 'idol' },
  { jp: 'あさひ', zh: '朝日', category: 'idol' },
  { jp: '冬優子', zh: '冬优子', category: 'idol' },
  { jp: '愛依', zh: '爱依', category: 'idol' },
  { jp: '透', zh: '透', category: 'idol' },
  { jp: '円香', zh: '圆香', category: 'idol' },
  { jp: '小糸', zh: '小糸', category: 'idol' },
  { jp: '雛菜', zh: '雏菜', category: 'idol' },
  { jp: 'にちか', zh: '美琴/日花 → 日花', category: 'idol' },
  { jp: '美琴', zh: '美琴', category: 'idol' },
  { jp: 'ルカ', zh: '斑鸠路卡 / 路卡', category: 'idol' },
  { jp: '羽那', zh: '羽那', category: 'idol' },
  { jp: 'はるき', zh: '春希', category: 'idol' },
  { jp: 'はづき', zh: '叶月', category: 'idol' },
  { jp: '天井', zh: '天井社长', category: 'idol' },
];

export const SPEAKER_TONE_HINTS: readonly SpeakerToneHint[] = [
  { speakerKeys: ['真乃', '櫻木真乃', '樱木真乃'], label: '樱木真乃', pCall: '制作人先生（プロデューサーさん）', toneTip: '柔和礼貌、偶尔带「ほわっ」软糯感' },
  { speakerKeys: ['灯織', '灯织', '風野灯織'], label: '风野灯织', pCall: '制作人（プロデューサー）', toneTip: '认真克制、偏书面敬语，熟络后带些许别扭温柔' },
  { speakerKeys: ['めぐる', '巡', '八宮めぐる'], label: '八宫巡', pCall: '制作人（プロデューサー）', toneTip: '阳光开朗、直率亲切，多用感叹与轻快尾音' },
  { speakerKeys: ['恋鐘', '恋钟', '月岡恋鐘'], label: '月冈恋钟', pCall: '制作人（プロデューサー）', toneTip: '元气热情，带长崎腔暖意与照顾人的大姐姐感' },
  { speakerKeys: ['摩美々', '摩美美', '田中摩美々'], label: '田中摩美美', pCall: '制作人（プロデューサー）', toneTip: '慵懒拖长音、略带恶作剧调侃，但内心细心' },
  { speakerKeys: ['咲耶', '白瀬咲耶'], label: '白濑咲耶', pCall: '制作人（プロデューサー）', toneTip: '优雅王子风、从容礼貌、句式偏华丽大气' },
  { speakerKeys: ['結華', '结华', '三峰結華'], label: '三峰结华', pCall: 'P碳（Pたん）', toneTip: '轻快健谈、善用轻松玩笑拉近距离' },
  { speakerKeys: ['霧子', '雾子', '幽谷霧子'], label: '幽谷雾子', pCall: '制作人先生（プロデューサーさん）', toneTip: '轻声细语、爱给事物加「～先生/小姐」拟人化' },
  { speakerKeys: ['果穂', '果穗', '小宮果穂'], label: '小宫果穗', pCall: '制作人先生（プロデューサーさん）', toneTip: '热血元气小学生，特摄英雄憧憬感、敬语干脆' },
  { speakerKeys: ['智代子', '園田智代子'], label: '园田智代子', pCall: '制作人（プロデューサー）', toneTip: '开朗贴心、擅长活跃气氛，常用日常口语' },
  { speakerKeys: ['樹里', '树里', '西城樹里'], label: '西城树里', pCall: '制作人（プロデューサー）', toneTip: '爽朗帅气带点小傲娇，口语利落不扭捏' },
  { speakerKeys: ['凛世', '杜野凛世'], label: '杜野凛世', pCall: '制作人先生（プロデューサーさま）', toneTip: '大和抚子古风敬语，温婉克制、措辞典雅' },
  { speakerKeys: ['夏葉', '夏叶', '有栖川夏葉'], label: '有栖川夏叶', pCall: '制作人（プロデューサー）', toneTip: '自信大小姐风范、落落大方且注重专业感' },
  { speakerKeys: ['甘奈', '大崎甘奈'], label: '大崎甘奈', pCall: '制作人先生（プロデューサーさん）', toneTip: '时髦甜美「～哟/～呢☆」，常关心甜花' },
  { speakerKeys: ['甜花', '大崎甜花'], label: '大崎甜花', pCall: '制作人先生（プロデューサーさん）', toneTip: '内向慢吞吞、常自称「甜花」、句末偏停顿感' },
  { speakerKeys: ['千雪', '桑山千雪'], label: '桑山千雪', pCall: '制作人先生（プロデューサーさん）', toneTip: '温柔知性大姐姐，语气从容温和' },
  { speakerKeys: ['あさひ', '朝日', '芹沢あさひ'], label: '芹泽朝日', pCall: '制作人（プロデューサー）', toneTip: '好奇直觉派，常见「～っす」可译作干脆活泼口语' },
  { speakerKeys: ['冬優子', '冬优子', '黛冬優子'], label: '黛冬优子', pCall: '制作人（表：制作人先生 / 里：喂/你）', toneTip: '注意区分「ふゆ」营业甜美模式与私下直率毒舌模式' },
  { speakerKeys: ['愛依', '爱依', '和泉愛依'], label: '和泉爱依', pCall: '制作人（プロデューサー）', toneTip: '辣妹亲切口语（舞台上切换酷飒寡言人设）' },
  { speakerKeys: ['透', '浅倉透', '浅仓透'], label: '浅仓透', pCall: '制作人（プロデューサー）', toneTip: '极简自然、省略主语的松弛口吻，留白感强' },
  { speakerKeys: ['円香', '圆香', '樋口円香', '樋口圆香'], label: '樋口圆香', pCall: '制作人（プロデューサー）', toneTip: '冷淡克制带轻微讽刺，避免译得过于热情' },
  { speakerKeys: ['小糸', '福丸小糸'], label: '福丸小糸', pCall: '制作人先生（プロデューサーさん）', toneTip: '认真努力略带紧张感，「ぴぇっ」可按语境柔化' },
  { speakerKeys: ['雛菜', '雏菜', '市川雛菜'], label: '市川雏菜', pCall: '制作人（プロデューサー）', toneTip: '自在撒娇感，口癖「やは〜 → 呀哈～」「しあわせ → 幸福」' },
  { speakerKeys: ['にちか', '日花', '七草にちか'], label: '七草日花', pCall: '制作人先生（プロデューサーさん）', toneTip: '自卑与倔强交织，对前辈/P 偏敬语，情绪波动细腻' },
  { speakerKeys: ['美琴', '緋田美琴', '绯田美琴'], label: '绯田美琴', pCall: '制作人先生（プロデューサーさん）', toneTip: '专注沉静、对舞台执着、对日常略显天然' },
  { speakerKeys: ['ルカ', '路卡', '斑鳩ルカ', '斑鸠路卡'], label: '斑鸠路卡', pCall: '你 / 制作人', toneTip: '冷冽带刺、低气压防备感，后期略微软化' },
  { speakerKeys: ['羽那', '鈴木羽那', '铃木羽那'], label: '铃木羽那', pCall: '制作人先生（プロデューサーさん）', toneTip: '澄澈天然、语气温柔明朗、略带冈山乡音亲和力' },
  { speakerKeys: ['はるき', '春希', '郁田はるき'], label: '郁田春希', pCall: '制作人先生（プロデューサーさん）', toneTip: '文雅柔和、富想象力与细腻感性' },
  { speakerKeys: ['はづき', '叶月', '七草はづき'], label: '七草叶月', pCall: '制作人先生（プロデューサーさん）', toneTip: '温和能干事务员，敬语自然亲切' },
  { speakerKeys: ['天井', '社長', '社长', '天井努'], label: '天井努（社长）', pCall: '你 / 制作人君', toneTip: '沉稳威严、简洁老练的社长口吻' },
];

export function loadCustomGlossary(): CustomGlossaryRule[] {
  try {
    const raw = localStorage.getItem(CUSTOM_GLOSSARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CustomGlossaryRule =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as CustomGlossaryRule).wrong === 'string' &&
          typeof (item as CustomGlossaryRule).suggested === 'string' &&
          (item as CustomGlossaryRule).wrong.trim().length > 0,
      )
      .map((item, idx) => ({
        id: item.id || `custom-${idx}`,
        wrong: item.wrong.trim(),
        suggested: item.suggested.trim(),
        reason: (item.reason ?? '').trim() || '自定义词条',
      }));
  } catch {
    return [];
  }
}

export function saveCustomGlossary(rules: readonly CustomGlossaryRule[]): void {
  try {
    localStorage.setItem(CUSTOM_GLOSSARY_KEY, JSON.stringify(rules));
  } catch {
    // ignore storage quota errors
  }
}

export function findSpeakerToneHint(speaker: string): SpeakerToneHint | null {
  const clean = speaker.trim().replace(/\s+/g, '');
  if (!clean) return null;
  for (const hint of SPEAKER_TONE_HINTS) {
    if (hint.speakerKeys.some((k) => clean === k || clean.includes(k))) {
      return hint;
    }
  }
  return null;
}

export function analyzeLineGlossary(
  line: Pick<PreviewLineItem, 'speaker' | 'textJp' | 'transZh'>,
  customRules: readonly CustomGlossaryRule[] = [],
): LineGlossaryAnalysis {
  const allRules: GlossaryMistranslationRule[] = [
    ...customRules.map((r) => ({
      id: r.id,
      wrong: r.wrong,
      suggested: r.suggested,
      reason: r.reason || '自定义词条',
      custom: true,
    })),
    ...BUILTIN_MISTRANSLATION_RULES,
  ];

  const trans = line.transZh || '';
  const warnings: GlossaryMistranslationRule[] = [];
  const seenWrong = new Set<string>();
  if (trans) {
    for (const rule of allRules) {
      if (!rule.wrong || seenWrong.has(rule.wrong)) continue;
      if (trans.includes(rule.wrong) && rule.wrong !== rule.suggested) {
        seenWrong.add(rule.wrong);
        warnings.push(rule);
      }
    }
  }

  const jp = line.textJp || '';
  const termRefs: GlossaryTermRef[] = [];
  if (jp) {
    for (const term of BUILTIN_ORIGINAL_TERMS) {
      if (jp.includes(term.jp)) {
        // Fix Nichika concise display
        termRefs.push(
          term.jp === 'にちか' ? { jp: 'にちか', zh: '日花', category: 'idol' } : term,
        );
      }
      if (termRefs.length >= 6) break;
    }
  }

  return {
    warnings,
    termRefs,
    speakerHint: findSpeakerToneHint(line.speaker || ''),
  };
}

export function applyGlossaryReplacement(trans: string, wrong: string, suggested: string): string {
  if (!wrong) return trans;
  return trans.split(wrong).join(suggested);
}

export function collectGlossaryWarningIndices(
  lines: readonly PreviewLineItem[],
  customRules: readonly CustomGlossaryRule[] = [],
): Set<number> {
  const set = new Set<number>();
  for (const line of lines) {
    if (!line.transZh) continue;
    const analysis = analyzeLineGlossary(line, customRules);
    if (analysis.warnings.length > 0) {
      set.add(line.index);
    }
  }
  return set;
}
