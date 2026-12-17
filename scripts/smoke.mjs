#!/usr/bin/env node
/**
 * 端到端自检：不启 Electron，直接跑后端流水线。
 *   node scripts/smoke.mjs <媒体文件>
 *
 * 覆盖：ffmpeg 探测 → 抽音轨 → VAD 分段 → 识别 → 合并 → 规范化 → 写 txt
 */

import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { probe, convertToMp3 } from '../electron/lib/ffmpeg.js'
import { runTranscribe } from '../electron/lib/transcribe/pipeline.js'
import { senseVoiceReady, senseVoiceModelPath } from '../electron/lib/transcribe/asr.js'
import { vadModelReady, vadModelPath } from '../electron/lib/transcribe/vad.js'

const src = process.argv[2]
if (!src) {
  console.error('用法：node scripts/smoke.mjs <媒体文件>')
  process.exit(1)
}

console.log('— 环境检查 —')
console.log('识别模型：', senseVoiceReady() ? '✓' : '✗', senseVoiceModelPath())
console.log('VAD 模型：', vadModelReady() ? '✓' : '✗', vadModelPath())

console.log('\n— 探测 —')
const info = await probe(src)
console.log(`时长 ${info.duration.toFixed(2)}s，音频 ${info.hasAudio}，视频 ${info.hasVideo}，大小 ${info.size}`)

console.log('\n— 转 mp3 —')
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-smoke-'))
const mp3 = path.join(outDir, 'out.mp3')
await convertToMp3({ src, out: mp3, quality: 'standard', duration: info.duration })
console.log(`✓ ${mp3}（${fs.statSync(mp3).size} 字节）`)

console.log('\n— 文案提取 —')
const result = await runTranscribe({
  src,
  settings: { normalizeNumbers: true, terms: [], vad: {} },
  outputDir: outDir,
  setProgress: (p, stage) => {
    if (stage) process.stdout.write(`  ${stage} ${(p * 100).toFixed(0)}%\n`)
  }
})
console.log('\n结果：')
console.log('  段数：', result.segments)
console.log('  无语音：', result.noSpeech)
console.log('  输出：', result.outputPath)
console.log('  文稿：\n' + (result.text || '（空）'))
