import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

let FFMPEG = null

/**
 * ffmpeg 可执行文件路径（macOS 优先）：
 *   1) 环境变量 FFMPEG_PATH
 *   2) 打包进 app 的 Resources/bin/ffmpeg（electron-builder extraResources）
 *   3) 项目里的 vendor/ffmpeg（npm run fetch:ffmpeg 下载到这）
 *   4) node_modules/ffmpeg-static（开发态；如果 npm 把这个可选依赖删了就跳过）
 *   5) 系统 PATH 上的 ffmpeg（brew install ffmpeg 的用户）
 */
export function ffmpegPath() {
  if (FFMPEG) return FFMPEG
  if (process.env.FFMPEG_PATH) {
    FFMPEG = process.env.FFMPEG_PATH
    return FFMPEG
  }

  // 打包态：Resources/bin/ffmpeg（Windows 上是 ffmpeg.exe）
  try {
    const resDir = path.join(process.resourcesPath || '', 'bin')
    const names = process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg']
    for (const name of names) {
      const candidate = path.join(resDir, name)
      if (fs.existsSync(candidate)) {
        FFMPEG = candidate
        return FFMPEG
      }
    }
  } catch {
    /* 不是打包态，继续找 */
  }

  // 开发态：项目根目录下的 vendor/ffmpeg
  try {
    const vendorDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor')
    const names = process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg']
    for (const name of names) {
      const candidate = path.join(vendorDir, name)
      if (fs.existsSync(candidate)) {
        FFMPEG = candidate
        return FFMPEG
      }
    }
  } catch {
    /* 找不到就往下走 */
  }

  try {
    const p = require('ffmpeg-static')
    const resolved = p?.default || p
    if (resolved && fs.existsSync(resolved)) {
      FFMPEG = resolved
      return FFMPEG
    }
  } catch {
    /* 没装 ffmpeg-static，落到系统 PATH */
  }

  FFMPEG = 'ffmpeg'
  return FFMPEG
}

/** 跑一个子进程，收集 stdout/stderr，支持中途 abort */
export function run(bin, args, { onStdout, signal, cwd, allowNonZero = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, windowsHide: true })
    let stdout = ''
    let stderr = ''
    let settled = false

    const onAbort = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        /* ignore */
      }
    }
    if (signal) {
      if (signal.aborted) {
        onAbort()
      } else {
        signal.addEventListener('abort', onAbort, { once: true })
      }
    }

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d) => {
      stdout += d
      if (onStdout) onStdout(d)
    })
    child.stderr.on('data', (d) => {
      stderr += d
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      if (signal) signal.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      if (signal) signal.removeEventListener('abort', onAbort)
      if (code === 0 || allowNonZero) resolve({ stdout, stderr, code })
      else {
        const err = new Error(`${path.basename(bin)} 退出码 ${code}`)
        err.stderr = stderr
        err.stdout = stdout
        reject(err)
      }
    })
  })
}

/**
 * 探测媒体信息。
 * 用 ffmpeg 自己读（不额外依赖 ffprobe），解析 Duration 与流信息。
 */
export async function probe(filePath) {
  const { stderr } = await run(ffmpegPath(), ['-hide_banner', '-i', filePath], { allowNonZero: true })
  if (/Invalid data found|moov atom not found|Invalid argument|does not contain any stream/i.test(stderr)) {
    throw new Error('文件无法解析，可能已损坏或受保护')
  }
  const durationMatch = stderr.match(/Duration:\s*(\d+):(\d\d):(\d\d(?:\.\d+)?)/)
  const duration = durationMatch
    ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
    : 0
  const audioMatch = stderr.match(/Stream #\d+:\d+.*?: Audio:\s*([a-zA-Z0-9_]+)/)
  const videoMatch = stderr.match(/Stream #\d+:\d+.*?: Video:\s*([a-zA-Z0-9_]+)/)
  const sampleRateMatch = stderr.match(/Stream #\d+:\d+.*?: Audio:.*?(\d{4,6})\s*Hz/)
  const channelsMatch = stderr.match(/Stream #\d+:\d*.*?: Audio:.*?Hz,\s*([a-zA-Z0-9.]+)/)
  let size = 0
  try {
    size = fs.statSync(filePath).size
  } catch {
    size = 0
  }
  if (!durationMatch && !audioMatch) {
    throw new Error('文件无法解析，可能已损坏或受保护')
  }
  return {
    path: filePath,
    name: path.basename(filePath),
    duration: Number.isFinite(duration) ? duration : 0,
    size,
    format: (stderr.match(/Input #0, ([^,]+),/) || [])[1] || '',
    hasAudio: Boolean(audioMatch),
    hasVideo: Boolean(videoMatch),
    audioCodec: audioMatch ? audioMatch[1] : '',
    sampleRate: sampleRateMatch ? Number(sampleRateMatch[1]) : 0,
    channels: channelsMatch ? channelsMatch[1] : ''
  }
}

/** 音质档位 */
export const QUALITY_PRESETS = {
  standard: { label: '标准', sampleRate: 16000, channels: 1, bitrate: '64k' },
  high: { label: '高音质', sampleRate: 44100, channels: 2, bitrate: '192k' }
}

/** 估算输出体积（字节）：码率 × 时长 / 8 */
export function estimateSize(durationSec, bitrate) {
  const kbps = parseInt(String(bitrate).replace(/k$/i, ''), 10)
  if (!kbps || !durationSec) return 0
  return Math.round((kbps * 1000 * durationSec) / 8)
}

/** 从 -progress 输出里解析进度百分比（单调递增，不回退） */
function makeProgressParser(onProgress, duration, scale = 1) {
  let buf = ''
  let last = 0
  return (chunk) => {
    buf += chunk
    const lines = buf.split('\n')
    buf = lines.pop() || ''
    for (const line of lines) {
      const idx = line.indexOf('=')
      if (idx < 0) continue
      const key = line.slice(0, idx).trim()
      const value = line.slice(idx + 1).trim()
      // ffmpeg 的 out_time_us 与 out_time_ms 单位都是微秒
      if ((key === 'out_time_us' || key === 'out_time_ms') && duration > 0) {
        const sec = Number(value) / 1_000_000
        if (Number.isFinite(sec) && onProgress) {
          const pct = Math.min(1, (sec / duration) * scale)
          if (pct > last) {
            last = pct
            onProgress(pct)
          }
        }
      }
    }
  }
}

/**
 * 转 mp3。进度由 -progress pipe:1 上报的 out_time 换算成百分比。
 */
export async function convertToMp3({ src, out, quality = 'standard', duration = 0, onProgress, signal }) {
  const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS.standard
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i', src,
    '-vn', '-sn', '-dn',
    '-c:a', 'libmp3lame',
    '-ar', String(preset.sampleRate),
    '-ac', String(preset.channels),
    '-b:a', preset.bitrate,
    '-progress', 'pipe:1',
    '-nostats',
    out
  ]
  await run(ffmpegPath(), args, {
    signal,
    onStdout: makeProgressParser(onProgress, duration)
  })
  if (onProgress) onProgress(1)
  return out
}

/** 抽音轨为 16 kHz 单声道 PCM WAV（转写链路专用，不经 mp3 中转） */
export async function extractWav({ src, out, duration = 0, onProgress, signal }) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i', src,
    '-vn', '-sn', '-dn',
    '-ac', '1',
    '-ar', '16000',
    '-c:a', 'pcm_s16le',
    '-progress', 'pipe:1',
    '-nostats',
    out
  ]
  await run(ffmpegPath(), args, {
    signal,
    onStdout: makeProgressParser(onProgress, duration)
  })
  if (onProgress) onProgress(1)
  return out
}
