# 办公常用工具 · macOS 桌面版

在 WorkTools2（单文件网页版 PDF 工具）的框架上，增加了三个本地工具：

- **视频压缩** — 降分辨率与码率，产物落在源视频旁边
- **视频转音频** — 视频/音频转成 mp3
- **音视频文案提取** — 本地离线语音识别，输出 txt 文稿，并按术语表高亮疑似错词

界面沿用 WorkTools2 的静态 HTML + 原生 JS 写法，后端能力从 WorkTools 的 Express 服务换成了
Electron 主进程，渲染层通过 `window.wt`（contextBridge IPC）调用。

> 📖 **完全没装过 Mac 应用？看这份**：[`docs/HOWTO-MAC.md`](docs/HOWTO-MAC.md) ——
> 每一步都有「你要做什么」和「做完了长什么样」，照着做就行。

---

## 一、在你的 MacBook Pro 上装这个应用（小白版）

> **一句话版本**：在 Mac 上打开「终端」，把项目文件夹拖进终端窗口，
> 回车后粘贴下面这条命令，一路回车即可：
>
> ```bash
> cd 你的项目文件夹 && bash scripts/setup-mac.sh
> ```
>
> 跑完 `release/` 目录里会出现一个 `.dmg`，双击它，把图标拖进「应用程序」就装好了。

### 完整步骤（第一次做，照着走）

**第 1 步：装 Node.js**

打开 <https://nodejs.org/zh-cn/download>，下载 **LTS 版**（绿色按钮），双击安装，
一路点「继续」。装完**关掉终端再重新打开**（让系统认到新命令）。

验证一下，在终端里输入：

```bash
node -v
```

能看到类似 `v20.11.0` 就说明装好了。

> 国内网络下载慢的话，用 <https://nodejs.org/dist/> 找对应版本下 **macOS 的 .pkg**
> 文件（Apple 芯片选 `arm64`，Intel 选 `x64`）。

**第 2 步：把项目拿到 Mac 上**

三种方式，挑一个顺手的：

- **GitHub（推荐，最省事）**：仓库已经建好并推上去了，一条命令搞定：

  ```bash
  git clone https://github.com/wgcgit/WorkToolsMac.git
  cd WorkToolsMac
  ```

  > ⚠️ 如果 clone 卡住不动（国内网络常见），改用国内加速地址：
  > ```bash
  > git clone https://gh-proxy.com/https://github.com/wgcgit/WorkToolsMac.git
  > cd WorkToolsMac
  > ```

- **U 盘 / 移动硬盘**：直接把整个项目文件夹拷过去
- **网盘**（百度网盘、阿里云盘等）：压缩成 zip 传过去再解压

> ⚠️ 拷贝或 clone 时**不要**拷贝 `node_modules` 文件夹 —— 那是 Windows 上装的原生模块，
> 在 Mac 上不能用。留着它，Mac 上会装错版本。

**第 3 步：打开终端，进到项目目录**

最省事的办法：终端里输入 `cd `（注意 cd 后面有个空格），然后**把项目文件夹直接拖到
终端窗口里**，路径会自动填好，回车。

```bash
cd /Users/你的用户名/Documents/WorkToolsMac
```

**第 4 步：跑安装脚本**

```bash
bash scripts/setup-mac.sh
```

脚本会依次做这些事，每一步都有中文提示：

| 步骤 | 干什么 | 大概要多久 |
|---|---|---|
| 1 | 检查 Node.js 版本、芯片类型 | 几秒 |
| 2 | 装依赖（npm install） | 1～3 分钟 |
| 3 | 下载 Electron 本体（约 100～200 MB） | 2～10 分钟 |
| 4 | 下载 ffmpeg（视频转音频要用） | 1～3 分钟 |
| 5 | 下载识别模型（约 230 MB，语音识别要用） | 3～10 分钟 |
| 6 | 打包成 `.dmg` 和 `.zip` | 1～3 分钟 |

> 脚本里已经写好了国内镜像（Electron 走 npmmirror、模型走 hf-mirror），
> 不用你自己配置。要是想先看看效果不打包，就跑：
>
> ```bash
> bash scripts/setup-mac.sh --run
> ```
>
> 这会直接启动应用，测完关掉窗口就行。

**第 5 步：安装**

跑完后终端会列出生成的文件：

```
release/办公常用工具-1.0.0-arm64.dmg
release/办公常用工具-1.0.0-arm64.zip
```

- **双击 `.dmg`** → 里面有个「办公常用工具」图标 → **拖到左边的「应用程序」文件夹**
- 拖完把 dmg 窗口关掉
- 打开「应用程序」→ 双击「办公常用工具」→ 应用就起来了

> `.zip` 那份是备用：如果你想直接留个拷贝、或者想在别的 Mac 上装，可以把它解开，
> 把里面的 `办公常用工具.app` 拖进「应用程序」。

### 第一次打开被拦住怎么办？

macOS 对「没在应用商店上架」的应用会拦一下。**这个应用是临时签名（ad-hoc）的，
不是苹果官方认证的**，所以可能出现下面几种提示：

| 提示 | 怎么办 |
|---|---|
| 「无法打开，因为无法验证开发者」 | 见下面的「终极办法」 |
| 「应用已损坏，无法打开」 | 见下面的「终极办法」 |
| 直接打开了 | 没问题，不用管 |

**终极办法**（一条命令解决所有拦截）：

```bash
xattr -cr "/Applications/办公常用工具.app"
```

把这条命令粘到终端回车，然后再双击应用。

> `xattr -cr` 的作用是**清除掉「从网上下载」的标记**。
> 这个应用是你自己电脑上打包出来的，本来就安全，
> 但 macOS 看到「没认证的应用」就会多问一句，清掉标记它就不问了。

### 装好以后还要做什么？

**不用再下载任何东西。** 识别模型在打包时就准备好了。

如果你把 `~/.worktools/models` 删了，或者想换台电脑用，打开「音视频文案提取」页面，
会看到一个模型状态卡片，点「下载模型」就能重新下（约 230 MB），下完完全离线可用。

---

## 二、快速开始（开发态，Windows / macOS 都行）

```bash
npm install
npm run setup     # 下载 ffmpeg + 本地识别模型
npm start         # 启动桌面应用
```

`npm run setup` 做两件事：

| 命令 | 作用 | 落地位置 |
|---|---|---|
| `npm run fetch:ffmpeg` | 下载 ffmpeg 静态二进制 | `vendor/ffmpeg`（Windows 是 `vendor/ffmpeg.exe`） |
| `npm run fetch:models` | 下载识别模型（约 230 MB） | `~/.worktools/models/` |

> ffmpeg 走 npmmirror 镜像下载到项目自己的 `vendor/` 目录，
> **不用** npm 自带的 postinstall —— 后者从 GitHub Releases 拉，国内经常卡到超时；
> 一旦超时，npm 会把这个可选依赖整个删掉，导致打出来的应用里没有 ffmpeg
> （而且打包时**不会报错**，只有用户点「视频转音频」时才炸）。
> 模型走 hf-mirror，默认地址可用 `HF_ENDPOINT` 覆盖。
>
> **国内镜像统一写在 `scripts/mirrors.mjs` 里**，所有脚本都从那儿读，不用手动 export。
> （故意不写在 `.npmrc` 里 —— npm 11 会对不认识的配置项警告「下一个大版本就不认了」，
> 到 npm 12 就失效。环境变量没有这个问题。）

**打包后的应用不需要跑这两个脚本**：应用内「音视频文案提取」页面有模型状态面板，
第一次用点「下载模型」即可，下完就完全离线。

---

## 三、打包 macOS 应用（手动版）

> ⚠️ **dmg/zip 必须在 macOS 上构建。** electron-builder 交叉打包 macOS 需要 macOS
> 本身（代码签名、dmg 工具链）。在 Windows/Linux 上只能出 `--dir` 目录版自测。

```bash
# 在 macOS 上
npm install
npm run setup
npm run pack:mac        # → release/办公常用工具-1.0.0-<arch>.dmg / .zip
```

其他命令：

```bash
npm run pack:win        # Windows 目录版（自测用）
npm run pack:dir        # 当前平台的未压缩目录版（最快自测）
npm run preflight       # 只做打包前体检，不打包
npm run smoke:packaged  # 启动「打包好的应用」自检（查 asar / 原生模块 / ffmpeg / 桥接）
```

> 三个 `pack:*` 命令都会先跑一遍体检（`scripts/preflight.mjs`）：
> ffmpeg 能不能真的执行、当前平台的原生模块在不在。缺了就**直接不打包**并告诉你怎么补，
> 而不是打出一个「看起来成功、其实少了东西」的包。

国内网络下载 Electron 慢不用管 —— 镜像地址统一写在 `scripts/mirrors.mjs` 里，
`pack:*` 命令会自己把镜像设成环境变量再调 electron-builder。

### 关于代码签名（为什么用「临时签名」）

`build.mac.identity` 设成了 `"-"`，意思是**临时签名（ad-hoc）**——用本机身份签，
不需要买苹果开发者证书（一年 699 元）。

**这一步在 Apple 芯片的 Mac 上是必须的**：macOS 规定所有应用都要有签名，
没签名的应用带着 `.node` 原生模块会**直接打不开**（提示「应用已损坏」）。

同时配了 `build/entitlements.mac.plist`：

| 权限 | 作用 |
|---|---|
| `allow-jit` | Electron 的 V8 引擎需要 JIT 编译，没这个启动就崩 |
| `allow-unsigned-executable-memory` | V8 需要可写的可执行内存 |
| `disable-library-validation` | 允许加载 sherpa 的预编译 dylib（它们不是苹果签的） |

### 打包内容说明

| 内容 | 位置 | 原因 |
|---|---|---|
| ffmpeg | `Resources/bin/ffmpeg` | `extraResources`，运行时从 `process.resourcesPath` 找 |
| sherpa-onnx 原生模块 | `app.asar.unpacked/node_modules/sherpa-onnx-*` | `.node` / `.dylib` 不能塞在 asar 里 |
| 识别模型 | `~/.worktools/models` | **不打包**，230 MB 太大，应用内按需下载 |
| 应用图标 | `Resources/办公常用工具.icns` | `build/icon.svg` 预先转好的，见下 |

> sherpa 的三个文件（`sherpa-onnx.node`、`libsherpa-onnx-c-api.dylib`、
> `libonnxruntime.dylib`）必须待在**同一个目录**里 —— dylib 是用
> `@loader_path` 找同伴的，分开了就找不到。

### 应用图标

图标源文件是 `build/icon.svg`（1024×1024，可以直接用文本编辑器改），
已经预先转成了 `build/icon.icns`（macOS）和 `build/icon.ico`（Windows）。
仓库里存的是成品，所以**正常打包不会触网下载图标工具**，国内也不会卡。

改了 SVG 之后重新生成：

```bash
npm run make:icons
```

> 首次运行需要下载 electron-builder 的 icons 工具集（走 `scripts/mirrors.mjs` 里的国内镜像）。

---

## 四、三个工具的行为

### 视频压缩

- 输入：mp4 / mov / mkv / avi / webm / m4v
- 两个滑杆：
  - **分辨率**：0 ~ 源宽，生效宽度夹在 `[160, 源宽]` 且取偶数（libx264 不接受奇数宽高）
  - **比特率**：默认跟着分辨率按像素比例联动；手动拖过就以你设的值为准，
    并出现「恢复自动」按钮
- 对比表实时显示「原视频 vs 压缩后」的大小 / 分辨率 / 比特率（大小是估算值）
- 输出目录默认跟源视频同目录，产物名 `<原名>_压缩.mp4`，**同名绝不覆盖**（自动加序号）
- 先写临时目录再原子改名，中途取消不会留半截文件
- 输出目录是单独记的（`compressOutputDir`），跟另外两个工具的 `outputDir` 分开

### 视频转音频

- 输入：mp4 / mov / mkv / avi / mp3 / wav / m4a / flac / aac / ogg / wma
- 两档音质：标准（16 kHz 单声道 64 kbps）、高音质（44.1 kHz 立体声 192 kbps）
- 输出目录默认跟源文件同目录，**同名不同名都不覆盖**（自动加序号）
- 先写临时目录再原子改名，中途取消不会留半截文件

### 音视频文案提取

流程：`ffmpeg 抽 16k 单声道 wav` → `Silero VAD 切段` → `SenseVoice 逐段识别` →
`合并 + 数字规范化` → `写 txt`。

- **全程离线**，音频不出本机
- 数字规范化默认开：`一千二百` → `1200`，`百分之三十` → `30%`，`二十三点五` → `23.5`
- **术语表**：填了「张伟」之后，文稿里的同音错词「章伟」会高亮出来，点一下就替换
- 改完可以「保存修改到文件」写回原 txt

数字规范化是照搬 WorkTools 的 `normalize.js`：把纯中文数字串转成阿拉伯数字，
`百分之X` 转成 `X%`；语气词不删，带单位的说法（如「三元」）也不动。

---

## 五、几个踩过的坑

### 1. sherpa 的 `Vad.front()` 在 Electron 下必须传 `false`

`sherpa-onnx-node` 的 `front()` 默认 `enableExternalBuffer=true`，会创建一个外部
ArrayBuffer。Electron 的 V8 拒绝外部 buffer，会抛：

```
SyntaxError: missing ) after argument list
```

sherpa 自己的 `types.js` 里就写了 "Set false for Electron"。所以
`electron/lib/transcribe/vad.js` 里两处都写成 `detector.front(false)`：

```js
const seg = detector.front(false)
```

### 2. VAD 必须按 512 采样的块喂

```js
const WINDOW = 512
for (let i = 0; i < samples.length; i += WINDOW) {
  detector.acceptWaveform(samples.subarray(i, i + WINDOW))
}
```

### 3. `data-start` 属性撞车

高亮词用 `<mark data-start="2">` 记字符位置，而「开始提取」按钮是 `<button data-start>`。
在结果页按钮已经不在 DOM 里了，`document.querySelector('[data-start]')` 会**匹配到那个
`<mark>`**，于是点一下高亮词就同时触发了「重新提取」，刚替换的文本被新任务的结果覆盖。

现在高亮词改用 `data-issue-start` / `data-issue-end` / `data-issue-suggestion`，
查按钮一律用 `button[data-start]`。

### 4. 码率单位：界面用 KB/s，ffmpeg 用 kbps，差 8.192 倍

视频压缩的码率在三个地方出现，含义各不相同：

| 地方 | 单位 | 说明 |
|---|---|---|
| 界面显示、请求体 | **KB/s** | 1 KB = 1024 字节，跟文件大小显示对得上 |
| ffmpeg `-b:v Nk` | **kbps** | 千比特 |
| 音频码率（内部） | kbps | 界面不展示音频码率，不必绕这一圈 |

换算常数 `8.192 = 1024 × 8 / 1000` 写在 `shared/compress.js` 里，
**主进程和渲染层都用这一份**（见 D-028）。搞错了界面上显示的预估就全是错的。

### 5. libx264 不接受奇数宽高

源视频宽高是奇数（比如 1279×719）时，直接缩放过去会**直接编码失败**。
`shared/compress.js` 的 `targetWidth` / `targetHeight` 负责把生效宽高取成偶数，
主进程编码前一定会过这两个函数。

### 6. `require('electron')` 在普通 node 下会触发下载二进制

`electron/config.js` 里先判 `process.versions.electron`，只在真跑在 Electron 里时
才去拿 `app.getPath('userData')`。

> 顺带一提：**Electron 45 起没有 postinstall 了** —— `npm install` 装完并不会下载
> Electron 本体，而是等第一次 `require('electron')` 时才下。
> 所以 `npm install` 完看不到 `node_modules/electron/dist/` 是**正常的**。
> `scripts/setup-mac.sh` 会主动替你下好（失败当场报，不会拖到双击图标那一刻才炸）；
> `npm start` 走 `scripts/run-electron.mjs`，也先把镜像设好再启动。

---

## 六、目录结构

```
app/                     渲染层（WorkTools2 的静态页面 + 三个新工具）
  index.html             原有 PDF 工具 + 首页新增三张卡
  js/media.js            视频转音频 / 音视频文案提取的页面逻辑
  js/compress.js         视频压缩的页面逻辑
  css/media.css          三个新工具的样式
shared/                  主进程与渲染层共用的纯规则
  compress.js            视频压缩的换算规则（码率单位、分辨率下限、取偶数…）
electron/                主进程
  main.js                窗口、菜单、macOS 红绿灯
  preload.cjs            contextBridge 桥（window.wt）
  ipc.js                 所有 IPC handler
  config.js              设置/术语表/模型目录
  lib/ffmpeg.js          ffmpeg 调用与探测
  lib/paths.js           输出路径规则（不覆盖同名）
  lib/jobs.js            任务队列
  lib/models.js          模型状态与应用内下载
  lib/transcribe/        识别流水线
    pipeline.js  vad.js  asr.js  merge.js  normalize.js  terms.js  wav.js
scripts/
  setup-mac.sh            macOS 一键安装+打包脚本（小白入口）
  mirrors.mjs             国内镜像配置的唯一来源（所有脚本都读它）
  pack.mjs                打包入口：注入镜像后调 electron-builder
  run-electron.mjs        启动入口：注入镜像后拉起 Electron
  fetch-ffmpeg.mjs       下载 ffmpeg 到 vendor/
  fetch-models.mjs       下载模型（命令行版）
  make-icons.mjs         从 build/icon.svg 重新生成 .icns / .ico
  preflight.mjs          打包前体检（缺东西就不打包）
  smoke.mjs              后端自检：探测 → 转码 → 识别
  smoke-packaged.mjs     打包产物自检：启动打包好的应用逐项检查
tests/
  unit/                  62 个单元测试
  e2e/                   21 个端到端测试（真跑 Electron 应用）
vendor/                  ffmpeg 二进制（npm run fetch:ffmpeg 下载，不进版本库）
build/                   打包资源：图标、entitlements
  icon.svg               图标源文件（可编辑）
  icon.icns / icon.ico   转好的成品（进版本库，打包时直接用）
```

---

## 七、测试

```bash
npm test             # 单元测试（node --test）
npm run test:e2e     # 端到端（Playwright 驱动真 Electron 应用）
npm run smoke:packaged   # 打包产物自检（需先跑一次 npm run pack:dir）
```

e2e 不需要额外下载浏览器 —— 用的是 Playwright 的 `_electron` 接口直接拉起本项目的
Electron。测试覆盖：首页入口、两个页面渲染、术语表增删与持久化、原生文件对话框、
真实 mp3 产出、完整识别流水线、术语高亮点击替换、模型状态面板。

`smoke:packaged` 补的是 e2e 覆盖不到的那一类问题：它启动的是**打包好的应用**，
检查 asar 完整性、原生模块有没有正确解包、ffmpeg 有没有进 Resources、
preload 桥接在打包后还能不能用 —— 这些只在打包之后才会暴露。

---

## 八、我替你做的决定

完整的决策记录在 **[`docs/DECISIONS.md`](docs/DECISIONS.md)**，
每一条都写了「决定 / 为什么 / 怎么改」，你可以直接照着改。

昨晚那一轮的完整进度汇报在 **[`docs/PROGRESS.md`](docs/PROGRESS.md)**。

---

## 九、数据存放位置

| 内容 | 位置 |
|---|---|
| 设置 / 术语表 | macOS: `~/Library/Application Support/办公常用工具/settings.json` |
| 识别模型 | `~/.worktools/models/` |
| 产物 | 默认跟源文件同目录，也可以在页面上改 |

环境变量可以覆盖：`WORKTOOLS_HOME`（设置目录）、`WORKTOOLS_MODELS_DIR`（模型目录）、
`FFMPEG_PATH`（指定 ffmpeg）、`HF_ENDPOINT`（模型下载源）。
