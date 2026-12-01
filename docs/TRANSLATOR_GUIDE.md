# 译者一分钟上手指南（SC Translation Studio）

## 方式一：图形界面一键工作流（推荐）

1. **打开工作台**：双击安装好的 `SC Translation Studio` 桌面端（或访问网页版 `https://yiyiko.github.io/SCTranslationStudio/`）。软件启动会自动热更新最新汉化进度。
2. **登录 GitHub（为了 Contributors 留名与归属保护）**：
   - 点击右上角 **「登录留名」**，点击弹窗内的「一键生成 Token（自动勾选 `public_repo`）」链接，复制生成的 `ghp_...` 粘贴登录，并填写你希望显示在游戏内的**译者署名昵称**。
3. **筛选待补翻剧情**：
   - 点击顶部紫色卡片 **「纯 AI 待人工补翻」**，再依次点选你喜欢的 **组合 → 小偶像 → P卡/S卡/活动**，即可看到所有还是 AI 译文、等待人工精翻的卡面。
4. **一键导出未译原文**：
   - 点击卡片右侧的 **「原文包」**（或在详情抽屉点击 **「一键导出整卡原文 (.zip)」**），即可下载已经按标准命名排好文件夹和 `info` 路径的空白 CSV 压缩包。
5. **翻译并一键上传**：
   - 用 Excel / 文本编辑器填完 `trans` 列保存后，直接把整个 `.zip` 压缩包（或多选 `.csv`）拖入 **「上传译文包」** 窗口。
   - 核对软件自动给出的 **「标准路径重命名建议」** 与规范体检结果（0 错误即可），点击 **「确认统一命名并留名提交至 GitHub」**。
   - 等待约 20 秒，云端 `Gatekeeper` 校验通过后将自动合入主仓库并登记归属，你的 GitHub 头像将出现在 `SCTranslationData-zh` 的 Contributors 列表中！

---

## 方式二：命令行快捷投稿脚本（适合批量脚本党）

如果你更习惯命令行提交：

```powershell
git clone https://github.com/Yiyiko/SCTranslationStudio.git
cd SCTranslationStudio
pnpm install

# 先做本地离线体检与重命名预览（不上传）
pnpm run cli:submit -- "D:\我的翻译\【純雪エモーショナル】月岡恋鐘.zip" --translator="你的署名" --dry-run

# 确认 0 错误后设置 GitHub Token 直接留名提交
$env:GITHUB_TOKEN = "ghp_你的Token"
pnpm run cli:submit -- "D:\我的翻译\【純雪エモーショナル】月岡恋鐘.zip" --translator="你的署名"
```
