# 实施计划：WorkToolsMac 增加「视频转音频」「音视频文案提取」

> 需求原文：
> > 照搬项目 D:\Software\ClaudeCodeProject\WorkTools2 的框架和功能，在这个项目的主页增加两个工具入口，
> > 分别是"视频转音频"、"音视频文案提取"，这两个工具的功能参考项目 D:\Software\ClaudeCodeProject\WorkTools
> > 中对应的两个工具（照搬过来）。当前项目输出为 macos 的桌面本地应用程序。

---

## 一、三个源项目的分工

| 项目 | 技术栈 | 在本次任务里的角色 |
|---|---|---|
| **WorkTools2** | 单文件 `app/index.html`（约 2069 行）+ 原生 JS，无构建步骤 | **框架来源**：页面结构、CSS 变量、路由、首页卡片样式全部照搬 |
| **WorkTools** | Vite + React 18 + Express | **功能来源**：两个工具的后端能力（ffmpeg 转码、ASR 流水线、术语表） |
| **WorkToolsMac** | 本次要交付的 Electron 应用 | 把上面的东西合到一起，产出 macOS 桌面应用 |

关键决策：**不引入 React**。WorkTools2 的框架是原生 JS 的单文件页面，
换成 React 就等于重写框架。WorkTools 的后端能力全部搬到 Electron 主进程，
渲染层只保留页面逻辑，通过 IPC 调用。

---

## 二、架构

```
┌─────────────────────────────────────────────┐
│ 渲染进程（app/）                              │
│  index.html   ← WorkTools2 原样 + 两张新卡    │
│  js/media.js  ← 两个新工具的页面逻辑           │
│  css/media.css                                │
│         ↕ window.wt (contextBridge)          │
├─────────────────────────────────────────────┤
│ 主进程（electron/）                           │
│  main.js    窗口 / 菜单 / macOS 红绿灯         │
│  preload.cjs 桥接层                            │
│  ipc.js     所有 IPC handler                  │
│  lib/ffmpeg.js / lib/jobs.js / lib/models.js  │
│  lib/transcribe/  pipeline vad asr merge …   │
└─────────────────────────────────────────────┘
```

IPC 通道名与 WorkTools 的 HTTP 接口一一对应，方便对照：
`fs:pick-files` ↔ `GET /api/pick-file`、`jobs:convert` ↔ `POST /api/convert` 等。

---

## 三、任务分解

### 阶段 1：骨架

- [x] `package.json` —— Electron manifest，scripts / build 配置
- [x] `electron/config.js` —— 设置、模型目录的位置解析
- [x] `electron/main.js` —— 窗口、macOS `hiddenInset` 标题栏、菜单
- [x] `electron/preload.cjs` —— contextBridge 桥
- [x] `electron/ipc.js` —— 通用 IPC（文件对话框、设置、术语表）

### 阶段 2：媒体能力

- [x] `electron/lib/ffmpeg.js` —— ffmpeg 路径解析、探测、转码、进度解析
- [x] `electron/lib/jobs.js` —— 串行任务队列、状态机、取消
- [x] `electron/lib/paths.js` —— 不覆盖的输出路径、临时目录
- [x] `electron/ipc.js` —— `jobs:convert` / `jobs:transcribe`

### 阶段 3：识别流水线（照搬 WorkTools 的 server/lib/transcribe）

- [x] `asr.js` —— sherpa-onnx-node 封装（SenseVoice）
- [x] `vad.js` —— Silero VAD 分段
- [x] `pipeline.js` —— 抽 wav → 分段 → 逐段识别 → 合并 → 规范化 → 写 txt
- [x] `merge.js` / `normalize.js` / `terms.js` / `wav.js` —— 从 WorkTools 原样复制

### 阶段 4：前端

- [x] 首页加两张卡（`data-tool="video-to-audio"` / `data-tool="audio-to-text"`）
- [x] `app/js/media.js` —— 两个工具的页面逻辑
- [x] `app/css/media.css` —— 样式 + macOS 红绿灯让位
- [x] 术语表面板、疑似错词高亮、点击替换、写回文件

### 阶段 5：分发与模型

- [x] `scripts/fetch-ffmpeg.mjs` —— npmmirror 镜像下载 ffmpeg
- [x] `scripts/fetch-models.mjs` —— hf-mirror 下载模型
- [x] `electron/lib/models.js` —— **应用内**下载模型（打包后用户没法跑 npm 脚本）
- [x] 模型状态面板（就绪 / 下载中 / 缺哪些）

### 阶段 6：测试

- [x] 31 个单元测试（`node --test`）
- [x] 15 个端到端测试（Playwright `_electron` 驱动真应用）

---

## 四、踩坑记录

### 4.1 `Vad.front()` 在 Electron 下抛 `SyntaxError: missing ) after argument list`

`sherpa-onnx-node` 的 `front()` 默认 `enableExternalBuffer=true`，会创建外部 ArrayBuffer，
Electron 的 V8 拒绝。sherpa 的 `types.js` 里自己写了 "Set false for Electron"。

修法：`electron/lib/transcribe/vad.js` 两处都改成 `detector.front(false)`。

### 4.2 ffmpeg-static 的 npm postinstall 下不动

npm 自带的 postinstall 从 GitHub Releases 拉二进制，国内超时；
拉下来的还可能是截断的 15 MB 文件，`spawnSync` 报 `EFTYPE`。

修法：`scripts/fetch-ffmpeg.mjs` 走 `cdn.npmmirror.com/binaries/ffmpeg-static`，
解压后覆盖 `node_modules/ffmpeg-static/ffmpeg[.exe]`。

### 4.3 `data-start` 属性撞车（本次最难查的一个 bug）

高亮词用 `<mark data-start="2">` 记字符位置；「开始提取」按钮是 `<button data-start>`。
结果页里按钮已经不在 DOM，结果 `document.querySelector('[data-start]')` **匹配到了那个
`<mark>`** —— 点一下高亮词就顺带触发了「重新提取」，刚替换的文本被新任务的结果覆盖。

表现是「点了没反应」，因为新任务很快又渲染出原文。

修法：高亮词改用 `data-issue-start` / `data-issue-end` / `data-issue-suggestion`；
查按钮一律 `button[data-start]`。

### 4.4 `require('electron')` 在普通 node 下触发下载二进制

`electron/config.js` 先判 `process.versions.electron`，只在真跑在 Electron 里时才拿
`app.getPath('userData')`，否则用 `~/.worktools/app` 兜底。

### 4.5 Playwright 的 Chromium 下载失败

e2e 改成用 Playwright 的 `_electron` 接口直接拉起本项目的 Electron，
不需要额外下载浏览器。

---

## 五、验证结果

| 项目 | 结果 |
|---|---|
| 单元测试 | 31 passed |
| 端到端测试 | 15 passed |
| 打包（Windows --dir） | 成功，`Resources/bin/ffmpeg.exe` + sherpa 原生模块就位 |
| 打包态实跑 | 识别出「今天张伟来开会。」 |
| 应用内模型下载 | 230 MB / 93 秒，落盘正确，面板切到「已就绪」 |
| macOS dmg | **需在 macOS 上构建**（electron-builder 交叉打包 macOS 的硬限制） |
