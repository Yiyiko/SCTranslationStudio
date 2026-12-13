export interface StudioAnnouncement {
  version: string;
  date: string;
  title: string;
  badge?: string;
  summary: string;
  highlights: string[];
  tips?: string[];
}

export const LATEST_ANNOUNCEMENT_VERSION = '1.4.0';
const SEEN_ANNOUNCEMENT_KEY = 'sczh-studio-seen-announcement';

export const STUDIO_ANNOUNCEMENTS: readonly StudioAnnouncement[] = [
  {
    version: '1.4.0',
    date: '2026-12-13',
    title: '预览器升级为「实时修改 & 逐句汉化」工作台 + 防覆盖他人译文保护',
    badge: 'NEW',
    summary:
      '现在可以直接在 16:9 剧情预览器中边看画面边改译文，或直接打开未译模板逐句汉化；改完即可本地导出或按归属权限一键提交主库！',
    highlights: [
      '✍️ 实时编辑与逐句汉化：点击预览窗口顶部「实时编辑译文 / 开始逐句汉化」，仅开放译文列（trans）编辑并自动锁定编号/原文/说话人；输入每个字 0 延迟刷新上方 16:9 对话框与 20/24 字宽标尺。',
      '⚡ 译者高效快捷键 + AI 参考对照：支持 Enter 下一句、Shift+Enter 句内换行、Ctrl+Enter 跳下一未译、Alt+↑/↓ 切句、Ctrl+S 快捷保存；若该话存在 AI 参考稿自动展示对照并支持一键采用。',
      '💾 无损导出与本地草稿防丢：修改后约 1 秒自动保存草稿至本地，意外关闭或刷新可一键恢复；桌面版支持系统「另存为」与对本地打开的 CSV 原文件覆盖保存。',
      '🔒 严格防覆盖他人译文：仅允许提交未译/纯 AI 剧情、本人已上传译文或仅补全空白行；他人已有译文将锁定提交并提示联系管理员开放权限（仍可下载到本地 CSV 保存）。',
    ],
    tips: [
      '在右侧台词导航栏中可一键筛选「已改 / 漏译 / 超宽 / 问题」，修改过的句子会标有蓝点并支持单句还原。',
      '下一阶段（v1.5.0）计划进一步接入完整 Pixi+Spine 演出播放模式，敬请期待！',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-10',
    title: '新增 16:9 本地快速剧情预览器 & 放宽单行字宽建议值',
    summary:
      '即使游戏里没有拥有该卡片，现在也可以在工作台内直接模拟游戏对话框逐句预览、检查换行/漏译/超宽，上传前与上传后皆可秒级验收！',
    highlights: [
      '🎬 本地快速剧情预览器：支持在卡片抽屉（查看已上传最新译文 + 整卡切话）、上传校验弹窗（上传前试看）、TXT 导入弹窗及本地拖入 CSV 热刷新中一键打开 16:9 游戏对话框模拟舞台。',
      '📏 单行字宽建议值校准：根据游戏 1136×640 对话框实测余量，正文单行建议值由 17 字放宽至 20 字（选项由 11 字放宽至 12 字），并内置「20 字安全线 / 24 字溢出线」可视化标尺；超宽仅作排版参考，不阻断合入。',
      '🚀 自动合入全面升级：云端门禁已切换为双工作流安全架构并支持旧 Fork 自动兼容合入与国内镜像加速，白名单新译者首投也可顺畅自动合入。',
      '📢 首页更新公告栏：打开工作台即可第一时间查看版本更新与汉化协作规范说明。',
    ],
    tips: [
      '预览器支持点击画面或按键盘 Space / → / ← 翻页，并支持「仅看漏译 / 仅看排版建议」一键定位问题行。',
      '若本地正在改稿，直接把修改好的 .csv 拖入预览窗口即可实时刷新画面，无需反复上传。',
    ],
  },
  {
    version: '1.2.1',
    date: '2026-12-09',
    title: '管理员一键手动同步译文至 ShinyColors-zh 游戏插件',
    summary: '管理员面板新增手动触发游戏汉化插件构建同步功能，新上传译文可即时推送到游戏端生效。',
    highlights: [
      '⚡ 支持在管理员控制台查看游戏插件同步状态并一键触发最新译文打包发布。',
      '🔁 增强门禁合并轮询，支持识别兼容通道自动合入结果。',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-01',
    title: '双层译者上传白名单 & 代其他译者署名上传',
    summary: '为协作仓库建立双层上传白名单机制，并支持白名单译者代他人上传并保留原作者署名。',
    highlights: [
      '🛡️ 上线前端预检 + 云端硬门禁双层白名单机制，按 GitHub 永久数字 ID 校验；未在名单内可一键发起白名单申请 Issue。',
      '🤝 上传面板新增「代其他译者上传（为其他译者署名）」开关（默认关闭），开启后可统一改写 CSV 译者署名并在 PR 中留痕。',
      '👑 管理员登录顶部自动显示「白名单」面板，支持在线增删译者与切换严格/审核模式。',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-01',
    title: 'Antigravity 液态玻璃界面、高清卡图直链与 TXT 一键导 CSV',
    summary: '全面升级液态玻璃视觉与系统主题色联动，补齐高清卡图与纯文本一键转标准 CSV 工作流。',
    highlights: [
      '✨ 全新液态玻璃 UI，自动跟随系统浅色/深色主题与组合主题色极光氛围；保留官方原版组合名与偶像名并支持中/日文别名与 10 位卡号检索。',
      '🖼️ 接入高清卡面与 Fes 觉醒切换，每日 11:30 自动同步新卡与占位记录。',
      '📝 新增 TXT→CSV 一键按行导入工具，自动对齐校验并统一全角标点与 \\n 换行。',
    ],
  },
];

export function loadSeenAnnouncementVersion(): string {
  try {
    return localStorage.getItem(SEEN_ANNOUNCEMENT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function markAnnouncementSeen(version = LATEST_ANNOUNCEMENT_VERSION): void {
  try {
    localStorage.setItem(SEEN_ANNOUNCEMENT_KEY, version);
  } catch {
    // ignore storage errors
  }
}
