import fs from 'node:fs'
import path from 'node:path'
import { extractWav, probe } from '../../lib/ffmpeg.js'
import { readWav } from './wav.js'
import { segmentByVad } from './vad.js'
import { mergeSegments } from './merge.js'
import { normalizeText } from './normalize.js'
import { findTermIssues } from './terms.js'
import { uniqueOutputPath, taskTempDir, rmDirSafe } from '../../lib/paths.js'
import { getEngine } from './asr.js'

/**
 * 文案提取流水线：
 * 校验 → 统一转码（16k 单声道 WAV）→ VAD 分段 → 逐段识别 → 合并 → 后处理 → 输出
 *
 * engine / segmenter 可以注入，方便单测里替换掉重活。
 */
export async function runTranscribe({
  src,
  settings,
  outputDir = '',
  signal,
  setProgress = () => {},
  setMessage = () => {},
  engine: injectedEngine = null,
  segmenter: injectedSegmenter = null
}) {
  const tempDir = taskTempDir('transcribe-' + Date.now())
  try {
    const info = await probe(src)

    // 1) 统一转码：抽 16k 单声道 PCM WAV，不经 mp3 中转
    setProgress(0.02, '抽取音轨')
    const wavPath = path.join(tempDir, 'audio.wav')
    await extractWav({
      src,
      out: wavPath,
      duration: info.duration,
      signal,
      onProgress: (p) => setProgress(Math.min(0.2, p * 0.2), '抽取音轨')
    })

    // 2) 读采样
    setProgress(0.22, '读取音频')
    const { samples, sampleRate } = readWav(wavPath)

    // 3) VAD 分段
    setProgress(0.25, '切分语音段')
    const engine = injectedEngine || (await getEngine())
    const segmenter = injectedSegmenter || segmentByVad
    const segments = await segmenter(samples, sampleRate, settings.vad || {})
    if (!segments.length) {
      setProgress(1, '完成')
      return { noSpeech: true, outputPath: '', outputName: '', text: '', issues: [], segments: 0 }
    }

    // 4) 逐段识别（单段失败自动重试 2 次，仍失败跳过并在文末标注）
    const texts = []
    const failedSegments = []
    for (let i = 0; i < segments.length; i += 1) {
      if (signal?.aborted) throw abortError()
      const chunk = segments[i].samples
      let text = ''
      let ok = false
      for (let attempt = 0; attempt < 3 && !ok; attempt += 1) {
        try {
          text = await engine.transcribe(chunk, sampleRate)
          ok = true
        } catch {
          if (attempt === 2) {
            failedSegments.push(i + 1)
            text = ''
          }
        }
      }
      texts.push(text)
      setProgress(0.25 + (0.65 * (i + 1)) / segments.length, `识别中 ${i + 1}/${segments.length}`)
    }

    // 5) 合并（靠文本，不靠时间轴）
    setProgress(0.92, '合并文稿')
    let merged = mergeSegments(texts)

    if (failedSegments.length) {
      merged += `\n\n（第 ${failedSegments.join('、')} 段未识别）`
    }

    // 6) 后处理（数字规范化默认开启，语气词保留）
    const finalText = normalizeText(merged, { enabled: settings.normalizeNumbers !== false })

    if (!finalText.trim()) {
      setProgress(1, '完成')
      return { noSpeech: true, outputPath: '', outputName: '', text: '', issues: [], segments: segments.length }
    }

    // 7) 输出：默认与源文件同目录
    setProgress(0.96, '写出文稿')
    const base = path.basename(src, path.extname(src))
    const outPath = outputDir
      ? uniqueOutputPath(path.join(outputDir, `${base}.txt`), '.txt')
      : uniqueOutputPath(src, '.txt')
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, finalText, 'utf8')

    const issues = findTermIssues(finalText, settings.terms || [])
    setProgress(1, '完成')
    return {
      outputPath: outPath,
      outputName: path.basename(outPath),
      text: finalText,
      issues,
      segments: segments.length,
      noSpeech: false
    }
  } finally {
    rmDirSafe(tempDir)
  }
}

function abortError() {
  const err = new Error('已取消')
  err.code = 'ABORTED'
  return err
}
