import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { displayDimensions, MAX_AUDIO_BITRATE_KBPS } from '../../shared/compress.js'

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
 * 解析 ffmpeg 的 stderr，抽出各条流的信息。
 *
 * 为什么要按「流块」解析：ffmpeg 打印的分辨率、码率常常落在折行的续行上
 * （编码名越长越容易折），单行正则看不见它们。流块 = 从 `Stream #` 到下一个
 * `Stream #`（或文末）之间的全部文本。
 *
 * @param {string} stderr ffmpeg -i 的输出
 * @returns {{containerBitrateKbps: number, video: object|null, audio: object|null}}
 */
export function parseStreams(stderr) {
  const text = String(stderr || '')
  const header = text.split('Stream #')[0] || ''

  // 容器总码率（含音频），作为流码率缺失时的兜底
  const totalMatch = header.match(/bitrate:\s*(\d+)\s*kb\/s/i)
  const containerBitrateKbps = totalMatch ? Number(totalMatch[1]) : 0

  const blocks = []
  const blockRe = /Stream #(\d+):(\d+)([^\n]*)\n?([\s\S]*?)(?=Stream #|$)/g
  let m
  while ((m = blockRe.exec(text)) !== null) {
    blocks.push({
      index: Number(m[2]),
      body: `${m[3]}\n${m[4]}`
    })
  }

  const videoBlocks = blocks.filter((b) => /Video:/.test(b.body))
  const audioBlocks = blocks.filter((b) => /Audio:/.test(b.body))

  // 封面图也是视频流，但标记是「(attached pic)」（带空格，下划线形式 ffmpeg 从不输出）
  const realVideo = videoBlocks.find((b) => !/attached pic/.test(b.body))
  const audio = audioBlocks[0] || null

  let video = null
  if (realVideo) {
    const body = realVideo.body
    const sizeMatch = body.match(/(\d{2,5})x(\d{2,5})/)
    const codecMatch = body.match(/Video:\s*([a-zA-Z0-9_]+)/)
    // 像素格式：锚在分辨率前面，且括号可有可无（AVI 的像素格式没有括号）
    const pixMatch = body.match(/,\s*([a-z0-9]{4,12})(?:\([^)]*\))?,\s*\d+x\d+/)
    const rotMatch = body.match(/displaymatrix: rotation of (-?[\d.]+) degrees/i)
    // 码率取分辨率之后的第一个 kb/s（分辨率之前的那条是容器总码率）
    let bitrateKbps = 0
    if (sizeMatch) {
      const after = body.slice(sizeMatch.index + sizeMatch[0].length)
      const br = after.match(/(\d+)\s*kb\/s/i)
      if (br) bitrateKbps = Number(br[1])
    }
    let rotation = 0
    if (rotMatch) {
      rotation = Math.abs(Math.round(Number(rotMatch[1]))) % 360
    }
    video = {
      streamIndex: realVideo.index,
      width: sizeMatch ? Number(sizeMatch[1]) : 0,
      height: sizeMatch ? Number(sizeMatch[2]) : 0,
      bitrateKbps,
      codec: codecMatch ? codecMatch[1] : '',
      pixFmt: pixMatch ? pixMatch[1] : '',
      rotation
    }
  }

  let audioInfo = null
  if (audio) {
    const br = audio.body.match(/(\d+)\s*kb\/s/i)
    audioInfo = {
      streamIndex: audio.index,
      bitrateKbps: br ? Number(br[1]) : 0
    }
  }

  return { containerBitrateKbps, video, audio: audioInfo }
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
  const sampleRateMatch = stderr.match(/Stream #\d+:\d+.*?: Audio:.*?(\d{4,6})\s*Hz/)
  const channelsMatch = stderr.match(/Stream #\d+:\d*.*?: Audio:.*?Hz,\s*([a-zA-Z0-9.]+)/)

  // 流信息按「流块」解析（分辨率/码率常在折行的续行上，单行正则看不见）
  const streams = parseStreams(stderr)
  const video = streams.video
  const audioStream = streams.audio

  let size = 0
  try {
    size = fs.statSync(filePath).size
  } catch {
    size = 0
  }
  if (!durationMatch && !audioMatch && !audioStream) {
    throw new Error('文件无法解析，可能已损坏或受保护')
  }
  // 显示方向的宽高（竖拍手机：编码 1920×1080、显示 1080×1920）
  const display = video
    ? displayDimensions(video.width, video.height, video.rotation)
    : { width: 0, height: 0 }
  return {
    path: filePath,
    name: path.basename(filePath),
    duration: Number.isFinite(duration) ? duration : 0,
    size,
    format: (stderr.match(/Input #0, ([^,]+),/) || [])[1] || '',
    hasAudio: Boolean(audioStream) || Boolean(audioMatch),
    hasVideo: Boolean(video),
    audioCodec: audioMatch ? audioMatch[1] : '',
    sampleRate: sampleRateMatch ? Number(sampleRateMatch[1]) : 0,
    channels: channelsMatch ? channelsMatch[1] : '',
    // —— 视频压缩用到的字段 ——
    videoWidth: video ? video.width : 0,
    videoHeight: video ? video.height : 0,
    displayWidth: display.width,
    displayHeight: display.height,
    videoBitrateKbps: video?.bitrateKbps || streams.containerBitrateKbps || 0,
    audioBitrateKbps: audioStream?.bitrateKbps || 0,
    videoCodec: video?.codec || '',
    videoPixFmt: video?.pixFmt || '',
    videoStreamIndex: video ? video.streamIndex : -1,
    audioStreamIndex: audioStream ? audioStream.streamIndex : -1,
    rotation: video?.rotation || 0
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

/**
 * 拼出压缩视频的 ffmpeg 参数（单独导出，方便单测）。
 *
 * 码率都是 **ffmpeg 的 kbps**（不是界面上的 KB/s），换算在 shared/compress.js 里做。
 */
export function buildCompressArgs({
  src,
  out,
  width,
  height,
  videoKbps,
  audioKbps = 0,
  hasAudio = false,
  videoStreamIndex = 0,
  audioStreamIndex = -1
}) {
  const mapArgs = ['-map', `0:${videoStreamIndex}`]
  if (hasAudio && audioStreamIndex >= 0) mapArgs.push('-map', `0:${audioStreamIndex}?`)

  // 命令里绝不能出现 `-b:a 0k`：ffmpeg 会把 0 当成「不指定码率」，
  // 退化成编码器默认码率，行为不可控。兜底 128 kbps。
  const audioRate = Number(audioKbps) > 0 ? Math.round(audioKbps) : MAX_AUDIO_BITRATE_KBPS

  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i', src,
    ...mapArgs,
    '-sn', '-dn',
    '-vf', `scale=${width}:${height},setsar=1`,
    '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-b:v', `${videoKbps}k`,
    '-maxrate', `${videoKbps}k`,
    '-bufsize', `${videoKbps * 2}k`,
    ...(hasAudio ? ['-c:a', 'aac', '-b:a', `${audioRate}k`] : ['-an']),
    '-movflags', '+faststart',
    '-progress', 'pipe:1',
    '-nostats',
    out
  ]
}

/**
 * 压缩视频：重编码成 mp4（H.264 + AAC）。
 *
 * 参数里的码率都是 **ffmpeg 的 kbps**（不是界面上的 KB/s），
 * 换算在 shared/compress.js 里做。
 */
export async function compressVideo({
  src,
  out,
  width,
  height,
  videoKbps,
  audioKbps = 0,
  hasAudio = false,
  videoStreamIndex = 0,
  audioStreamIndex = -1,
  duration = 0,
  onProgress,
  signal
}) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const args = buildCompressArgs({
    src,
    out,
    width,
    height,
    videoKbps,
    audioKbps,
    hasAudio,
    videoStreamIndex,
    audioStreamIndex
  })
  try {
    await run(ffmpegPath(), args, {
      signal,
      onStdout: makeProgressParser(onProgress, duration)
    })
  } catch (err) {
    // 把 ffmpeg 的机器话换成用户能懂的一句，原始日志留在 stderr 里
    const e = new Error('压缩失败，这个视频处理不下来，换一个试试')
    e.code = 'COMPRESS_FAILED'
    e.stderr = err.stderr || ''
    throw e
  }
  if (onProgress) onProgress(1)
  return { out }
}

/**
 * 抽一帧存成 jpg（结果页的截图）。
 * 失败不算压缩任务失败 —— 调用方自己决定怎么降级。
 */
export async function extractThumb({ src, out, at = 1 }) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-ss', String(at),
    '-i', src,
    '-frames:v', '1',
    // min(640,iw)：只缩不放。小尺寸的产物被硬拉到 640 宽就糊了。
    '-vf', 'scale=min(640\\,iw):-2',
    '-update', '1',
    out
  ]
  try {
    await run(ffmpegPath(), args, { allowNonZero: true })
  } catch {
    return false
  }
  try {
    return fs.statSync(out).size > 0
  } catch {
    return false
  }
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
