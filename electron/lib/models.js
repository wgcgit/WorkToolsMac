import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { MODELS_DIR } from '../config.js'

/**
 * 识别模型的下载与状态管理。
 *
 * 打包成 macOS 应用之后，用户手里只有一个 .app，没有源码树，
 * 跑不了 `npm run fetch:models`。所以模型下载必须能在应用内完成。
 *
 * 模型放在 ~/.worktools/models（可用 WORKTOOLS_MODELS_DIR 覆盖）：
 *   sense-voice/model.onnx   SenseVoice-Small int8
 *   sense-voice/tokens.txt   词表
 *   silero_vad.onnx          Silero VAD v5
 */

const ENDPOINT = process.env.HF_ENDPOINT || 'https://hf-mirror.com'

const SENSE_VOICE_REPO =
  'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
const VAD_REPO = 'csukuangfj/vad'

export const MODEL_FILES = [
  {
    id: 'asr',
    label: '语音识别模型（SenseVoice）',
    repo: SENSE_VOICE_REPO,
    file: 'model.int8.onnx',
    dest: path.join('sense-voice', 'model.onnx'),
    size: 239233841
  },
  {
    id: 'tokens',
    label: '识别词表',
    repo: SENSE_VOICE_REPO,
    file: 'tokens.txt',
    dest: path.join('sense-voice', 'tokens.txt'),
    size: 315894
  },
  {
    id: 'vad',
    label: '语音分段模型（Silero VAD）',
    repo: VAD_REPO,
    file: 'silero_vad_v5.onnx',
    dest: 'silero_vad.onnx',
    size: 2313101
  }
]

function targetPath(dest) {
  return path.join(MODELS_DIR, dest)
}

function fileState(item) {
  const p = targetPath(item.dest)
  let size = 0
  let ready = false
  try {
    const st = fs.statSync(p)
    size = st.size
    // 低于预期的一半算没下完
    ready = size > Math.max(1024, Math.floor((item.size || 0) * 0.5))
  } catch {
    /* 没下过 */
  }
  return {
    id: item.id,
    label: item.label,
    file: item.file,
    size,
    expected: item.size || 0,
    ready,
    path: p
  }
}

/** 当前模型状态：每个文件是否就绪 + 总进度 */
export function modelsStatus() {
  const files = MODEL_FILES.map(fileState)
  const ready = files.filter((f) => f.ready).length
  const totalBytes = files.reduce((sum, f) => sum + (f.ready ? f.size : 0), 0)
  return {
    modelsDir: MODELS_DIR,
    files,
    ready,
    total: files.length,
    allReady: ready === files.length,
    downloadedBytes: totalBytes
  }
}

export function modelsReady() {
  return modelsStatus().allReady
}

async function downloadOne(item, onProgress) {
  const target = targetPath(item.dest)
  const state = fileState(item)
  if (state.ready) return { skipped: true }

  const url = `${ENDPOINT}/${item.repo}/resolve/main/${item.file}`
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`下载失败 ${res.status} ${res.statusText}`)

  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.part`
  let got = 0
  await pipeline(
    Readable.fromWeb(res.body),
    async function* (source) {
      for await (const chunk of source) {
        got += chunk.length
        onProgress?.({ id: item.id, got, total: state.expected || 0 })
        yield chunk
      }
    },
    fs.createWriteStream(tmp)
  )
  fs.renameSync(tmp, target)
  return { skipped: false }
}

/**
 * 下载所有缺失的模型。
 * onProgress 收到 { id, got, total }，用于界面上的进度条。
 */
export async function downloadModels(onProgress) {
  const results = []
  for (const item of MODEL_FILES) {
    const before = fileState(item)
    onProgress?.({ id: item.id, got: 0, total: before.expected || 0, phase: 'start' })
    try {
      const r = await downloadOne(item, (p) => onProgress?.({ ...p, phase: 'download' }))
      results.push({ id: item.id, ok: true, skipped: r.skipped })
    } catch (err) {
      results.push({ id: item.id, ok: false, error: err.message })
      // 一个失败就整体失败，避免装了个半套模型
      throw new Error(`${item.label} 下载失败：${err.message}`)
    }
    onProgress?.({ id: item.id, got: 1, total: 1, phase: 'done' })
  }
  return { results, status: modelsStatus() }
}
