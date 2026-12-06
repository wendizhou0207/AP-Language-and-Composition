# AP Language AI 实时批改后端部署指南（Cloudflare Worker · 3 分钟零成本）

本指南帮助你免费部署 `worker.js` 到 Cloudflare Workers，实现**在模拟考网页内 10–15 秒实时出分、官方 54 篇范文对标、一键打印 PDF**，无需本地安装 Node.js 或命令行工具。

> **费用与安全说明：**
> - Cloudflare Workers 免费套餐每天提供 **100,000 次请求**，个人或班级练习完全免费。
> - 你的 `GEMINI_API_KEY` 仅加密保存在 Cloudflare Secret 中，**绝不会**暴露给前端浏览器或 GitHub 公开仓库。
> - 通过自定义口令 `ACCESS_PASSCODE`，只有知道口令的本人/学生才能调用你的 AI 批改额度。

---

## 准备工作

- 一个免费的 **Google AI Studio API Key**：前往 [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey) 点击 **Create API key** 获取（以 `AIza...` 开头）。
- 一个免费的 **Cloudflare 账号**：前往 [https://dash.cloudflare.com](https://dash.cloudflare.com) 注册或登录。

---

## 第 1 步：创建 Cloudflare Worker

1. 打开并登录 [https://dash.cloudflare.com](https://dash.cloudflare.com)。
2. 在左侧导航栏点击 **Workers & Pages**（部分界面显示为 **Compute (Workers) → Workers & Pages**）。
3. 点击右上角蓝色的 **Create**（或 **Create application**）按钮。
4. 在 Workers 区域点击 **Start with Hello World!**（或 **Create Worker**）。
5. 将 Worker 名称改为：`ap-lang-grader`（如已被占用可改为 `ap-lang-grader-你的名字`）。
6. 点击右下角的 **Deploy** 按钮完成初始化创建。

---

## 第 2 步：粘贴 `worker.js` 代码并部署

1. 部署完成后，点击页面右上角的 **Edit code** 按钮，进入在线代码编辑器。
2. 在左侧文件列表中确认当前打开的是 `worker.js`（或 `src/index.js`）。
3. **全选并删除**编辑器里的默认 Hello World 示例代码。
4. 打开本仓库中的 [`worker.js`](./worker.js)，**完整复制全部代码**并粘贴进 Cloudflare 在线编辑器。
5. 点击右上角蓝色的 **Deploy** 按钮保存并上线（等待几秒看到绿色成功提示）。
6. 点击左上角返回箭头，回到 `ap-lang-grader` 管理页面。

---

## 第 3 步：配置两个加密密钥（Secrets）

1. 在 `ap-lang-grader` 管理页面，点击顶部标签栏的 **Settings**。
2. 在左侧子菜单（或向下滚动）找到 **Variables and Secrets**。
3. 点击 **+ Add** 按钮，添加第 1 个密钥：
   - **Type（类型）**：选择 **Secret**（加密存储，不可回看）
   - **Variable name（变量名）**：`GEMINI_API_KEY`
   - **Value（值）**：粘贴你在 Google AI Studio 申请的免费 API Key
4. 再次点击 **+ Add** 按钮，添加第 2 个密钥：
   - **Type（类型）**：选择 **Secret**
   - **Variable name（变量名）**：`ACCESS_PASSCODE`
   - **Value（值）**：自定义一个访问口令（例如 `aplang2026`，以后在网页设置里输入同一个口令即可）
5. 点击底部的 **Deploy**（或 **Save and deploy**）按钮让新密钥生效。

> **可选环境变量（通常无需修改）：**
> - `GEMINI_MODEL`：默认使用 `gemini-3.5-flash-lite`（如该模型暂不可用，Worker 会自动降级到 `gemini-2.5-flash-lite` / `gemini-2.5-flash` 并动态探测可用模型）。
> - `KB_BASE_URL`：默认自动拉取本仓库 GitHub Pages 托管的官方评分标准与 54 篇官方范文索引。

---

## 第 4 步：在模拟考网页中连接并使用

1. 在 `ap-lang-grader` 页面顶部找到并复制你的 **Worker URL**，格式类似：
   ```text
   https://ap-lang-grader.你的子域名.workers.dev
   ```
   > 也可以先在浏览器新标签页访问 `https://ap-lang-grader.你的子域名.workers.dev/health`，如果看到 `"ok": true` 且 `"has_api_key": true`，说明后端已完全就绪！
2. 打开 AP Lang 模拟考网页：[https://wendizhou0207.github.io/AP-Language-and-Composition/](https://wendizhou0207.github.io/AP-Language-and-Composition/)。
3. 在 FRQ 写作界面、复盘页或导出页点击 **「✦ AI 实时批改 / AP Reader」**。
4. 在默认标签页 **「⚡ 页面内实时批改」** 中：
   - 填入你的 **Worker URL**
   - 填入第 3 步设置的 **Access Passcode（访问口令）**（如在学校/公共电脑上使用，可勾选 **「公共电脑不保存口令」**）
   - 点击 **Test Connection / 测试连接**，看到绿色对勾与模型名称即连接成功！
5. 写完作文（或只写完 `Intro + BP1` 分段练习）后，点击 **「✦ 立即批改 (10–15秒) / Grade Now」**，即可直接在页面内查看完整 AP Reader 三轮校准报告，并点击 **「🖨️ 打印 / 保存批改 PDF」** 导出 A4 报告。

---

## 常见问题排查

| 现象 / 报错 | 原因 | 解决方法 |
| :--- | :--- | :--- |
| `401 Unauthorized` / 访问口令错误 | 网页里填的口令与 Worker 中 `ACCESS_PASSCODE` 不一致 | 检查大小写与多余空格，或在 Cloudflare **Settings → Variables and Secrets** 重新设置 `ACCESS_PASSCODE` 并点击 **Deploy** |
| `500` / 尚未配置 `GEMINI_API_KEY` | 忘记添加 `GEMINI_API_KEY` 或添加后未点 Deploy | 确认变量名拼写完全一致（全大写 `GEMINI_API_KEY`），保存后点击 **Deploy** |
| `400` / 作文内容过短 | 提交的作文少于 20 个字符 | 请先在 FRQ 文本框中输入至少一段有效英文内容再点击批改 |
| `502` / AI 批改调用失败 | Google AI Studio 免费额度瞬时限流或 Key 无效 | 等待 10–15 秒重试；若持续失败，请到 Google AI Studio 检查 API Key 状态 |
| 测试连接报网络错误 | Worker URL 拼写有误或未部署成功 | 确认 URL 以 `https://` 开头、不含多余路径，直接访问 `<Worker URL>/health` 验证返回 JSON |
