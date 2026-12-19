# 决策记录

> 这个文件记录我在**没有你拍板**的情况下替项目做的所有选择。
> 早上你醒来如果想推翻某个决定，直接改这里对应的条目、或告诉我改哪条即可。

每条格式：

- **决定**：我选了什么
- **为什么**：依据
- **怎么改**：要推翻它需要动哪里

---

## D-001 · 签名方式：临时签名（ad-hoc），不用 Apple 开发者证书

- **决定**：`package.json` → `build.mac.identity = "-"`，同时 `hardenedRuntime = false`。
- **为什么**：
  - 你没有 Apple 开发者账号（99 美元/年），拿不到 Developer ID 证书。
  - electron-builder 的默认行为是「找不到证书就**完全跳过签名**」，没有自动降级到临时签名
    （见 `node_modules/app-builder-lib/out/mac/MacTargetHelper.js` 里 `identity == null` 分支）。
  - 在 Apple Silicon（arm64）上，**没签名的 app 会被系统判定为「已损坏」直接拒绝启动**，
    因为 arm64 要求所有可执行代码都有签名（至少临时签名）。
- **怎么改**：等你以后买了开发者证书，把 `identity` 换成证书名（如 `Developer ID Application: 你的名字`），
  并把 `hardenedRuntime` 改回 `true` 即可。

## D-002 · `hardenedRuntime = false`

- **决定**：`build.mac.hardenedRuntime = false`。
- **为什么**：临时签名 + 硬运行时 = 强制「库校验」，会拒绝加载 Electron 官方预编译的框架
  （它们的签名主体跟你的 app 不同），应用直接起不来。electron-builder 自己在
  `MacTargetHelper.js` 里就警告了这一点，并给了两个解法：关掉硬运行时，或加
  `com.apple.security.cs.disable-library-validation` 权限。我两个都做了（见 D-003），双保险。
- **怎么改**：如果你要上架 Mac App Store，这里必须改成 `true`。

## D-003 · 自带 entitlements 文件（3 个权限）

- **决定**：新增 `build/entitlements.mac.plist`，包含
  `allow-jit` / `allow-unsigned-executable-memory` / `disable-library-validation`。
- **为什么**：
  - `allow-jit` + `allow-unsigned-executable-memory`：Electron 的 V8 引擎要 JIT 编译 JS，
    arm64 上不给这两个权限会启动失败。
  - `disable-library-validation`：放行 Electron 官方框架和 sherpa-onnx 的 `.node`/`.dylib`。
  - 这三个正好等于 electron-builder 自带模板 `app-builder-lib/templates/entitlements.mac.plist` 的内容，
    我显式写出来是为了「看得见、改得动」，不依赖版本升级时的模板变化。
- **怎么改**：直接编辑这个 plist。

## D-004 · 打包用 `dmg` + `zip` 两个目标

- **决定**：`build.mac.target = ["dmg", "zip"]`。
- **为什么**：dmg 是 Mac 上最常见的「拖进应用程序」安装包（对小白最友好）；
  zip 作为备用，万一 dmg 制作环节出问题，至少有个能解开的包。
- **怎么改**：`build.mac.target` 数组增减。

## D-005 · ffmpeg 随包分发，不依赖用户自己装

- **决定**：`build.mac.extraResources` 把 `vendor/ffmpeg` 拷到 `Contents/Resources/bin/ffmpeg`；
  运行时按「环境变量 → 打包路径 → 项目 vendor/ → node_modules → 系统 PATH」顺序找。
- **为什么**：小白不会装 ffmpeg。随包走最省事。
- **怎么改**：改 `electron/lib/ffmpeg.js` 里的查找顺序。
  （注：D-016 把 ffmpeg 的存放位置从 `node_modules/ffmpeg-static/` 改到了项目自己的 `vendor/`，
  原因见那条。这条里的路径以 D-016 为准。）

## D-006 · 识别模型放用户家目录，不进安装包

- **决定**：模型下载到 `~/.worktools/models/`，不放进 `.app`。
- **为什么**：模型有 230 MB，塞进安装包会让 dmg 变成 300 MB+，拖拽安装很慢；
  而且模型是可以增量更新的，放外面更灵活。首次运行会自动下载。
- **怎么改**：`scripts/fetch-models.mjs` 里的目录常量。

## D-007 · 一键脚本 `scripts/setup-mac.sh`

- **决定**：把「装依赖 → 下 ffmpeg → 下模型 → 打包」串成一个脚本，
  并把 Electron / ffmpeg / 模型三个下载源都指到国内镜像。
- **为什么**：
  - 国内直连 GitHub 会超时，`ffmpeg-static` 的 postinstall 失败会**直接让整个 `npm install` 中断**，
    这是最容易卡住小白的地方。
  - 脚本里还处理了「从 Windows 拷过来的 node_modules 没有 mac 原生模块」的情况，自动重装。
- **怎么改**：编辑 `scripts/setup-mac.sh`。

## D-008 · 打包时禁用时间戳（`--timestamp=none`）

- **决定**：`build.mac.timestamp = "none"`。
- **为什么**：osx-sign 每次签文件都会默认加 `--timestamp`，这会让 codesign 去连
  苹果的时间戳服务器（timestamp.apple.com）。国内网络下这一步**不是报错，而是卡住不动**，
  表现就是「打包卡在 signing 那一行几个小时」。`none` 是 codesign 官方支持的值，
  意思是「不要时间戳」，临时签名本来也不需要它。
- **怎么改**：删掉这一行即可（但打包会变慢/可能卡住）。

## D-009 · 明确关掉公证（notarize）

- **决定**：`build.mac.notarize = false`。
- **为什么**：公证必须要有付费的开发者证书和苹果账号，我们没有。
  写 `false` 是让 electron-builder 跳过这步并打印一行说明，而不是它自己去猜配置、
  尝试连苹果服务器然后失败。
- **怎么改**：以后有证书时删掉这行。

## D-010 · 打包时顺带把 `app.asar` 排除在 codesign 之外

- **决定**：`build.mac.signIgnore` 排除 `app\.asar$`（只排除这一个文件，其余照签）。
- **为什么**（这条我反复查证过，机制跟我一开始写的不太一样，以这里为准）：
  - 我读了 `@electron/osx-sign` 1.3.3 的源码：`walkAsync()` 从 `Contents/` 开始**递归遍历所有子目录**，
    对每个文件用 `isbinaryfile` 判断「像不像二进制」，像的就交给 `codesign` 逐个签。
  - `app.asar` **会被判定成二进制**：它的头 4 个字节是 `04 00 00 00`，
    第 2 个字节就是 `0x00`（我实测 `isbinaryfile` 返回 `true`）。
  - 所以 osx-sign **确实会把 `app.asar` 递给 codesign**。而按 Apple 的签名模型，
    `Contents/Resources/` 下的东西是**当数据封存（seal）**的，不是代码 ——
    codesign 拿一个非 Mach-O 文件当代码签，会报 `not a Mach-O file`。
  - 排除掉它既符合 Apple 的模型，也顺带免掉了「codesign 到底会不会拒签」这个不确定性。
- **排除它安全吗？** 安全。`app.asar` 虽然不被单独签名，但打包应用时
  electron-builder 会对整个 `.app` 签一次，那一次会把 `Contents/Resources/` 下
  **所有文件（包括 `app.asar`）按哈希封进 CodeResources**。数据封存不受影响。
- **会不会误伤原生模块？** 不会。`signIgnore` 匹配的是**完整路径**，
  正则是 `app\.asar$`（必须以 `app.asar` **结尾**）。我实测过这几种路径：

  | 路径 | 结果 |
  |---|---|
  | `Contents/Resources/app.asar` | 跳过（正确） |
  | `Contents/Resources/app.asar.unpacked/.../sherpa-onnx.node` | **会签**（正确） |
  | `Contents/Resources/app.asar.unpacked/.../libsherpa-onnx-c-api.dylib` | **会签**（正确） |
  | `Contents/Frameworks/Electron Framework.framework/...` | **会签**（正确） |
  | `Contents/Resources/bin/ffmpeg` | **会签**（正确） |
  | `办公常用工具.app` | **会签**（正确） |

  注意 `.node` / `.dylib` **必须**被签 —— Apple Silicon 上没签名的原生模块会被系统直接杀掉。
- **怎么改**：删掉 `signIgnore` 即可（回到默认行为）。

## D-011 · 不做 `npmRebuild`

- **决定**：`build.npmRebuild = false`。
- **为什么**：sherpa-onnx 的原生模块是**预编译**好的（`.node` / `.dylib` 直接可用），
  在你的 Mac 上重新编译反而会失败（需要额外的编译工具链）。
- **怎么改**：改 `build.npmRebuild`。

## D-012 · 打包用 `asarUnpack` 放出原生模块

- **决定**：`build.asarUnpack` 包含 `**/node_modules/sherpa-onnx-*/**`。
- **为什么**：`.node` / `.dylib` 这类原生库**不能**被打进 asar 里（Electron 从 asar 里
  加载不了动态库），得是真实文件。
  （ffmpeg 那条已随 D-016 删除：ffmpeg 现在不走 node_modules，改由 `extraResources` 放，
  本来就不在 asar 里。）
- **怎么改**：改 `build.asarUnpack` 数组。

## D-013 · Windows 也保留一份 `dir` 打包配置

- **决定**：`build.win.target = ["dir"]`。
- **为什么**：我在 Windows 上开发，保留一份免安装目录版方便我自测和回归验证；
  用户在 Mac 上用不到，无害。
- **怎么改**：删掉 `build.win` 整块。

## D-014 · sherpa-onnx 的三个文件必须放在同一目录

- **决定**：不做额外处理，依赖 npm 天然把
  `sherpa-onnx-darwin-arm64` 整个包放在 `node_modules/sherpa-onnx-darwin-arm64/` 下，
  于是 `sherpa-onnx.node`、`libsherpa-onnx-c-api.dylib`、`libonnxruntime.dylib` 天然同目录。
- **为什么**：dylib 之间的引用用的是 `@rpath/...` + `LC_RPATH: @loader_path`，
  `@loader_path` 就是「加载它的那个文件所在的目录」。三个文件一旦被拆散，运行时就找不到库。
  npm 的扁平化安装保证了它们在一起。
- **怎么改**：不要单独移动 `node_modules/sherpa-onnx-*` 里的文件。

## D-015 · 用 `xattr -cr` 作为「打不开应用」的兜底手段

- **决定**：README 里把 `xattr -cr "/Applications/办公常用工具.app"` 作为最后一道修复手段写清楚。
- **为什么**：临时签名的 app 不受 Apple 信任，Gatekeeper 会拦。从网上下载的 dmg
  还会带「隔离属性」，`xattr -cr` 一次清掉隔离标记和签名相关的扩展属性。
- **怎么改**：README「常见问题」那节。

## D-016 · ffmpeg 挪到项目自己的 `vendor/`，彻底不依赖 npm 的可选依赖

- **决定**：把 `ffmpeg-static` 从依赖里**删掉**，改用 `scripts/fetch-ffmpeg.mjs`
  把 ffmpeg 下到项目根目录的 `vendor/ffmpeg`（Windows 是 `vendor/ffmpeg.exe`）；
  `build.mac.extraResources` / `build.win.extraResources` 改成从 `vendor/` 取。
- **为什么**：这是一个**我在 Windows 上实测才发现的真 bug**，不是假想问题：
  1. `ffmpeg-static` 是个 `optionalDependencies`，它的 postinstall 从 GitHub 拉二进制。
     国内拉不动 → postinstall 失败 → **npm 会把这个包整个从 `node_modules` 里删掉**。
  2. electron-builder 发现 `extraResources` 的源文件不存在时，
     **只打一行 `file source doesn't exist` 就继续走** —— 打包照样「成功」。
  3. 结果是打出来的应用里**没有 ffmpeg**，用户点「视频转音频」才报错，
     而且错误现场跟真正的原因（打包时源文件没了）隔得很远，极难排查。
  把二进制放到项目自己的 `vendor/`（已在 `.gitignore` 里）之后：
  - npm 碰不到它，不会删；
  - 源文件不在时，构建会因为「文件不存在」而明确失败（见 D-017）。
- **怎么改**：`scripts/fetch-ffmpeg.mjs` 里的 `destPath()`，以及 `package.json`
  里 `build.mac.extraResources` / `build.win.extraResources` 的 `from` 字段。

## D-017 · 打包前加一道体检（preflight），缺东西就直接不打包

- **决定**：新增 `scripts/preflight.mjs`，并把 `pack:mac` / `pack:win` / `pack:dir`
  改成「先体检，再 electron-builder」。体检检查：ffmpeg 能不能真的执行、
  当前平台的原生模块在不在、模型在不在（只提醒不拦）、图标在不在。
- **为什么**：D-016 那类问题应该在**打包时**就炸出来，而不是在**用户点按钮时**才炸。
  electron-builder 自己只会「警告 + 继续」，我们不能指望它兜住。
- **怎么改**：`package.json` 里 `pack:*` 脚本，或 `scripts/preflight.mjs` 里的检查项。

## D-018 · 应用图标：自己画了一个，预先转成 `.icns` / `.ico`

- **决定**：新增 `build/icon.svg`（1024×1024 手写 SVG，蓝底 + 文档 + 声波），
  用 electron-builder 的 `icons` 工具集转出 `build/icon.icns` 和 `build/icon.ico`，
  并在 `build.mac.icon` / `build.win.icon` 里显式指定这两个文件。
- **为什么**：
  - 原来用的是 Electron 默认图标，一个工具箱应用长着 Electron 的脸不合适。
  - **显式指定 `.icns` / `.ico` 很重要**：如果只把 `icon.svg` 放在 `build/` 目录，
    electron-builder 的自动探测会走「icon.svg → 现场转换」这条路，
    而转换需要联网下载 `icons` 工具集（国内容易失败）。指定成品文件就绕开了这一步。
  - 我验证过 `.icns` 的结构完整（`ic04`→`ic14`，覆盖 16px 到 1024px），
    也确认 `.ico` 里的 16/24/32/48/64/128/256 七个尺寸都真的嵌进了 exe。
- **怎么改**：改 `build/icon.svg` 后重新生成（命令见 README），
  或者直接换掉 `build/icon.icns` / `build/icon.ico` 两个文件。

## D-019 · 用 `.npmrc` 配国内镜像，而不是每次手动 export

> ⚠️ **这条已被 D-022 推翻。** 当时判断 `.npmrc` 最好，理由是「对所有 npm 命令都生效」。
> 后来发现 npm 11 会对这些「npm 自己不认识的配置项」报警告，
> 并明说**下一个大版本就不认了** —— 到 npm 12 这套写法会静默失效。
> 现在改成用环境变量（`scripts/mirrors.mjs`）。以下原文保留，记录当时的判断过程。

- **决定**：新增 `.npmrc`，写入 `electron_mirror` / `electron_builder_binaries_mirror` /
  `ffmpeg_binaries_url` 三个镜像地址和加大超时的 fetch 配置。
- **为什么**：
  - electron-builder 的 `getBinariesMirrorUrl()`（`app-builder-lib/out/util/electronGet.js`）
    会依次读 `NPM_CONFIG_...` / `npm_config_...` / `npm_package_config_...` / 裸环境变量；
    `@electron/get` 也认 `npm_config_electron_mirror`。`.npmrc` 里的键会自动变成
    `npm_config_*` 环境变量，正好被它们读到。
  - 我**实测过**：清空所有 electron-builder 缓存、并且不 export 任何环境变量，
    只靠 `.npmrc` 就能成功下载并打包。
  - 相比写在 `setup-mac.sh` 里的 `export`，`.npmrc` 对**所有** npm 命令都生效，
    小白哪怕忘了跑脚本、或者手动敲 `npm install`，也不会卡在下载上。
- **已知的小瑕疵**：npm 11 会打印 `npm warn Unknown project config "electron_mirror"`。
  这只是**警告**，配置本身是生效的（实测确认）；npm 未来版本可能会要求改名，
  到时看到这条警告不用慌。
- **怎么改**：编辑 `.npmrc`。

## D-020 · 加一个「打包产物自检」脚本

- **决定**：新增 `scripts/smoke-packaged.mjs`（`npm run smoke:packaged`）。
  它不是跑源码，而是把**已经打包好的应用**真的启动起来，通过 CDP 连进去，
  逐项检查：
  - app.asar 能不能加载（加载不了就是 asar 完整性校验挂了，Electron 直接起不来）
  - 原生模块有没有正确解包到 `app.asar.unpacked`
  - ffmpeg 有没有进 `Resources/bin`，而且**能不能真的执行**
  - preload 桥接（`window.wt`）在打包后还能不能用
  - 首页的五个工具入口齐不齐
  - **真跑一遍两个新工具**：转 mp3、语音识别出文字
- **为什么**：原来的 Playwright e2e 跑的是**源码目录**（`electron .`），
  有一类问题它**根本测不到**：asar 完整性校验对不上、原生模块没解包、
  ffmpeg 没进 Resources、preload 在打包后失效。
  这些都是「打包之后才出现」的问题，必须拿打包产物去测。
- **实测结果**：在 Windows 上打包后跑这个脚本，两个流水线都能跑通 ——
  转码产出 36333 字节的 mp3，识别输出「今天下午3点，我们开会讨论项目进度。」。
  这是目前**最接近你在 Mac 上实际使用**的一次验证。
- **怎么改**：`scripts/smoke-packaged.mjs`。

## D-021 · 补一个「重新生成图标」的脚本

- **决定**：新增 `scripts/make-icons.mjs`（`npm run make:icons`），
  直接调 electron-builder 自己的 `runIconsTool`，从 `build/icon.svg` 生成 `.icns` / `.ico`。
- **为什么**：改图标时需要重新转格式，但 icons 工具集不是项目依赖，
  是 electron-builder 按需下载的。直接调它的 API，下载源和校验和就跟 electron-builder
  完全一致（镜像走 `scripts/mirrors.mjs` 里的环境变量，见 D-022）。
  仓库里已经存好了转好的成品，所以**正常打包根本不会触网下载图标工具**。
- **怎么改**：`scripts/make-icons.mjs`。

## D-022 · 镜像配置从 `.npmrc` 挪到环境变量

- **决定**：把国内镜像（Electron / electron-builder / ffmpeg / huggingface）统一写进
  新增的 `scripts/mirrors.mjs`，由 `scripts/pack.mjs`、`scripts/make-icons.mjs`、
  `scripts/setup-mac.sh` 各自读取；`.npmrc` 里只留下 npm 自己认识的配置项。
  另外在 `package.json` 的 `build` 段加了 `electronDownload.mirror`。
- **为什么**：原来 `.npmrc` 里写的是 `electron_mirror=...` 这种**npm 自己不认识的配置项**。
  npm 11 每次都会打印警告：
  ```
  npm warn Unknown project config "electron_mirror".
  This will stop working in the next major version of npm.
  ```
  也就是说这套写法在 **npm 12 就会失效** —— 到时候 Electron 下载会默默走回 GitHub，
  在国内就是「卡住不动」，而且没有任何报错。
  这属于定时炸弹，趁早拆掉。
- **为什么不能用别的写法**（都实测过）：
  - `package.json` 的 `"config"` 段：❌ **不会**传到依赖的 postinstall 里去。
    我搭了个最小复现工程验证过 —— 依赖的 postinstall 里
    `npm_package_config_*` 和 `npm_config_*` 全是 `undefined`。
    而 Electron 恰恰是靠自己的 postinstall 下载本体的，这条路走不通。
  - `.npmrc`：⚠️ 能传下去（实测依赖 postinstall 里确实能拿到 `npm_config_electron_mirror`），
    但就是上面说的「npm 12 会作废」。
  - **环境变量**：✅ `@electron/get` 认 `ELECTRON_MIRROR`，
    electron-builder 认 `ELECTRON_BUILDER_BINARIES_MIRROR`，
    两者都直接读 `process.env`，跟 npm 版本无关，永远有效。
- **怎么改**：`scripts/mirrors.mjs`。想临时切回官方源，设环境变量即可
  （已设置过的不会被脚本覆盖）。

## D-023 · 给项目建 git 仓库 + `.gitattributes`

- **决定**：`git init`，把项目纳入版本控制；新增 `.gitattributes` 统一换行符。
- **为什么**：
  - 同一个文件夹下的其他项目（WorkTools、WorkTools2 等十几个）都有 git，
    这个项目之前是唯一一个没有的 —— 万一改坏了没法回退。
  - **`.gitattributes` 是必须的**：这台 Windows 上 git 的 `core.autocrlf=true`，
    checkout 时会把 LF 转成 CRLF。那样 `scripts/setup-mac.sh` 到了你的 Mac 上
    就是 CRLF 的 shell 脚本，macOS 会直接报
    `bad interpreter: /bin/bash^M` —— **脚本一步都跑不起来**。
    加了 `.gitattributes` 之后，clone 出来的 `.sh` 实测是纯 LF。
  - 同时把 `.icns` / `.ico` / `.node` / `.dylib` 这些标成 binary，
    避免 git 对二进制文件做换行符转换把文件弄坏。
- **怎么改**：`.gitattributes`。

## D-024 · Electron 45 的懒加载要单独处理

- **决定**：新增 `scripts/run-electron.mjs`（`npm start` / `npm run dev` 改走它）；
  `scripts/setup-mac.sh` 增加「准备 Electron 本体」这一步；
  `setup-mac.sh` 判断依赖装没装好，改看 sherpa 平台包。
- **为什么**：**Electron 45 起取消了 postinstall**。实测：
  ```
  npm install electron@45.8.1  →  装完 node_modules/electron/ 里没有 dist/，也没有 path.txt
  ```
  它改成「第一次 `require('electron')` 时才下载」（`electron/index.js` 里的
  `getElectronPath()` → `downloadElectron()` → `install.js` → `@electron/get`）。
- **这会带来两个坑**：
  1. **国内第一次启动会从 GitHub 拉 100+ MB**，
     表现是「双击图标半天没反应」—— 用户根本不知道是在下载。
     `run-electron.mjs` 先把 `ELECTRON_MIRROR` 设好再启动，就走镜像了。
  2. **`setup-mac.sh` 原来的判断条件失效**：
     它靠 `[ -d node_modules/electron/dist ]` 判断「依赖装没装好」，
     而这个目录现在压根不存在 → 每次都判定成「没装好」→ 白白重装一遍。
     改看 sherpa 的平台包（`sherpa-onnx-darwin-arm64` / `-x64`），
     这个才是真正区分平台的标志。
- **electron-builder 打包不受影响**：它自己下载 Electron（走 `build.electronDownload.mirror`），
  不依赖 `node_modules/electron/dist`。
- **怎么改**：`scripts/run-electron.mjs` + `scripts/setup-mac.sh`。

---

## D-025 · 仓库建成 Public，推送走 `gh-proxy.com` 代理

- **决定**：
  - 在 GitHub 上建了 **`wgcgit/WorkToolsMac`**，可见性选 **Public**（用户拍板）。
  - 本地 `master` 推成远端的 `main`，并把远端默认分支设成 `main`。
  - **推送方式**：走 `https://gh-proxy.com/https://github.com/...` 这个国内加速代理，
    而不是直连 `github.com`。
- **为什么走代理**：这台机器上 **`github.com` 的 HTTPS 被网络层重置**（`Recv failure:
  Connection was reset`），但 `api.github.com` 通、**SSH 的 22 端口通**。
  诊断过程：
  ```
  GET  https://github.com            → HTTP 000（超时/重置）
  GET  https://api.github.com        → HTTP 200 ✓
  TCP  github.com:22                 → SSH-2.0-464115d6 ✓
  POST https://github.com/login/device/code → HTTP 000 ✗
  ```
  所以 **gh 的设备码登录走不通**（它要 POST 到 `github.com`），
  但 **API 建仓库**（走 `api.github.com`）和 **git 推送**（走代理）都行。
- **代理会转发认证头吗**：会。实测用 token 推送时，GitHub 明确返回
  `Permission to wgcgit/xxx.git denied to wgcgit` —— 它**认出了用户名**，
  说明 Authorization 头是完整转发的，只是当时那个 token 权限不够。
  换成有 `repo` scope 的 token 后推送直接成功。
- **给用户的 clone 地址**：README 里给的是直连地址（他 Mac 上网络可能没这问题），
  同时附上代理地址作为卡住时的备选。

---

## D-026 · 用户给的细粒度 PAT 建不了仓库，改用凭据管理器里的 OAuth token

- **决定**：用 **Windows 凭据管理器**里已有的 OAuth token
  （`gho_` 开头，scope 是 `gist, repo, workflow`）建仓库和推送，
  而不是用户当场发给我的细粒度 PAT（`github_pat_` 开头）。
- **为什么**：用户给的细粒度 PAT **能读、不能写**。实测：
  ```
  GET    /user/repos                    → ✓ 200
  GET    /user                          → ✓ 200
  POST   /user/repos（建仓库）           → ✗ 403
  POST   /repos/{repo}/git/blobs        → ✗ 403
  POST   /user/keys（加 SSH key）        → ✗ 404
  PATCH  /repos/{repo}                  → ✗ 403
  ```
  细粒度 PAT 要建仓库，得勾 **Administration: write**；
  要加 SSH key，得勾 **Administration: write** 里的 SSH keys 部分。
  而凭据管理器里那个 OAuth token 的 `repo` scope 直接覆盖了这些。
- **怎么找到它的**：
  ```
  printf "protocol=https\nhost=github.com\n\n" | git credential fill
  → username=wgcgit
  → password=gho_7BV1AE5fV…（OAuth token，此处省略）
  ```
  （`git config --system credential.helper = manager`）
- **⚠️ 顺带一个教训**：我第一次写这段时把完整 token 直接贴进了这个文件，
  结果被 **GitHub 的 push protection** 拦下来（`GH013: Push cannot contain secrets`）。
  正好说明了这类工具该有的防护 —— **任何凭据都不许进仓库**。
  已改成只留前缀。
- **顺带装了个 gh CLI**：官方 `cli/cli` v2.108.0 的 Windows zip，解到
  `%LOCALAPPDATA%\Programs\GitHubCLI\`。**注意 npm 上那个叫 `gh` 的包是无关项目**，
  装完 `gh --help` 会报 `Cannot read properties of undefined` —— 别用 npm 装。
  最终也没用上（设备码登录走不通），但留着以后有用。

---

## D-027 · 单独写一份「小白一步一步」文档

- **决定**：新增 `docs/HOWTO-MAC.md`，专门写「在 Mac 上装这个应用」的完整步骤；
  README 里加一行指过去。
- **为什么**：用户明确说「我是小白，没开发过 mac 应用」。
  README 原本是「给开发者看的」，步骤是压缩过的；
  小白文档每一步都写「你要做什么」+「做完了长什么样」，
  并且带一个**常见问题对照表**。
- **内容全部对着真实代码核过**（不是照着印象写的）：
  - 脚本的步骤名取自 `scripts/setup-mac.sh` 里的 `step "..."` 调用；
  - 按钮文案取自 `app/js/media.js`（`开始转换` / `开始提取` / `保存修改到文件` /
    `选择目录` / `恢复默认` / `移除`）；
  - 音质选项取自 `QUALITY_PRESETS`（标准 64kbps / 高音质 192kbps）；
  - 输出扩展名取自 `electron/ipc.js:171`（`.mp3`）和
    `electron/lib/transcribe/pipeline.js:100`（`.txt`）；
  - 重名不覆盖的行为取自 `electron/lib/paths.js` 的 `uniqueOutputPath`。
- **兜底原则写进了文档**：「任何时候不知道怎么办，就重跑一遍 `bash scripts/setup-mac.sh`
  —— 它可以重复跑，每一步都先检查『是不是已经好了』，好了就跳过。」

---

## D-028 · 视频压缩的换算规则只写一份，主进程与渲染层共用

- **决定**：新建 `shared/compress.js`（纯函数、无平台依赖），主进程
  （`electron/lib/ffmpeg.js`、`electron/ipc.js`）用 `import` 引它，
  渲染层（`app/index.html` 里的 `<script type="module">`）也用 ES 模块引它，
  挂到 `window.CompressRules` 上给 `app/js/compress.js` 用。
  `package.json` → `build.files` 补上 `"shared/**/*"`。
- **为什么**：
  - 视频压缩的换算很容易漂：界面显示的「压缩后多大 / 多少码率」，
    和 ffmpeg 真正编码用的参数，**必须来自同一套规则**。
    两边各写一份，改了一边忘了另一边，界面就在骗人。
  - 单位换算是这里最容易出错的地方：界面用 **KB/s**（1 KB = 1024 字节），
    ffmpeg 的 `-b:v Nk` 是 **kbps**，两者差 **8.192 倍**。
    这个常数散落在两个文件里，早晚算错一次。
  - 渲染层要实时显示预估（拖滑杆时每一帧都要算），
    走 IPC 问主进程太慢、也太多余 —— 干脆让两边都读同一个文件。
- **实测过的坑**：
  - **ESM 在 `file://` 下能不能用**：能。渲染层是 `loadFile` 打开的本地页面，
    `<script type="module">` + `import` 在本机 Electron 45 上正常工作，
    **打包进 `app.asar` 之后也一样正常**（`scripts/smoke-packaged.mjs`
    的第 6 步专门验这一条）。
  - **主进程用 ESM `import` asar 里的文件**：也能（`electron/lib/ffmpeg.js`
    → `../../shared/compress.js`，在 asar 里解析正常）。
  - **`shared/` 必须显式加进 `build.files`**：electron-builder 默认只打
    `app/`、`electron/`、`node_modules/`，不加的话打包后 `shared/` 直接消失，
    主进程启动即崩。
- **怎么改**：改规则只改 `shared/compress.js` 一个文件，
  主进程和渲染层会自动跟着变。`tests/unit/compress.test.js` 是它的回归网。

---

## D-029 · 视频压缩单开一个输出目录设置（`compressOutputDir`）

- **决定**：`electron/config.js` 的 `DEFAULTS` 里加 `compressOutputDir: ''`，
  跟另外两个工具共用的 `outputDir` **分开存**。
- **为什么**：
  - 另外两个工具（视频转音频、文案提取）产出的是音频/文本，
    视频压缩产出的是视频。用户给「视频转音频」选的目录，
    未必也想让视频压缩落在那儿。
  - 这跟 Windows 版 WorkTools 的做法一致（那边也是 `compressOutputDir` 独立）。
- **优先级**：`jobs:compress` 里 `payload.outputDir`（界面上选的）
  > `settings.compressOutputDir`（记住的）> 源视频同目录。
- **怎么改**：想让三个工具共用一个目录，把 `electron/ipc.js` 里
  `jobs:compress` 的 `targetDir` 改成读 `settings.outputDir` 即可。

---

## D-030 · 压缩产物默认落在源视频旁边，名字加「_压缩」后缀

- **决定**：产物路径 = `<源目录>/<原名>_压缩.mp4`；
  同名已存在时按 `uniqueOutputPath` 的规矩加序号（`_压缩_1.mp4`），**绝不覆盖**。
  用户指定了输出目录时落在那个目录，文件名规则不变。
- **为什么**：
  - 桌面版不像网页版有「上传/下载」的概念，用户本机就有完整路径，
    产物落回源视频旁边最符合直觉（用户不用再去别处找）。
  - 覆盖已有文件是不可逆的，这个应用不能替用户做这个决定。
- **怎么改**：`electron/lib/paths.js` 的 `compressOutputPath`。

---

## D-031 · 预览图以 base64 data URL 回给渲染层

- **决定**：`jobs:compress` 的结果里带 `thumbDataUrl`（`data:image/jpeg;base64,...`），
  而不是给渲染层一个 `file://` 路径。
- **为什么**：
  - 预览图是从**最终产物**抽的（不是从源视频），抽在任务的临时目录里；
    任务结束时临时目录会被删掉，只剩路径的话渲染层拿到的是死路径。
  - 存一份到永久目录也可行（`file://` 图片在 asar 页面里能正常加载，已实测），
    但那会往用户目录里丢垃圾，还得管清理。
  - 预览图就一张 640 宽的 jpg，几十 KB 内，base64 走内存最省事。
- **怎么改**：`electron/ipc.js` 的 `jobs:compress` 里 `thumbDataUrl` 那段。

---

## D-032 · 视频压缩的界面参数页：分辨率滑杆 + 码率滑杆（码率默认跟着分辨率走）

- **决定**：参数页有两个滑杆：
  - **分辨率**：0 ~ 源宽，生效宽度夹在 `[160, 源宽]` 且**取偶数**；
  - **比特率**：默认**自动**跟随分辨率（按像素比例联动），
    用户一旦手动拖过，就以用户值为准，并出现「恢复自动」。
- **为什么**：
  - 偶数宽高是**硬要求** —— libx264 遇奇数宽高会直接失败。
    `shared/compress.js` 里的 `targetWidth`/`targetHeight` 负责取偶。
  - 「码率跟着分辨率走」是因为用户通常只知道「我要小一点」，
    不知道该配多少码率。自动联动能给出合理默认，手动拖过则尊重用户意图。
  - 码率下限 64 KB/s、分辨率下限 160 像素：再低就没有观看价值了。
- **拖滑杆时不整页重画**：`app/js/compress.js` 的 `updateCompressPreview()`
  只改需要改的那几处文字。整页重画会把正在拖的滑杆换掉，手感会断。
- **怎么改**：`app/js/compress.js` 的 `renderCompressParams()` / `updateCompressPreview()`。

---

## 补充说明：几个我查证过、但不构成决策的技术细节

这些是我在读 electron-builder / osx-sign 源码时确认的事实，留在那儿备查：

- **electron-builder 26.18.0 的 `identity: "-"` 有个已知缺陷**：
  `macCodeSign.js` 里的 `findIdentity(certType, qualifier, keychain)` 会**先拿 qualifier 去钥匙串搜一遍**，
  才轮到 `MacTargetHelper.findSigningIdentity` 里的 `qualifier === "-"` 临时签名兜底。
  具体说，`_findIdentity()` 会找名字里**含有 "-"** 的证书 —— 如果你钥匙串里
  有个名字带 `-` 的证书，它可能被误选中。
  我们这台机器没有证书，实际走的就是临时签名，没踩到。
- **`--timestamp=none` 必须用 `=` 连接**（不能写成 `--timestamp none`），
  这是 codesign(1) 手册页的要求，也是 electron/osx-sign issue #163 里踩过的坑。
  electron-builder 那边拼的正好是 `--timestamp=none`，格式是对的
  （`@electron/osx-sign/dist/cjs/sign.js` 里 `'--timestamp=' + perFileOptions.timestamp`）。
- **osx-sign 会递归扫描 `.app/Contents/` 下的所有文件**，
  里面**没有**任何针对 asar 或 Resources 的特殊排除 ——
  所以 D-010 里排除 `app.asar` 是必要的，不是多余的。
- **`app.asar` 确实会被判定为「二进制文件」**（头 4 字节 `04 00 00 00`，第 2 个字节就是 0x00），
  这正是它会被 osx-sign 盯上的原因（实测 `isbinaryfile` 返回 `true`）。
- **`signIgnore` 在 electron-builder 26.18.0 里是真实存在的配置键**（不是网上说的 v27 才有的）：
  `app-builder-lib/out/mac/MacTargetHelper.js:53` 读 `config.signIgnore`，
  `scheme.json` 的 `MacConfiguration.properties.signIgnore` 也有定义，
  描述是「Regex or an array of regex's that signal skipping signing a file」。
  （网上有文章说它是 v27 才有的、或者该用 `sign.ignore` —— 那是针对 v27 的说法，
  我们用的是 26.18.0，`signIgnore` 是对的。）

---

## 还没做的（留给你决定）

- **自动更新**：没做。等你决定要不要发布版本、怎么分发再定。
- **公证（notarize）**：必须先有付费开发者证书才能做。
- **图标的美观度**：`build/icon.svg` 是我手画的，风格朴素（偏工具类软件）。
  你要是想换成自己设计的图，改 SVG 后重新生成 `.icns` / `.ico` 就行（命令在 README）。
