#!/usr/bin/env node
/**
 * 打包前的体检：确认该有的东西都在，再让 electron-builder 开跑。
 *
 *   node scripts/preflight.mjs [--mac|--win]
 *
 * 为什么需要它：
 *   electron-builder 遇到 extraResources 的源文件不存在时，
 *   只打一行 "file source doesn't exist" 就继续走 —— 最后打出来的应用
 *   少了 ffmpeg，用户点「视频转音频」才报错，根本查不到是打包时漏的。
 *   这个脚本把这类问题提前变成「打包直接失败」，并说清楚怎么修。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const args = process.argv.slice(2)
const target =
  args.find((a) => a === '--mac' || a === '--win') ||
  (process.platform === 'darwin' ? '--mac' : process.platform === 'win32' ? '--win' : '--dir')

const problems = []
const notes = []

function check(cond, failMsg, fixMsg) {
  if (cond) return true
  problems.push(failMsg)
  if (fixMsg) notes.push(fixMsg)
  return false
}

console.log(`\n\x1b[1;36m==> 打包前体检（${target}）\x1b[0m`)

/* ---------- 1. ffmpeg ---------- */
const isWin = process.platform === 'win32'
const ffmpegName = isWin ? 'ffmpeg.exe' : 'ffmpeg'
const ffmpegPath = path.join(ROOT, 'vendor', ffmpegName)

if (!fs.existsSync(ffmpegPath)) {
  check(
    false,
    `缺少 ffmpeg：${path.relative(ROOT, ffmpegPath)} 不存在`,
    '跑这个命令下载：npm run fetch:ffmpeg'
  )
} else {
  const size = fs.statSync(ffmpegPath).size
  if (size < 1024 * 1024) {
    check(false, `ffmpeg 文件太小（${size} 字节），应该是没下完整`, '删掉它再跑 npm run fetch:ffmpeg')
  } else {
    try {
      const v = execFileSync(ffmpegPath, ['-version'], { encoding: 'utf8', timeout: 20000 })
      console.log(`  \x1b[32m✓\x1b[0m ffmpeg 可用：${v.split('\n')[0].trim()}`)
    } catch (e) {
      check(false, `ffmpeg 跑不起来：${e.message}`, '删掉 vendor/ 下的 ffmpeg 再跑 npm run fetch:ffmpeg')
    }
  }
}

/* ---------- 2. 原生模块（识别用） ---------- */
const arch = process.arch
const sherpaPkg =
  process.platform === 'darwin'
    ? `sherpa-onnx-darwin-${arch === 'arm64' ? 'arm64' : 'x64'}`
    : process.platform === 'win32'
      ? `sherpa-onnx-win-${arch === 'arm64' ? 'arm64' : 'x64'}`
      : `sherpa-onnx-linux-${arch === 'arm64' ? 'arm64' : 'x64'}`

if (fs.existsSync(path.join(ROOT, 'node_modules', sherpaPkg))) {
  console.log(`  \x1b[32m✓\x1b[0m 原生模块就位：${sherpaPkg}`)
} else {
  check(
    false,
    `缺少原生模块 ${sherpaPkg}（语音识别要用）`,
    process.platform === 'darwin'
      ? '跑 bash scripts/setup-mac.sh，它会重装依赖'
      : '跑 npm install，让 npm 装上当前平台的原生模块'
  )
}

/* ---------- 3. 模型（不阻塞打包，但要提醒） ---------- */
const home = process.env.HOME || process.env.USERPROFILE || ''
const modelDir = path.join(home, '.worktools', 'models')
const haveModels =
  fs.existsSync(path.join(modelDir, 'sense-voice', 'model.onnx')) &&
  fs.existsSync(path.join(modelDir, 'silero_vad.onnx'))
if (haveModels) {
  console.log(`  \x1b[32m✓\x1b[0m 识别模型已就位：${modelDir}`)
} else {
  console.log(`  \x1b[33m!\x1b[0m 识别模型还没下（应用里点「下载模型」也能下，不影响打包）`)
}

/* ---------- 4. 图标 ---------- */
if (fs.existsSync(path.join(ROOT, 'build', 'icon.icns')) && fs.existsSync(path.join(ROOT, 'build', 'icon.ico'))) {
  console.log('  \x1b[32m✓\x1b[0m 应用图标在位')
} else {
  console.log('  \x1b[33m!\x1b[0m 图标文件不全（build/icon.icns / build/icon.ico）')
}

/* ---------- 结果 ---------- */
if (problems.length) {
  console.log('\n\x1b[31m打包前体检没过：\x1b[0m')
  for (const p of problems) console.log(`  \x1b[31m✗\x1b[0m ${p}`)
  if (notes.length) {
    console.log('\n  怎么修：')
    for (const n of notes) console.log(`    → ${n}`)
  }
  console.log('')
  process.exit(1)
}

console.log('\n\x1b[32m体检通过，可以打包\x1b[0m\n')
