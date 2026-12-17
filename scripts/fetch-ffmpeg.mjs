#!/usr/bin/env node
/**
 * 下载 ffmpeg 二进制。
 *
 * 为什么自己下，不用 ffmpeg-static 的自动安装：
 *   ffmpeg-static 的 postinstall 从 GitHub Releases 拉，国内经常卡到超时。
 *   超时之后 npm 会把这个 optionalDependency 整个删掉 —— 打包照样「成功」，
 *   但打出来的应用里没有 ffmpeg，用户一点「视频转音频」就报错，很难查。
 *
 *   所以这里下到项目自己的 vendor/ 目录：
 *     - 不在 node_modules 里，npm 不会删它
 *     - 打包配置从 vendor/ 取，源文件不在时构建会明确报错而不是静默跳过
 *
 * 用法：node scripts/fetch-ffmpeg.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { FFMPEG_MIRRORS } from './mirrors.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const RELEASE = 'b6.1.1'
// 下载源按优先级排，第一个失败自动试下一个（详见 scripts/mirrors.mjs）
const MIRRORS = FFMPEG_MIRRORS.map((base) => `${base}/${RELEASE}`)

function targetName() {
  const platform = process.platform
  const arch = process.arch
  if (platform === 'darwin') return arch === 'arm64' ? 'ffmpeg-darwin-arm64' : 'ffmpeg-darwin-x64'
  if (platform === 'linux') return arch === 'arm64' ? 'ffmpeg-linux-arm64' : 'ffmpeg-linux-x64'
  if (platform === 'win32') return arch === 'arm64' ? 'ffmpeg-win32-arm64' : 'ffmpeg-win32-x64'
  throw new Error(`暂不支持的平台：${platform}/${arch}`)
}

export function destPath() {
  const dir = path.join(ROOT, 'vendor')
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  return path.join(dir, name)
}

async function download(base) {
  const name = targetName()
  const url = `${base}/${name}.gz`
  process.stdout.write(`↓ ${url}\n`)
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  const total = Number(res.headers.get('content-length') || 0)
  const tmp = `${destPath()}.part`
  fs.mkdirSync(path.dirname(destPath()), { recursive: true })
  let got = 0
  let last = 0
  await pipeline(
    Readable.fromWeb(res.body),
    createGunzip(),
    async function* (source) {
      for await (const chunk of source) {
        got += chunk.length
        const now = Date.now()
        if (now - last > 1000) {
          last = now
          const pct = total ? ` ${Math.round((got / total) * 100)}%` : ''
          process.stdout.write(`\r  ${(got / 1024 / 1024).toFixed(1)} MB${pct}   `)
        }
        yield chunk
      }
    },
    fs.createWriteStream(tmp)
  )
  process.stdout.write('\r')
  fs.renameSync(tmp, destPath())
  try {
    fs.chmodSync(destPath(), 0o755)
  } catch {
    /* Windows 上没有执行位 */
  }
  return destPath()
}

async function main() {
  const dest = destPath()
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1024 * 1024) {
    console.log(`✓ 已存在，跳过：${dest}`)
    return
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  let lastErr = null
  for (const base of MIRRORS) {
    try {
      const out = await download(base)
      console.log(`✓ 完成：${out}`)
      return
    } catch (err) {
      lastErr = err
      console.warn(`  失败：${err.message}`)
    }
  }
  throw lastErr || new Error('所有下载源都失败了')
}

main().catch((err) => {
  console.error(`\n✗ ${err.message}`)
  console.error('  也可以自己装一个 ffmpeg 放到 PATH 上，程序会自动用它。')
  process.exit(1)
})
