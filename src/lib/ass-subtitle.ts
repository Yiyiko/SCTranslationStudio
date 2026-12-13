export type AssSubtitleMode = 'zh' | 'bilingual' | 'blank';

export interface SubtitleFrameChange {
  frame: number;
  index: number | null;
  append?: boolean;
  newline?: boolean;
}

export interface SubtitleTrackLine {
  speaker: string;
  textZh: string;
  textJp: string;
}

export interface GenerateAssOptions {
  title: string;
  mediaFilename: string;
  encodedFrames: number;
  fps: number;
  subtitleChanges: readonly SubtitleFrameChange[];
  trackLines: ReadonlyArray<SubtitleTrackLine | null>;
  mode: AssSubtitleMode;
  useCharacterColors: boolean;
}

export interface GenerateAssResult {
  content: string;
  eventCount: number;
}

/** Official 283 Production idol & staff hex colors (#RRGGBB) mapped by JP/ZH speaker names. */
const OFFICIAL_SPEAKER_HEX: Readonly<Record<string, string>> = {
  // illumination STARS
  真乃: '#FFBAD6', 櫻木真乃: '#FFBAD6', 樱木真乃: '#FFBAD6',
  灯織: '#144384', 風野灯織: '#144384', 风野灯织: '#144384',
  めぐる: '#FFE012', 八宮めぐる: '#FFE012', 八宫巡: '#FFE012',
  // L'Antica
  恋鐘: '#F84CAD', 月岡恋鐘: '#F84CAD', 月冈恋钟: '#F84CAD',
  摩美々: '#A846FB', 田中摩美々: '#A846FB', 田中摩美美: '#A846FB',
  咲耶: '#006047', 白瀬咲耶: '#006047', 白濑咲耶: '#006047',
  結華: '#3B91C4', 三峰結華: '#3B91C4', 三峰结华: '#3B91C4',
  霧子: '#D9F2FF', 幽谷霧子: '#D9F2FF', 幽谷雾子: '#D9F2FF',
  // Houkago Climax Girls
  果穂: '#E5461C', 小宮果穂: '#E5461C', 小宫果穗: '#E5461C',
  智代子: '#F93B90', 園田智代子: '#F93B90', 园田智代子: '#F93B90',
  樹里: '#FFC602', 西城樹里: '#FFC602', 西城树里: '#FFC602',
  凛世: '#89C3EB', 杜野凛世: '#89C3EB', 杜野凛世_: '#89C3EB',
  夏葉: '#90E667', 有栖川夏葉: '#90E667', 有栖川夏叶: '#90E667',
  // ALSTROEMERIA
  甘奈: '#F54275', 大崎甘奈: '#F54275',
  甜花: '#E75BEC', 大崎甜花: '#E75BEC',
  千雪: '#FBFAFA', 桑山千雪: '#FBFAFA',
  // Straylight
  あさひ: '#F30100', 芹沢あさひ: '#F30100', 芹泽朝日: '#F30100',
  冬優子: '#5CE626', 黛冬優子: '#5CE626', 黛冬优子: '#5CE626',
  愛依: '#FF00FF', 和泉愛依: '#FF00FF', 和泉爱依: '#FF00FF',
  // noctchill
  透: '#50D0D0', 浅倉透: '#50D0D0', 浅仓透: '#50D0D0',
  円香: '#BE1E3E', 樋口円香: '#BE1E3E', 樋口圆香: '#BE1E3E',
  小糸: '#7967C3', 福丸小糸: '#7967C3',
  雛菜: '#FFC639', 市川雛菜: '#FFC639', 市川雏菜: '#FFC639',
  // SHHis
  にちか: '#CCF3DC', 七草にちか: '#CCF3DC', 七草日花: '#CCF3DC',
  美琴: '#FFDBDB', 緋田美琴: '#FFDBDB', 绯田美琴: '#FFDBDB',
  // CoMETIK
  ルカ: '#E9E3E1', 斑鳩ルカ: '#E9E3E1', 斑鸠路加: '#E9E3E1',
  羽那: '#E0B5D3', 鈴木羽那: '#E0B5D3', 铃木羽那: '#E0B5D3',
  はるき: '#DCC571', 郁田はるき: '#DCC571', 郁田阳希: '#DCC571',
  // Staff
  はづき: '#79D6A5', 七草はづき: '#79D6A5', 七草叶月: '#79D6A5', 叶月: '#79D6A5',
};

const FALLBACK_ASS_BGR_PALETTE = ['80D6FF', 'C8A6FF', 'FFA6BD', 'B3EEAA', 'FFCF99', '9DEAFF'];

/** Converts `#RRGGBB` to ASS `BBGGRR` hex (6 uppercase hex digits). */
export function hexRgbToAssBgr(hexRgb: string): string {
  const clean = hexRgb.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 'FFFFFF';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `${b}${g}${r}`.toUpperCase();
}

export function formatAssTimecode(frame: number, fps: number): string {
  const safeFrame = Math.max(0, Math.floor(frame));
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 60;
  const centis = Math.floor((safeFrame * 100) / safeFps);
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(centis / 360000);
  const m = Math.floor(centis / 6000) % 60;
  const s = Math.floor(centis / 100) % 60;
  const cs = centis % 100;
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

export function normalizeAssSpeaker(name: string): string {
  const value = String(name || '')
    .replace(/[,\r\n\u0000-\u001f]/g, ' ')
    .trim();
  if (!value || value.toLowerCase() === 'off') return '';
  if (value === 'プロデューサー' || value.toLowerCase() === 'producer') return '制作人';
  return value;
}

export function escapeAssText(text: string): string {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/\\(?=[nNh])/g, '＼')
    .replace(/\r\n?|\n/g, '\\N');
}

function resolveSpeakerAssBgr(speaker: string): string {
  const compact = speaker.replace(/\s+/g, '');
  const official = OFFICIAL_SPEAKER_HEX[compact] || OFFICIAL_SPEAKER_HEX[speaker];
  if (official) return hexRgbToAssBgr(official);

  let hash = 0;
  for (const ch of compact) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return FALLBACK_ASS_BGR_PALETTE[hash % FALLBACK_ASS_BGR_PALETTE.length];
}

/**
 * Generates an Aegisub v4+ (3840x2160) `.ass` subtitle script synchronized to exact rendered frames.
 */
export function generateAssSubtitle(opts: GenerateAssOptions): GenerateAssResult {
  const {
    title,
    mediaFilename,
    encodedFrames,
    fps,
    subtitleChanges,
    trackLines,
    mode,
    useCharacterColors,
  } = opts;

  const styles = new Map<string, string>([['缺省', 'FFFFFF']]);
  const events: string[] = [];
  let accZh = '';
  let accJp = '';

  for (let i = 0; i < subtitleChanges.length; i += 1) {
    const change = subtitleChanges[i];
    if (!change || !Number.isInteger(change.frame) || change.frame < 0) continue;
    if (change.frame >= encodedFrames) break;

    if (change.index === null || change.index < 0) {
      accZh = '';
      accJp = '';
      continue;
    }

    const line = trackLines[change.index];
    if (!line) continue;

    const nextFrame = subtitleChanges[i + 1]?.frame ?? encodedFrames;
    const endFrame = Math.min(nextFrame, encodedFrames);
    if (endFrame <= change.frame) continue;

    const speaker = normalizeAssSpeaker(line.speaker);
    const neutralSpeaker =
      !speaker || ['制作人', '旁白', 'ナレーション', 'スタッフ', '司会'].includes(speaker);
    const styleName = useCharacterColors && !neutralSpeaker ? speaker : '缺省';
    if (!styles.has(styleName)) {
      styles.set(styleName, resolveSpeakerAssBgr(styleName));
    }

    const zhPiece = escapeAssText(line.textZh || line.textJp);
    const jpPiece = escapeAssText(line.textJp);
    if (change.append && accZh) {
      accZh += (change.newline ? '\\N' : '') + zhPiece;
    } else {
      accZh = zhPiece;
    }
    if (change.append && accJp) {
      accJp += (change.newline ? '\\N' : '') + jpPiece;
    } else {
      accJp = jpPiece;
    }

    let dialogueText = '';
    if (mode === 'blank') {
      dialogueText = '';
    } else if (mode === 'bilingual' && accJp && accJp !== accZh) {
      dialogueText = `${accZh}\\N{\\fs82\\c&H00E2E8F0&}${accJp}`;
    } else {
      dialogueText = accZh;
    }

    events.push(
      [
        'Dialogue: 0',
        formatAssTimecode(change.frame, fps),
        formatAssTimecode(endFrame, fps),
        styleName,
        speaker,
        '0',
        '0',
        '0',
        '',
        dialogueText,
      ].join(','),
    );
  }

  const lines = [
    '[Script Info]',
    `Title: ${title || mediaFilename}`,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    'PlayResX: 3840',
    'PlayResY: 2160',
    '',
    '[Aegisub Project Garbage]',
    `Audio File: ${mediaFilename}`,
    `Video File: ${mediaFilename}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...Array.from(
      styles.entries(),
      ([name, bgr]) =>
        `Style: ${name},Microsoft YaHei,126,&H00${bgr},&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,4,2,2,80,80,70,1`,
    ),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ];

  return {
    content: '\uFEFF' + lines.join('\r\n'),
    eventCount: events.length,
  };
}
