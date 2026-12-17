#!/usr/bin/env bash
#
# macOS 一键安装/打包脚本。
#
#   bash scripts/setup-mac.sh          # 装依赖 + 下模型 + 打包 dmg
#   bash scripts/setup-mac.sh --run    # 只把应用跑起来（不打包）
#
# 这个脚本替你处理了几件国内网络下容易卡住的事：
#   1. Electron / electron-builder 的二进制走 npmmirror 镜像
#   2. ffmpeg 走 npmmirror 镜像（不用 ffmpeg-static 那个会超时的 postinstall）
#   3. 识别模型走 hf-mirror
#   4. 打包时用「临时签名」(ad-hoc)，否则 Apple Silicon 上应用根本起不来
#
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

# ---------- 镜像 ----------
# 镜像地址统一写在 scripts/mirrors.mjs 里，这里从那边读，避免两处各写一份、改了一处忘了另一处。
# 之所以不用 .npmrc：npm 11 会对不认识的配置项警告「下一个大版本就不认了」，到 npm 12 就失效。
# 环境变量则永远有效。
eval "$(node scripts/mirrors.mjs --print-shell)"

RUN_ONLY=0
[ "${1:-}" = "--run" ] && RUN_ONLY=1

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
ok()   { printf '\033[1;32m  ✓ %s\033[0m\n' "$1"; }
warn() { printf '\033[1;33m  ! %s\033[0m\n' "$1"; }
die()  { printf '\033[1;31m  ✗ %s\033[0m\n' "$1" >&2; exit 1; }

# ---------- 0. 检查环境 ----------
step "检查开发环境"

if ! command -v node >/dev/null 2>&1; then
  die "没找到 node。请先装 Node.js（推荐 20 或更高版本）：
       https://nodejs.org/zh-cn/download
       装完重开终端再跑本脚本。"
fi
NODE_VER="$(node -v)"
ok "Node.js $NODE_VER"

if ! command -v npm >/dev/null 2>&1; then
  die "没找到 npm，重装 Node.js 时记得勾上 npm。"
fi
ok "npm $(npm -v)"

ARCH="$(uname -m)"
case "$ARCH" in
  arm64) ok "芯片：Apple Silicon ($ARCH)" ;;
  x86_64) ok "芯片：Intel ($ARCH)" ;;
  *) warn "没见过的架构：$ARCH" ;;
esac

# ---------- 1. 装依赖 ----------
step "安装依赖"

# sherpa-onnx 的原生模块是按平台分包的（darwin-arm64 / darwin-x64 …），
# 在 Windows 上拷过来的 node_modules 里没有对应包，所以要靠它判断是否要重装。
SHERPA_PKG=""
if [ "$ARCH" = "arm64" ]; then
  SHERPA_PKG="sherpa-onnx-darwin-arm64"
else
  SHERPA_PKG="sherpa-onnx-darwin-x64"
fi

# 注意：Electron 45 起取消了 postinstall —— npm install 装完并不会下载 Electron 本体，
# 而是等到第一次用到时才下（走 @electron/get，认 ELECTRON_MIRROR 环境变量）。
# 所以这里**不能**用「有没有 node_modules/electron/dist」来判断依赖装没装好，
# 要看 sherpa 的平台包在不在。
if [ -d "node_modules/$SHERPA_PKG" ]; then
  ok "依赖已装过（$SHERPA_PKG），跳过"
else
  if [ -d node_modules ]; then
    warn "发现 node_modules 但里面没有 $SHERPA_PKG —— 多半是从 Windows 拷过来的，重新装"
    rm -rf node_modules
  fi
  npm install --no-audit --no-fund
  ok "依赖装好了"
fi

# ---------- 2. Electron 本体 ----------
step "准备 Electron 本体（约 100～200 MB）"

# Electron 45 起没有 postinstall 了，npm install 不会下载本体。
# 它改成「第一次 require('electron') 时才下载」——
# 好处是安装更快，坏处是「装完了以为好了，双击却卡住不动」。
# 这里主动把它下下来，失败能当场看到，不留到用户点图标那一刻才炸。
#
# 判断依据用 path.txt：electron/index.js 下载成功后会把可执行文件路径写进去。
if [ -f "node_modules/electron/path.txt" ]; then
  ok "Electron 已就位"
else
  node -e "require('electron')" >/dev/null 2>&1 || die "Electron 下载失败，检查网络或镜像设置"
  ok "Electron 下载好了"
fi

# ---------- 3. ffmpeg ----------
step "准备 ffmpeg"

# ffmpeg 下到项目自己的 vendor/ 目录，不依赖 npm 的可选依赖
# （ffmpeg-static 的 postinstall 从 GitHub 拉会超时，超时后 npm 会把它整个删掉，
#   打包就会静默产出一个没有 ffmpeg 的应用）
FFMPEG_BIN="$ROOT/vendor/ffmpeg"
if [ -f "$FFMPEG_BIN" ] && "$FFMPEG_BIN" -version >/dev/null 2>&1; then
  ok "ffmpeg 已就位"
else
  # 先删掉可能存在的坏文件，否则 fetch-ffmpeg.mjs 会以为已经下好了直接跳过。
  rm -f "$FFMPEG_BIN"
  node scripts/fetch-ffmpeg.mjs || die "ffmpeg 下载失败"
  "$FFMPEG_BIN" -version >/dev/null 2>&1 || die "ffmpeg 下载下来了但跑不起来，请重试"
  ok "ffmpeg 下载好了"
fi

# ---------- 4. 模型 ----------
step "准备识别模型（约 230 MB，识别语音要用）"

if [ -f "$HOME/.worktools/models/sense-voice/model.onnx" ] && \
   [ -f "$HOME/.worktools/models/silero_vad.onnx" ]; then
  ok "模型已就位"
else
  node scripts/fetch-models.mjs || die "模型下载失败"
  ok "模型下载好了"
fi

# ---------- 5. 跑起来 / 打包 ----------
if [ "$RUN_ONLY" = "1" ]; then
  step "启动应用"
  ok "应用会自己弹出来，测完关掉窗口就行"
  exec npm start
fi

step "打包 macOS 应用（dmg + zip）"
npm run pack:mac

step "完成"
ok "安装包在 release/ 目录下"
printf '\n'
ls -lh release/*.dmg release/*.zip 2>/dev/null || true
printf '\n'
cat <<'EOF'
  下一步：
    1. 双击 release/ 里的 .dmg 文件
    2. 把「办公常用工具」拖进左边「应用程序」文件夹
    3. 在「应用程序」里双击打开

  如果第一次打开提示"无法验证开发者"：
    在 app.asar.unpacked 里的原生模块需要临时签名，
    本脚本已经用 ad-hoc 方式签过了。
    万一还是被拦，试试这个命令（把名字换成你的）：
      xattr -cr "/Applications/办公常用工具.app"

EOF
