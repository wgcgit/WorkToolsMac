import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { runTranscribe } from '../../electron/lib/transcribe/pipeline.js'
import { ffmpegPath } from '../../electron/lib/ffmpeg.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'speech-zh.wav')

// 下面这些用例要走真的 ffmpeg 去解 wav。
// ffmpeg 是二进制，不进 git（.gitignore 里 vendor/），所以刚 clone 下来时还没有 ——
// 这时候跳过并说清楚原因，而不是让 5 个用例集体报「spawn ffmpeg ENOENT」，
// 看不出到底是缺东西还是代码坏了。
let FFMPEG_OK = false
let FFMPEG_WHY = ''
try {
  const bin = ffmpegPath()
  FFMPEG_OK = Boolean(bin) && fs.existsSync(bin)
  if (!FFMPEG_OK) FFMPEG_WHY = '找不到 ffmpeg'
} catch (err) {
  FFMPEG_OK = false
  FFMPEG_WHY = err.message
}

const SKIP = FFMPEG_OK ? false : `需要 ffmpeg（${FFMPEG_WHY}）。先跑：npm run fetch:ffmpeg`

/** 假的识别引擎：直接把预定文本吐出来 */
function fakeEngine(texts) {
  let i = 0
  return {
    name: 'fake',
    async transcribe() {
      const t = texts[Math.min(i, texts.length - 1)]
      i += 1
      return t
    }
  }
}

/** 假的分段器：整段当一段 */
async function oneSegment(samples) {
  return [{ startMs: 0, endMs: 0, samples }]
}

test('流水线：识别 → 合并 → 写出 txt', { skip: SKIP }, async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-pipe-'))
  const result = await runTranscribe({
    src: FIXTURE,
    settings: { normalizeNumbers: true, terms: [], vad: {} },
    outputDir: outDir,
    engine: fakeEngine(['今天下午三点我们开会讨论项目进度']),
    segmenter: oneSegment
  })

  assert.equal(result.noSpeech, false)
  assert.ok(result.outputPath.endsWith('.txt'))
  assert.ok(fs.existsSync(result.outputPath))
  assert.match(result.text, /三点|3点/)
  assert.match(result.text, /项目进度/)
})

test('流水线：数字规范化默认开启', { skip: SKIP }, async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-pipe-'))
  const result = await runTranscribe({
    src: FIXTURE,
    settings: { normalizeNumbers: true, terms: [], vad: {} },
    outputDir: outDir,
    engine: fakeEngine(['一共一百二十个文件']),
    segmenter: oneSegment
  })
  assert.match(result.text, /120/)
})

test('流水线：术语表里疑似写错的词会被标出来', { skip: SKIP }, async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-pipe-'))
  const result = await runTranscribe({
    src: FIXTURE,
    settings: { normalizeNumbers: true, terms: [{ correct: '张伟', aliases: [] }], vad: {} },
    outputDir: outDir,
    engine: fakeEngine(['今天章伟来开会']),
    segmenter: oneSegment
  })
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0].text, '章伟')
  assert.equal(result.issues[0].suggestion, '张伟')
})

test('流水线：没有语音时返回 noSpeech 且不写文件', { skip: SKIP }, async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-pipe-'))
  const result = await runTranscribe({
    src: FIXTURE,
    settings: { normalizeNumbers: true, terms: [], vad: {} },
    outputDir: outDir,
    engine: fakeEngine(['']),
    segmenter: async () => []
  })
  assert.equal(result.noSpeech, true)
  assert.equal(result.outputPath, '')
  assert.equal(fs.readdirSync(outDir).length, 0)
})

test('流水线：识别失败的段会被记下来', { skip: SKIP }, async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-pipe-'))
  const result = await runTranscribe({
    src: FIXTURE,
    settings: { normalizeNumbers: true, terms: [], vad: {} },
    outputDir: outDir,
    engine: {
      async transcribe() {
        throw new Error('模型炸了')
      }
    },
    segmenter: oneSegment
  })
  assert.match(result.text, /未识别/)
})
