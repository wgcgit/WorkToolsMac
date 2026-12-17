#!/usr/bin/env node
/**
 * 下载本地识别模型（离线可用，之后不再联网）：
 *   - SenseVoice-Small int8 ONNX + tokens.txt  → 语音识别
 *   - Silero VAD v5 ONNX                       → 语音分段
 *
 * 默认从 hf-mirror 拉（国内可直连）。可用环境变量覆盖：
 *   WORKTOOLS_MODELS_DIR  模型存放目录
 *   HF_ENDPOINT           镜像地址，默认 https://hf-mirror.com
 *
 * 镜像地址统一写在 scripts/mirrors.mjs 里。
 */

import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { MIRRORS } from './mirrors.mjs'

const ENDPOINT = process.env.HF_ENDPOINT || MIRRORS.HF_ENDPOINT

const SENSE_VOICE_REPO =
  'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
const VAD_REPO = 'csukuangfj/vad'

const FILES = [
  {
    repo: SENSE_VOICE_REPO,
    file: 'model.int8.onnx',
    dest: path.join('sense-voice', 'model.onnx')
  },
  {
    repo: SENSE_VOICE_REPO,
    file: 'tokens.txt',
    dest: path.join('sense-voice', 'tokens.txt')
  },
  {
    repo: VAD_REPO,
    file: 'silero_vad_v5.onnx',
    dest: 'silero_vad.onnx'
  }
]

function modelsDir() {
  if (process.env.WORKTOOLS_MODELS_DIR) {
    return path.resolve(process.env.WORKTOOLS_MODELS_DIR)
  }
  const home = process.env.HOME || process.env.USERPROFILE || '.'
  // 与 Electron 的 userData 保持一致的直觉位置
  return path.join(home, '.worktools', 'models')
}

function human(size) {
  const mb = size / 1024 / 1024
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${(size / 1024).toFixed(0)} KB`
}

async function download(repo, file, dest) {
  const url = `${ENDPOINT}/${repo}/resolve/main/${file}`
  const target = path.join(modelsDir(), dest)
  if (fs.existsSync(target) && fs.statSync(target).size > 0) {
    console.log(`✓ 已存在，跳过：${dest}（${human(fs.statSync(target).size)}）`)
    return
  }
  console.log(`↓ 下载 ${file}`)
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`下载失败 ${res.status} ${res.statusText}\n  ${url}`)
  const total = Number(res.headers.get('content-length') || 0)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.part`
  const out = fs.createWriteStream(tmp)
  let got = 0
  let lastTick = 0
  await pipeline(
    Readable.fromWeb(res.body),
    async function* (source) {
      for await (const chunk of source) {
        got += chunk.length
        const now = Date.now()
        if (now - lastTick > 1000) {
          lastTick = now
          const pct = total ? ` (${Math.round((got / total) * 100)}%)` : ''
          process.stdout.write(`\r  ${human(got)}${pct}   `)
        }
        yield chunk
      }
    },
    out
  )
  process.stdout.write('\r')
  fs.renameSync(tmp, target)
  console.log(`✓ 完成：${dest}（${human(fs.statSync(target).size)}）`)
}

async function main() {
  console.log(`模型目录：${modelsDir()}`)
  console.log(`下载源：${ENDPOINT}\n`)
  for (const item of FILES) {
    await download(item.repo, item.file, item.dest)
  }
  console.log('\n全部模型就绪，可以直接在应用里识别了。')
}

main().catch((err) => {
  console.error(`\n✗ ${err.message}`)
  process.exit(1)
})
