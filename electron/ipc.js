import { ipcMain, dialog, shell, app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { ensureDirs, loadSettings, saveSettings } from './config.js'
import { probe, convertToMp3, estimateSize, QUALITY_PRESETS, compressVideo, extractThumb } from './lib/ffmpeg.js'
import { uniqueOutputPath, compressOutputPath, taskTempDir, rmDirSafe } from './lib/paths.js'
import { enqueue, getJob, listJobs, cancelJob, subscribe, currentJob } from './lib/jobs.js'
import { modelsStatus, downloadModels } from './lib/models.js'
import {
  kbpsToKBps,
  kbPerSecToKbps,
  clampVideoBitrateKBps,
  deriveCompressPlan
} from '../shared/compress.js'

const MEDIA_EXTENSIONS = [
  'mp4', 'mov', 'mkv', 'avi', 'mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg', 'wma'
]

/** 视频压缩专用的扩展名白名单（另外两个工具的入参范围不因它变宽） */
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v']

/** 扩展名初筛，最终以 ffmpeg 能否解析为准 */
export function extAllowed(filePath) {
  if (!filePath) return false
  const ext = path.extname(filePath).slice(1).toLowerCase()
  return MEDIA_EXTENSIONS.includes(ext)
}

/** 视频压缩的扩展名白名单 */
export function extAllowedVideo(filePath) {
  if (!filePath) return false
  const ext = path.extname(filePath).slice(1).toLowerCase()
  return VIDEO_EXTENSIONS.includes(ext)
}

/** 主进程 → 渲染进程的任务状态推送 */
let pushJob = () => {}

export function registerIpc({ getWindow }) {
  ensureDirs()

  pushJob = (job) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send('job:update', job)
  }
  subscribe(pushJob)

  // ---- 运行环境 ----
  ipcMain.handle('env:info', () => ({
    platform: process.platform,
    // 桌面版永远有原生对话框
    picker: true,
    version: app.getVersion()
  }))

  // ---- 文件对话框（macOS 原生 NSOpenPanel）----
  ipcMain.handle('fs:pick-files', async (_event, payload = {}) => {
    const win = getWindow()
    // kind: 'video' 时只列视频文件（视频压缩用）
    const videoOnly = payload.kind === 'video'
    const result = await dialog.showOpenDialog(win, {
      title: payload.title || '选择要处理的媒体文件',
      buttonLabel: '选择',
      properties: ['openFile'],
      filters: videoOnly
        ? [
            { name: '视频文件', extensions: VIDEO_EXTENSIONS },
            { name: '所有文件', extensions: ['*'] }
          ]
        : [
            { name: '媒体文件', extensions: MEDIA_EXTENSIONS },
            { name: '所有文件', extensions: ['*'] }
          ]
    })
    if (result.canceled || !result.filePaths.length) return { paths: [] }
    return {
      paths: result.filePaths.map((p) => {
        let size = 0
        try {
          size = fs.statSync(p).size
        } catch {
          /* ignore */
        }
        return { path: p, name: path.basename(p), size }
      })
    }
  })

  ipcMain.handle('fs:pick-dir', async (_event, payload = {}) => {
    const win = getWindow()
    const result = await dialog.showOpenDialog(win, {
      title: payload.title || '选择输出目录',
      buttonLabel: '选择',
      defaultPath: payload.defaultPath || app.getPath('desktop'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths.length) return { path: '' }
    return { path: result.filePaths[0] }
  })

  // 在访达中定位文件
  ipcMain.handle('fs:reveal', async (_event, target) => {
    if (!target) return { ok: false }
    try {
      shell.showItemInFolder(target)
      return { ok: true }
    } catch {
      return { ok: false }
    }
  })

  ipcMain.handle('fs:open', async (_event, target) => {
    if (!target) return { ok: false }
    const err = await shell.openPath(target)
    return { ok: !err, error: err || '' }
  })

  // ---- 媒体探测 ----
  ipcMain.handle('media:probe', async (_event, filePath) => {
    if (!filePath) throw new Error('缺少文件路径')
    // probe 只读元信息，所以视频压缩的扩展名也放行；任务入参另有各自的白名单
    if (!extAllowed(filePath) && !extAllowedVideo(filePath)) {
      throw new Error('不支持的文件格式')
    }
    return probe(filePath)
  })

  // ---- 任务 ----
  ipcMain.handle('jobs:list', () => ({ jobs: listJobs(), current: currentJob() }))

  ipcMain.handle('jobs:get', (_event, id) => {
    const job = getJob(id)
    if (!job) throw new Error('任务不存在')
    return job
  })

  ipcMain.handle('jobs:cancel', (_event, id) => ({ ok: cancelJob(id) }))

  ipcMain.handle('jobs:save-text', (_event, { id, text } = {}) => {
    const job = getJob(id)
    if (!job) throw new Error('任务不存在')
    if (!job.result?.outputPath) throw new Error('这个任务没有可写回的文稿')
    if (typeof text !== 'string') throw new Error('缺少文稿内容')
    fs.writeFileSync(job.result.outputPath, text, 'utf8')
    return { ok: true, outputPath: job.result.outputPath }
  })

  // 视频转音频
  ipcMain.handle('jobs:convert', async (_event, payload = {}) => {
    const { path: src, quality, outputDir } = payload
    if (!src) throw new Error('缺少文件路径')
    if (!extAllowed(src)) throw new Error('不支持的文件格式')

    const settings = loadSettings()
    const effectiveQuality = QUALITY_PRESETS[quality]
      ? quality
      : QUALITY_PRESETS[settings.quality]
        ? settings.quality
        : 'standard'
    const preset = QUALITY_PRESETS[effectiveQuality]
    const targetDir = outputDir || settings.outputDir || ''

    let meta = null
    return enqueue({
      type: 'convert',
      app: 'video-to-audio',
      validate: async ({ update }) => {
        const info = await probe(src)
        if (!info.hasAudio) {
          const err = new Error('这个文件里没有音频，换一个带音轨的文件')
          err.code = 'NO_AUDIO'
          throw err
        }
        meta = {
          name: info.name,
          duration: info.duration,
          estimatedSize: estimateSize(info.duration, preset.bitrate),
          hasAudio: true
        }
        update({ meta })
      },
      run: async ({ signal, setProgress }) => {
        const tempDir = taskTempDir('convert-' + Date.now())
        const tempOut = path.join(tempDir, 'out.mp3')
        try {
          await convertToMp3({
            src,
            out: tempOut,
            quality: effectiveQuality,
            duration: meta?.duration || 0,
            signal,
            onProgress: (p) => setProgress(p, '转码中')
          })
          // 原子落盘：先写临时目录再搬到目标位置，避免半成品
          const finalOut = targetDir
            ? uniqueOutputPath(path.join(targetDir, `${path.basename(src, path.extname(src))}.mp3`), '.mp3')
            : uniqueOutputPath(src, '.mp3')
          fs.mkdirSync(path.dirname(finalOut), { recursive: true })
          fs.renameSync(tempOut, finalOut)
          return {
            outputPath: finalOut,
            outputName: path.basename(finalOut),
            size: fs.statSync(finalOut).size,
            estimatedSize: meta?.estimatedSize || 0
          }
        } finally {
          rmDirSafe(tempDir)
        }
      }
    })
  })

  // 视频压缩
  ipcMain.handle('jobs:compress', async (_event, payload = {}) => {
    const { path: src, width, bitrateKBps, outputDir } = payload
    if (!src) throw new Error('缺少文件路径')
    if (!extAllowedVideo(src)) throw new Error('不支持的文件格式')

    const settings = loadSettings()
    // 视频压缩单开一个输出目录设置，不跟另外两个工具互相干扰
    const targetDir = outputDir || settings.compressOutputDir || ''

    let meta = null
    return enqueue({
      type: 'compress',
      app: 'video-compress',
      validate: async ({ update }) => {
        const info = await probe(src)
        if (!info.hasVideo) {
          const err = new Error('这个文件里没有视频轨，换一个带画面的文件')
          err.code = 'NO_VIDEO'
          throw err
        }
        meta = { info }
        update({ meta: { name: info.name, duration: info.duration, size: info.size } })
      },
      run: async ({ signal, setProgress, setMessage }) => {
        const info = meta?.info
        if (!info) throw new Error('文件无法解析，可能已损坏或受保护')

        // 分辨率与码率都用 shared/compress.js 那份规则算 —— 渲染层显示的预估
        // 和这里真正编码的参数必须是同一个值，否则界面会骗人。
        // 渲染层传的是「意图」（宽度、码率），这里再按规格落成生效值。
        const displayW = info.displayWidth || info.videoWidth
        const displayH = info.displayHeight || info.videoHeight
        const wantWidth = Number.isFinite(Number(width)) && Number(width) > 0 ? Number(width) : displayW
        const wantKBps = Number.isFinite(Number(bitrateKBps)) && Number(bitrateKBps) > 0
          ? Number(bitrateKBps)
          : 0
        const plan = deriveCompressPlan(info, wantWidth, wantKBps, wantKBps > 0)
        const outW = plan.outW
        const outH = plan.outH
        const sourceKBps = plan.sourceKBps

        // 码率：界面单位是 KB/s，ffmpeg 用 kbps
        const videoKbps = kbPerSecToKbps(plan.effKBps)
        const audioKbps = plan.audioKbps

        // 落盘位置：默认与源视频同目录，产物名 <原名>_压缩.mp4
        const finalOut = compressOutputPath(src, targetDir)

        const tempDir = taskTempDir('compress-' + Date.now())
        const tempOut = path.join(tempDir, 'out.mp4')
        try {
          setMessage('压缩中')
          await compressVideo({
            src,
            out: tempOut,
            width: outW,
            height: outH,
            videoKbps,
            audioKbps,
            hasAudio: info.hasAudio,
            videoStreamIndex: info.videoStreamIndex,
            audioStreamIndex: info.audioStreamIndex,
            duration: info.duration || 0,
            signal,
            onProgress: (p) => setProgress(p, '压缩中')
          })

          // 原子落盘：临时目录 → 目标位置
          fs.mkdirSync(path.dirname(finalOut), { recursive: true })
          try {
            fs.renameSync(tempOut, finalOut)
          } catch (err) {
            // 临时目录在系统盘、源在移动硬盘时跨卷 rename 会抛 EXDEV，退回拷贝
            if (err.code !== 'EXDEV') throw err
            try {
              fs.copyFileSync(tempOut, finalOut)
            } catch (copyErr) {
              // 别在用户目录里留半截文件
              try { fs.rmSync(finalOut, { force: true }) } catch { /* ignore */ }
              throw copyErr
            }
          }

          // 结果一律取产物实测值，不回显请求参数
          let size = 0
          try { size = fs.statSync(finalOut).size } catch { size = 0 }
          let outInfo = null
          try { outInfo = await probe(finalOut) } catch { outInfo = null }

          // 预览图从最终产物抽（临时文件马上会被删），失败不算压缩失败
          const thumbPath = path.join(tempDir, 'thumb.jpg')
          const thumbOk = await extractThumb({
            src: finalOut,
            out: thumbPath,
            at: info.duration >= 1 ? 1 : 0
          })
          let thumbDataUrl = ''
          if (thumbOk) {
            try {
              thumbDataUrl = `data:image/jpeg;base64,${fs.readFileSync(thumbPath).toString('base64')}`
            } catch {
              thumbDataUrl = ''
            }
          }
          if (!thumbOk) setMessage('压缩完成，但没能截出预览图')

          return {
            outputPath: finalOut,
            outputName: path.basename(finalOut),
            size,
            width: outInfo?.videoWidth || outW,
            height: outInfo?.videoHeight || outH,
            bitrateKBps: outInfo?.videoBitrateKbps
              ? kbpsToKBps(outInfo.videoBitrateKbps)
              : clampVideoBitrateKBps(wantKBps),
            duration: outInfo?.duration || info.duration || 0,
            thumbDataUrl,
            source: {
              width: displayW,
              height: displayH,
              bitrateKBps: sourceKBps,
              size: info.size || 0,
              duration: info.duration || 0
            }
          }
        } finally {
          rmDirSafe(tempDir)
        }
      }
    })
  })

  // 音视频文案提取
  ipcMain.handle('jobs:transcribe', async (_event, payload = {}) => {
    const { path: src, outputDir } = payload
    if (!src) throw new Error('缺少文件路径')
    if (!extAllowed(src)) throw new Error('不支持的文件格式')
    const settings = loadSettings()

    return enqueue({
      type: 'transcribe',
      app: 'audio-to-text',
      validate: async ({ update }) => {
        const info = await probe(src)
        if (!info.hasAudio) {
          const err = new Error('这个文件里没有音频，换一个带音轨的文件')
          err.code = 'NO_AUDIO'
          throw err
        }
        update({ meta: { name: info.name, duration: info.duration } })
      },
      run: async (ctx) => {
        const { runTranscribe } = await import('./lib/transcribe/pipeline.js')
        return runTranscribe({
          src,
          settings,
          outputDir: outputDir || settings.outputDir || '',
          ...ctx
        })
      }
    })
  })

  // ---- 本地模型（打包后用户没法跑 npm 脚本，模型要在应用内下）----
  ipcMain.handle('models:status', () => modelsStatus())

  ipcMain.handle('models:download', async (_event) => {
    const win = getWindow()
    return downloadModels((progress) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('models:progress', progress)
      }
    })
  })

  // ---- 设置与术语表 ----
  ipcMain.handle('settings:get', () => loadSettings())

  ipcMain.handle('settings:save', (_event, patch = {}) => {
    const allowed = ['outputDir', 'compressOutputDir', 'quality', 'normalizeNumbers', 'terms', 'vad']
    const clean = {}
    for (const key of allowed) {
      if (key in patch) clean[key] = patch[key]
    }
    return saveSettings(clean)
  })

  ipcMain.handle('terms:get', () => ({ terms: loadSettings().terms || [] }))

  ipcMain.handle('terms:save', (_event, terms = []) => {
    const cleaned = (Array.isArray(terms) ? terms : [])
      .filter((t) => t && typeof t.correct === 'string' && t.correct.trim())
      .map((t) => ({
        correct: t.correct.trim(),
        aliases: Array.isArray(t.aliases) ? t.aliases.filter(Boolean) : []
      }))
    const next = saveSettings({ terms: cleaned })
    return { terms: next.terms }
  })
}
