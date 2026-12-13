# SC Translation Studio · 闪耀色彩汉化工作台

面向《偶像大师 闪耀色彩》译者与汉化管理者的桌面端 / 网页端可视化协作工作台，直接对接新一代汉化资源仓 [**Yiyiko/SCTranslationData-zh**](https://github.com/Yiyiko/SCTranslationData-zh)。

## 核心特性

1. **对标 `imas-story` 的四级公式图时序检索**：
   - 一级 **8 大官方组合公式徽章** + 二级 **28 位小偶像官网公式头像** + 三级 **按实装年份时序与 P卡 / S卡 / 培育主线 / 活动 / 特别剧情分类** + 四级 **单话详情抽屉**。
2. **管理员 & 译者专属筛选器**：
   - 一键筛出 **「仅 AI 翻译（待人工补翻）」**、**「部分漏译 / 未翻译」**、**「已人工全译」** 与 **「我上传的译文」**，实时查看各组合与每位偶像的汉化覆盖率。
3. **一键导出未译剧情原文**：
   - 支持直接从仓库导出**整卡 / 整场活动标准命名 `.zip` 原文包**或**单话标准 `.csv`**（已预填 `info` 行与译者署名，可选附带 AI 初稿参考）。
4. **智能重命名建议 + 规范体检 + GitHub 留名投稿**：
   - 拖入任意 `.zip` 或 `.csv`，自动剥离 Excel BOM、规范化 `\n` 换行、自动反查剧情 ID 并给出**统一标准归档路径重命名建议**。
   - 登录译者本人 GitHub 账号后，一键完成 Fork、分支、**本人 Author Commit** 与 Pull Request，合入后自动在 `SCTranslationData-zh` 获得 **GitHub Contributors 留名**。
5. **双层防删改安全保险**：
   - 客户端预检 + 云端 `Submission Gatekeeper` 双重锁死：译者只能新增未译/替换纯 AI 译文，或修订本人上传过的译文，绝不可删除或覆盖他人成果。
6. **启动热更新 & 自动升级检测**：
   - 每次启动自动比对 `meta/manifest.json` 秒级热更新全量目录索引（多镜像自动回退），同时检测客户端本体新版本。

## 在线体验与下载

- **在线网页版（免安装即开）**：https://yiyiko.github.io/SCTranslationStudio/
- **Windows 桌面版安装包（.exe / .msi）**：前往 [GitHub Releases](https://github.com/Yiyiko/SCTranslationStudio/releases) 下载
- **独立命令行快捷提交脚本**：详见 [docs/TRANSLATOR_GUIDE.md](./docs/TRANSLATOR_GUIDE.md)

## 本地开发

```powershell
pnpm install
pnpm dev        # 启动前端开发服务 (http://localhost:1420)
pnpm typecheck  # TypeScript 类型检查
pnpm test       # 单元测试
pnpm build      # 生产构建
pnpm tauri dev  # 启动 Tauri v2 桌面端（需安装 Rust & MSVC Build Tools）
```

## 开源致谢与完整演出播放器许可说明

- 本工作台预览器的**「完整演出」模式**以独立 iframe 子程序方式嵌入了开源项目 [AsaHikari/ShinyScenarioViewer](https://github.com/AsaHikari/ShinyScenarioViewer)（基于 commit `66e8d760`），该子目录位于 [`public/scenario-player/`](./public/scenario-player/)，遵循 **GNU Affero General Public License v3.0 only**（详见 [`public/scenario-player/LICENSE`](./public/scenario-player/LICENSE) 与 [`public/scenario-player/PATCHES.md`](./public/scenario-player/PATCHES.md)）。
- 如使用完整演出模式录屏用于剧情汉化展示或视频投稿，请按原作者要求在简介中注明使用了 ShinyScenarioViewer。
