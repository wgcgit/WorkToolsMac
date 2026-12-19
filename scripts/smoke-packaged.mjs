#!/usr/bin/env node
/**
 * 打包产物自检：跑「已经打包好的」应用，而不是源码目录。
 *
 *   node scripts/smoke-packaged.mjs
 *
 * 为什么要有这个：
 *   playwright 的 e2e 跑的是源码目录（npm start），很多只在「打包之后」才出现的问题它测不到：
 *     · app.asar 的完整性校验对不上（Electron 拒绝启动）
 *     · 原生模块没被正确解包到 app.asar.unpacked（require 不到 .node）
 *     · ffmpeg 没被带进 Resources/bin
 *     · 打包后 preload 桥接没生效
 *
 *   这个脚本把打包产物真的启动起来，用 CDP 连上去，在渲染进程里做检查。
 *
 * 用法：
 *   npm run pack:dir          # 先打包
 *   npm run smoke:packaged
 */

import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { execFileSync, spawn } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const require = createRequire(import.meta.url)

let failures = 0
const ok = (msg) => console.log(`  \x1b[32m✓\x1b[0m ${msg}`)
const bad = (msg) => {
  failures++
  console.log(`  \x1b[31m✗\x1b[0m ${msg}`)
}
const step = (msg) => console.log(`\n\x1b[1;36m==> ${msg}\x1b[0m`)

/* ---------- 1. 找打包产物 ---------- */
step('找打包产物')

function findPackaged() {
  const platformGuess =
    process.platform === 'win32'
      ? 'win-unpacked'
      : process.platform === 'darwin'
        ? 'mac'
        : 'linux-unpacked'
  const preferred = path.join(ROOT, 'release', platformGuess)
  if (fs.existsSync(preferred)) return preferred

  const releaseDir = path.join(ROOT, 'release')
  if (!fs.existsSync(releaseDir)) return null
  for (const name of fs.readdirSync(releaseDir)) {
    const p = path.join(releaseDir, name)
    if (!fs.statSync(p).isDirectory()) continue
    if (name.endsWith('-unpacked')) return p
    if (name === 'mac') {
      const inner = path.join(p, '办公常用工具.app')
      if (fs.existsSync(inner)) return inner
    }
  }
  return null
}

const packaged = findPackaged()
if (!packaged) {
  console.error('\n没找到打包产物。先跑一次：npm run pack:dir')
  process.exit(1)
}
ok(`打包产物：${path.relative(ROOT, packaged)}`)

/* ---------- 2. 目录结构 ---------- */
step('目录结构')

const isMac = packaged.endsWith('.app')
const resources = isMac
  ? path.join(packaged, 'Contents', 'Resources')
  : path.join(packaged, 'resources')
const asarPath = path.join(resources, 'app.asar')

fs.existsSync(asarPath) ? ok('app.asar 在位') : bad('找不到 app.asar')

const unpacked = path.join(resources, 'app.asar.unpacked')
if (fs.existsSync(unpacked)) {
  const nm = path.join(unpacked, 'node_modules')
  const sherpa = fs.existsSync(nm)
    ? fs.readdirSync(nm).filter((e) => e.startsWith('sherpa-onnx'))
    : []
  ok(`app.asar.unpacked 里解出了：${sherpa.join(', ') || '（无）'}`)
  if (!sherpa.length) bad('没有解包任何 sherpa-onnx 原生模块')
} else {
  bad('没有 app.asar.unpacked —— 原生模块可能没解出来')
}

/* ---------- 3. ffmpeg ---------- */
step('ffmpeg')

const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const bundledFfmpeg = path.join(resources, 'bin', ffmpegName)
if (fs.existsSync(bundledFfmpeg)) {
  ok(`Resources/bin/${ffmpegName} 在位`)
  try {
    const v = execFileSync(bundledFfmpeg, ['-version'], { encoding: 'utf8' })
    ok(`能执行：${v.split('\n')[0].trim()}`)
  } catch (e) {
    bad(`执行失败：${e.message}`)
  }
} else {
  bad(`Resources/bin/${ffmpegName} 没打进去`)
}

/* ---------- 4. 真的把打包产物跑起来 ---------- */
step('启动打包产物')

const exeName = isMac ? 'Contents/MacOS/办公常用工具' : '办公常用工具.exe'
const launcher = path.join(packaged, exeName)
if (!fs.existsSync(launcher)) {
  bad(`找不到可执行文件：${launcher}`)
} else {
  ok(`可执行文件在位`)
}

const PORT = 9333 + (process.pid % 500)
const child = spawn(launcher, [`--remote-debugging-port=${PORT}`], {
  cwd: ROOT,
  stdio: 'pipe',
  detached: false
})

let appLog = ''
child.stdout?.on('data', (d) => (appLog += d.toString()))
child.stderr?.on('data', (d) => (appLog += d.toString()))

const cleanup = () => {
  try {
    child.kill()
  } catch {
    /* 已经退了 */
  }
}
process.on('exit', cleanup)

/** 等 CDP 端口起来 */
async function waitForCdp(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (res.ok) return await res.json()
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  return null
}

const version = await waitForCdp()
if (!version) {
  bad('打包产物没启动起来（CDP 端口没开）')
  const tail = appLog.slice(-1200)
  if (tail) console.log(`\n  应用输出：\n${tail.split('\n').map((l) => '    ' + l).join('\n')}`)
  console.log('')
  if (failures) {
    console.log(`\x1b[31m${failures} 项没过\x1b[0m`)
    process.exit(1)
  }
  process.exit(0)
}

// 能连上 CDP 就说明 Electron 把 app.asar 加载起来了
// （asar 完整性校验不过的话 Electron 根本起不来）
ok(`打包产物已启动：${version['Product'] || version.Browser}`)

try {
  const { chromium } = require('@playwright/test')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const ctx = browser.contexts()[0]
  let page = ctx.pages()[0]
  if (!page) page = await ctx.waitForEvent('page', { timeout: 15000 })
  await page.waitForLoadState('domcontentloaded')

  const home = await page.title()
  home ? ok(`渲染进程加载完成，标题「${home}」`) : bad('页面标题是空的')

  const bridge = await page.evaluate(() => ({
    hasWt: typeof window.wt === 'object' && window.wt !== null,
    keys: window.wt ? Object.keys(window.wt).slice(0, 40) : []
  }))
  bridge.hasWt ? ok(`preload 桥接可用（window.wt 有 ${bridge.keys.length} 个方法）`) : bad('preload 桥接不可用')

  // 主进程里 ffmpeg / 模型状态能不能拿到（走打包后的路径解析）
  const backend = await page.evaluate(async () => {
    const out = {}
    try {
      const m = await window.wt.getModels()
      out.models = { allReady: m.allReady, count: (m.files || []).length, dir: m.modelsDir }
    } catch (e) {
      out.modelsErr = e.message
    }
    return out
  })
  if (backend.modelsErr) {
    bad(`主进程 getModels 报错：${backend.modelsErr}`)
  } else {
    ok(`主进程通：模型目录 ${backend.models.dir}`)
    ok(`模型状态：已就绪 ${backend.models.allReady}，共 ${backend.models.count} 个`)
  }

  // 首页的工具入口
  const cards = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.tool-card h3')).map((h) => h.textContent.trim())
  )
  ok(`首页工具入口：${cards.join(' / ')}`)
  if (
    !cards.includes('视频压缩') ||
    !cards.includes('视频转音频') ||
    !cards.includes('音视频文案提取')
  ) {
    bad('首页缺少这三个工具入口')
  }

  /* ---------- 5. 真跑一遍两个新工具的完整流水线 ---------- */
  // 这一步最关键：它验证的是「打包之后的产物能不能真的干活」，
  // 包括 ffmpeg 能不能从 Resources/bin 找到、sherpa 原生模块能不能从
  // app.asar.unpacked 加载、模型能不能读 —— 这些在源码模式下全都测不出来。
  const fixture = path.join(ROOT, 'tests', 'fixtures', 'speech-zh.wav')
  if (!fs.existsSync(fixture)) {
    bad(`找不到测试素材：${fixture}`)
  } else {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-pkgmedia-'))
    const src = path.join(workDir, 'speech.wav')
    fs.copyFileSync(fixture, src)

    const pipeline = await page.evaluate(async (srcPath) => {
      const out = {}

      const waitJob = (id) =>
        new Promise((resolve, reject) => {
          const off = window.wt.onJob((j) => {
            if (j.id !== id) return
            if (j.status === 'done') {
              off()
              resolve(j)
            } else if (j.status === 'error') {
              off()
              reject(new Error(j.error || '任务失败'))
            }
          })
          setTimeout(() => {
            off()
            reject(new Error('任务超时'))
          }, 180000)
        })

      try {
        const info = await window.wt.probe(srcPath)
        out.duration = info.duration
        out.hasAudio = info.hasAudio
      } catch (e) {
        out.probeErr = e.message
      }

      // 视频转音频
      try {
        const job = await window.wt.startConvert({ path: srcPath, quality: 'standard' })
        const done = await waitJob(job.id)
        out.convert = { status: done.status, path: done.result?.outputPath, size: done.result?.size }
      } catch (e) {
        out.convertErr = e.message
      }

      // 音视频文案提取
      try {
        const job = await window.wt.startTranscribe({ path: srcPath })
        const done = await waitJob(job.id)
        out.transcribe = {
          status: done.status,
          segments: done.result?.segments,
          text: (done.result?.text || '').trim().slice(0, 40),
          path: done.result?.outputPath
        }
      } catch (e) {
        out.transcribeErr = e.message
      }

      return out
    }, src)

    if (pipeline.probeErr) bad(`探测媒体文件失败：${pipeline.probeErr}`)
    else ok(`媒体探测正常：${pipeline.duration?.toFixed?.(2)}s，有音轨=${pipeline.hasAudio}`)

    if (pipeline.convertErr) {
      bad(`打包后的「视频转音频」跑失败：${pipeline.convertErr}`)
    } else if (pipeline.convert?.status !== 'done') {
      bad(`打包后的「视频转音频」状态异常：${pipeline.convert?.status}`)
    } else {
      const exists = pipeline.convert.path && fs.existsSync(pipeline.convert.path)
      exists
        ? ok(`「视频转音频」产出 mp3：${pipeline.convert.size} 字节`)
        : bad(`「视频转音频」说完成了但文件不存在：${pipeline.convert.path}`)
    }

    if (pipeline.transcribeErr) {
      bad(`打包后的「音视频文案提取」跑失败：${pipeline.transcribeErr}`)
    } else if (pipeline.transcribe?.status !== 'done') {
      bad(`打包后的「音视频文案提取」状态异常：${pipeline.transcribe?.status}`)
    } else if (!pipeline.transcribe.text) {
      bad('打包后的「音视频文案提取」跑完了但没识别出文字')
    } else {
      const exists = pipeline.transcribe.path && fs.existsSync(pipeline.transcribe.path)
      exists
        ? ok(`「音视频文案提取」识别出文字：「${pipeline.transcribe.text}…」`)
        : bad(`「音视频文案提取」说完成了但文件不存在：${pipeline.transcribe.path}`)
    }

    fs.rmSync(workDir, { recursive: true, force: true })
  }

  /* ---------- 6. 视频压缩：共享规则在 asar 里能不能正常加载 ---------- */
  // 这一步专门验「共享换算规则」（shared/compress.js）在打包之后还能不能用：
  // 主进程要 import 它，渲染层要用 ES 模块 import 它，两边都走 asar 里的文件。
  const ffmpegBin = path.join(ROOT, 'release', 'win-unpacked', 'resources', 'bin', 'ffmpeg.exe')
  const ffmpegBinMac = path.join(ROOT, 'release', 'mac', '办公常用工具.app', 'Contents', 'Resources', 'bin', 'ffmpeg')
  const bin = fs.existsSync(ffmpegBin) ? ffmpegBin : ffmpegBinMac
  if (!fs.existsSync(bin)) {
    bad(`找不到打包出来的 ffmpeg：${ffmpegBin}`)
  } else {
    const videoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-pkgvideo-'))
    const video = path.join(videoDir, 'clip.mp4')
    try {
      execFileSync(bin, [
        '-hide_banner', '-y',
        '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=3',
        '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
        '-t', '3',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-b:v', '2000k',
        '-c:a', 'aac', '-b:a', '128k',
        '-shortest', video
      ])
    } catch (e) {
      bad(`造测试视频失败：${e.message}`)
    }

    if (fs.existsSync(video)) {
      const compress = await page.evaluate(async (srcPath) => {
        const out = {}
        // 渲染层的共享规则：ES 模块 import 走的是 asar 里的 shared/compress.js
        out.rulesLoaded = Boolean(window.CompressRules)
        out.planOk = false
        try {
          const plan = window.CompressRules.deriveCompressPlan(
            { videoWidth: 640, videoHeight: 360, displayWidth: 640, displayHeight: 360,
              videoBitrateKbps: 2000, audioBitrateKbps: 128, hasAudio: true, duration: 3 },
            320, 0, false
          )
          out.planOk = plan.outW === 320 && plan.outH === 180
        } catch (e) {
          out.planErr = e.message
        }

        const waitJob = (id) =>
          new Promise((resolve, reject) => {
            const off = window.wt.onJob((j) => {
              if (j.id !== id) return
              if (j.status === 'done') { off(); resolve(j) }
              else if (j.status === 'error') { off(); reject(new Error(j.error || '任务失败')) }
            })
            setTimeout(() => { off(); reject(new Error('任务超时')) }, 180000)
          })

        try {
          const job = await window.wt.startCompress({ path: srcPath, width: 320, bitrateKBps: 400 })
          const done = await waitJob(job.id)
          out.compress = {
            status: done.status,
            path: done.result?.outputPath,
            size: done.result?.size,
            width: done.result?.width,
            height: done.result?.height,
            hasThumb: Boolean(done.result?.thumbDataUrl)
          }
        } catch (e) {
          out.compressErr = e.message
        }
        return out
      }, video)

      if (!compress.rulesLoaded) bad('打包后渲染层没加载到共享换算规则（window.CompressRules）')
      else if (!compress.planOk) bad(`打包后共享换算规则算错了：${compress.planErr || '分辨率不对'}`)
      else ok('打包后共享换算规则正常（主进程与渲染层共用同一份）')

      if (compress.compressErr) {
        bad(`打包后的「视频压缩」跑失败：${compress.compressErr}`)
      } else if (compress.compress?.status !== 'done') {
        bad(`打包后的「视频压缩」状态异常：${compress.compress?.status}`)
      } else {
        const exists = compress.compress.path && fs.existsSync(compress.compress.path)
        if (!exists) {
          bad(`「视频压缩」说完成了但文件不存在：${compress.compress.path}`)
        } else if (compress.compress.width !== 320) {
          bad(`「视频压缩」产物的分辨率不对：${compress.compress.width}×${compress.compress.height}`)
        } else {
          ok(`「视频压缩」产出 mp4：${compress.compress.size} 字节，${compress.compress.width}×${compress.compress.height}，预览图=${compress.compress.hasThumb}`)
        }
      }

      fs.rmSync(videoDir, { recursive: true, force: true })
    }
  }

  await browser.close()
} catch (e) {
  bad(`通过 CDP 检查失败：${e.message}`)
}

cleanup()
await new Promise((r) => setTimeout(r, 500))

/* ---------- 汇总 ---------- */
console.log('')
if (failures) {
  console.log(`\x1b[31m${failures} 项没过\x1b[0m`)
  process.exit(1)
}
console.log('\x1b[32m打包产物自检全部通过\x1b[0m')
