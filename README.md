# AP English Language — Bluebook Digital Exam Simulator (13 Exams)

A standalone, offline-capable Bluebook-style digital exam simulator containing **13 complete AP English Language exam papers** selectable from the left dropdown menu.

## Included Exam Papers (Left Dropdown)
- **Original Simulator**: `mock_exam_01` (45 MCQ + 3 FRQs with SVG charts & public-domain texts)
- **Official Full Exams (MCQ + FRQ)**:
  - `2020 Practice Exam #2` (45 MCQ with official College Board rationales & CED tags + 3 FRQs)
  - `2018 Released Exam` (55 Reading MCQ + 3 FRQs; legacy 9-pt rubric mapped to 6-pt)
- **Official Past FRQ Exams (2019–2026, 3 FRQs each)**:
  - `2026`, `2025 Set 2`, `2025 Set 1`, `2024 Set 2`, `2024 Set 1`, `2023 Set 2`, `2023 Set 1`, `2022`, `2021`, `2019`
  - Visual Q1 Synthesis sources are rendered cleanly as PNGs under `assets/`.

## How to Open & Use
1. Double-click [`index.html`](index.html) to open directly in Chrome, Safari, or Edge (no server or internet required), or visit the hosted GitHub Pages site.
2. Use the **Select Exam Paper** dropdown on the left sidebar (or the top-left dropdown inside any active exam) to switch between all 13 exam papers.
3. Progress saves separately per exam in browser `localStorage`.
4. After finishing, review A–E explanations, Prompt Analyses, and `[Teaching Model — Study Only]` 6/6 essays, export `.md` to the AP Lang Tutor Agent, or submit directly to the **AI AP Reader Grader (GitHub Actions)**.

---

## AI AP Reader Grader Setup (GitHub Actions / 自动批改配置指南)

This simulator supports one-click FRQ grading via **GitHub Actions** — your Gemini API key stays strictly inside GitHub Secrets and is **never** exposed in the browser.

### 1. One-Time Setup: Add `GEMINI_API_KEY` / 一次性配置密钥
1. Get a free API key from [Google AI Studio](https://aistudio.google.com/apikey) (free tier supports `gemini-2.5-flash`).
   前往 Google AI Studio 获取免费的 Gemini API Key。
2. Open your GitHub repository → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
   在 GitHub 仓库中依次进入 `Settings → Secrets and variables → Actions → New repository secret`。
3. Set **Name** to `GEMINI_API_KEY`, paste your key into **Secret**, and click **Add secret**.
   名称填写 `GEMINI_API_KEY`，粘贴密钥后保存。

### 2. How to Submit an Essay / 如何提交作文批改
1. Click **✦ AI AP Reader 批改 (GitHub)** inside the **FRQ writing workspace** (top-right of the essay editor) or on the **Exam Review / Export** screen.
   在 FRQ 写作界面右上角或交卷后的 Review / Export 页面点击 **✦ AI AP Reader 批改 (GitHub)**。
2. Confirm the auto-detected **Exam** (`exam_id`) and **Question** (`Q1`/`Q2`/`Q3`), choose **Grading Scope** (`Full Essay` 全篇 or `Intro + BP1` 仅首段+主体段1 专项批改), and optionally enter a **Self-Score** (e.g. `A1 B2 C0`).
   确认自动识别的试卷与题号，选择批改范围，可选填自评分数。
3. Click **Open GitHub Issue to Grade →** (if the essay is very long and exceeds browser URL limits, the Issue body is automatically copied to your clipboard—just paste it into the Issue body).
   点击 **Open GitHub Issue to Grade →**（若文章超长，正文会自动复制到剪贴板，粘贴即可）。
4. On GitHub, click the green **Submit new issue** button. The AI AP Reader workflow will post a full 3-pass official rubric critique as an Issue comment in **~30–60 seconds**.
   在 GitHub 页面点击绿色 **Submit new issue**，约 30–60 秒后 AI AP Reader 会在评论区自动回复完整批改报告。

### 3. Security & Quota Protection / 安全与额度保护
- The GitHub Actions workflow includes an **owner-only / collaborator security guard** (`github.event.issue.user.login == github.repository_owner` or authorized collaborator). Issues opened by unauthorized external users are ignored so strangers cannot consume your `GEMINI_API_KEY` quota.
  工作流内置仓库所有者/协作者权限校验，外部陌生人提交的 Issue 不会触发 API 调用，确保你的免费额度安全无忧。
