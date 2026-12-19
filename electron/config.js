import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/**
 * 配置与设置存放位置：
 *   设置/术语表 → Electron userData（macOS 上是 ~/Library/Application Support/办公常用工具）
 *   识别模型    → ~/.worktools/models（跟 npm run fetch:models 的默认位置一致）
 *
 * 可用环境变量覆盖：
 *   WORKTOOLS_HOME        设置文件所在目录
 *   WORKTOOLS_MODELS_DIR  模型目录
 */

function electronUserData() {
  // 只有真的跑在 Electron 里才去拿 userData；
  // 普通 node 下 require('electron') 会触发下载二进制，必须挡住
  if (!process.versions.electron) {
    return path.join(os.homedir(), '.worktools', 'app')
  }
  try {
    const req = require('electron')
    const app = req?.app
    if (app?.getPath) return app.getPath('userData')
  } catch {
    /* 拿不到就走兜底 */
  }
  return path.join(os.homedir(), '.worktools', 'app')
}

export const APP_DIR = process.env.WORKTOOLS_HOME || electronUserData()
export const MODELS_DIR =
  process.env.WORKTOOLS_MODELS_DIR || path.join(os.homedir(), '.worktools', 'models')
export const SETTINGS_FILE = path.join(APP_DIR, 'settings.json')

const DEFAULTS = {
  outputDir: '',          // 空 = 与源文件同目录
  compressOutputDir: '',  // 视频压缩的输出目录，空 = 与源视频同目录（与 outputDir 分开，免得互相干扰）
  quality: 'standard',    // standard | high
  normalizeNumbers: true, // 数字规范化默认开启
  terms: [],              // 术语表：[{ correct: '张伟', aliases: [] }]
  vad: {
    threshold: 0.5,
    minSilenceMs: 500,    // 静音多久算一个停顿
    maxSegmentSec: 30,   // 单段最长
    overlapSec: 0.4      // 相邻段重叠
  }
}

let cache = null

export function loadSettings() {
  if (cache) return cache
  let stored = {}
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      stored = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
    }
  } catch {
    stored = {}
  }
  cache = {
    ...DEFAULTS,
    ...stored,
    vad: { ...DEFAULTS.vad, ...(stored.vad || {}) }
  }
  return cache
}

export function saveSettings(patch) {
  const next = {
    ...loadSettings(),
    ...patch,
    vad: { ...loadSettings().vad, ...(patch.vad || {}) }
  }
  fs.mkdirSync(APP_DIR, { recursive: true })
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8')
  cache = next
  return next
}

export function ensureDirs() {
  fs.mkdirSync(APP_DIR, { recursive: true })
  fs.mkdirSync(MODELS_DIR, { recursive: true })
}
