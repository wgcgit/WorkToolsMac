import { ipcMain, dialog, shell, app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { ensureDirs, loadSettings, saveSettings } from './config.js'
import { probe, convertToMp3, estimateSize, QUALITY_PRESETS } from './lib/ffmpeg.js'
import { uniqueOutputPath, taskTempDir, rmDirSafe } from './lib/paths.js'
import { enqueue, getJob, listJobs, cancelJob, subscribe, currentJob } from './lib/jobs.js'
import { modelsStatus, downloadModels } from './lib/models.js'

const MEDIA_EXTENSIONS = [
  'mp4', 'mov', 'mkv', 'avi', 'mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg', 'wma'
]

/** 扩展名初筛，最终以 ffmpeg 能否解析为准 */
export function extAllowed(filePath) {
  if (!filePath) return false
  const ext = path.extname(filePath).slice(1).toLowerCase()
  return MEDIA_EXTENSIONS.includes(ext)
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
    const result = await dialog.showOpenDialog(win, {
      title: payload.title || '选择要处理的媒体文件',
      buttonLabel: '选择',
      properties: ['openFile'],
      filters: [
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
    if (!extAllowed(filePath)) throw new Error('不支持的文件格式')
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
    const allowed = ['outputDir', 'quality', 'normalizeNumbers', 'terms', 'vad']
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
