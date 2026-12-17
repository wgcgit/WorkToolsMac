/**
 * 国内镜像配置。
 *
 * 为什么不在 .npmrc 里配？
 *   .npmrc 里写 `electron_mirror=...` 这种 npm 自己不认识的配置项，
 *   npm 11 每次都会打印警告：
 *     npm warn Unknown project config "electron_mirror".
 *     This will stop working in the next major version of npm.
 *   也就是说这套写法在 npm 12 就会失效，属于定时炸弹。
 *
 *   而 @electron/get 和 electron-builder 认的都是**环境变量**
 *   （ELECTRON_MIRROR / ELECTRON_BUILDER_BINARIES_MIRROR），
 *   环境变量不存在版本问题，永远有效。
 *
 *   实测（npm 11.9.0）：.npmrc 里的键确实会变成 npm_config_xxx 环境变量传下去，
 *   但 package.json 的 "config" 段**不会**传到依赖的 postinstall 里去，所以只能走环境变量这条路。
 *
 * 用法：
 *   import { MIRRORS, withMirrors } from './mirrors.mjs'
 *   withMirrors(process.env)   // 返回一份注入了镜像的环境变量
 *
 * 也可以当命令行跑：
 *   node scripts/mirrors.mjs                 # 打印当前镜像设置
 *   eval "$(node scripts/mirrors.mjs --print-shell)"   # 导出成 shell 语句
 */

import { pathToFileURL } from 'node:url'

export const MIRRORS = {
  // @electron/get 读这个：下载 Electron 本体
  ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/',
  // electron-builder 读这个：下载它自己的构建工具（app-builder、icons 工具集等）
  ELECTRON_BUILDER_BINARIES_MIRROR: 'https://npmmirror.com/mirrors/electron-builder-binaries/',
  // 下载 huggingface 上的模型（识别语音用）
  HF_ENDPOINT: 'https://hf-mirror.com',
}

/**
 * ffmpeg 的下载源（按优先级排，第一个失败就试下一个）。
 *
 * ffmpeg 我们自己下（见 scripts/fetch-ffmpeg.mjs），
 * 不走 ffmpeg-static 的 postinstall —— 那个从 GitHub 拉会超时，
 * 超时后 npm 会把这个 optionalDependency 整个删掉，
 * 打包照样「成功」但应用里没有 ffmpeg。
 */
export const FFMPEG_MIRRORS = [
  'https://cdn.npmmirror.com/binaries/ffmpeg-static',
  'https://github.com/eugeneware/ffmpeg-static/releases/download',
]

/**
 * 返回一份注入了镜像设置的环境变量。
 * 已经设置过的不会被覆盖 —— 方便临时切回官方源排查问题。
 */
export function withMirrors(baseEnv = process.env) {
  const env = { ...baseEnv }
  for (const [key, value] of Object.entries(MIRRORS)) {
    if (!env[key]) env[key] = value
  }
  return env
}

/** 把镜像设置打到控制台，让人一眼看到当前走的是哪个源。 */
export function printMirrors(env = withMirrors()) {
  for (const key of Object.keys(MIRRORS)) {
    const inherited = process.env[key]
    console.log(`  ${key} = ${env[key]}${inherited ? '（沿用你已有的设置）' : ''}`)
  }
}

/**
 * 当作命令行直接跑时，输出可以 `eval` 的 shell 导出语句。
 *
 *   eval "$(node scripts/mirrors.mjs --print-shell)"
 *
 * 这样 setup-mac.sh 就不用把镜像地址再抄一遍了。
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--print-shell')) {
    const env = withMirrors()
    for (const key of Object.keys(MIRRORS)) {
      console.log(`export ${key}="${env[key]}"`)
    }
  } else {
    console.log('镜像：')
    printMirrors()
  }
}
