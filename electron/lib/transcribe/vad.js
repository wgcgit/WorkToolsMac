import fs from 'node:fs'
import path from 'node:path'
import { MODELS_DIR } from '../../config.js'
import { getSherpa, sherpaVadConfig } from './asr.js'

/**
 * Silero VAD：按静音切段，单段不超过 maxSegmentSec。
 * 用 sherpa-onnx 自带的 Vad（原生实现，不需要额外的 onnxruntime 依赖）。
 *
 * 注意：VAD 必须分块喂（每 512 个采样 ≈ 32ms），一次灌整段只会检出尾部一小段。
 */

export function vadModelPath() {
  return path.join(MODELS_DIR, 'silero_vad.onnx')
}

export function vadModelReady() {
  return fs.existsSync(vadModelPath())
}

const WINDOW = 512 // 16k 下的 32ms

/**
 * 把一整段采样切成语音段。
 * 每次调用都新建 VAD 实例：它内部有状态，跨任务复用会串味。
 * @returns {Promise<Array<{startMs:number, endMs:number, samples:Float32Array}>>}
 */
export async function segmentByVad(samples, sampleRate = 16000, opts = {}) {
  if (!vadModelReady()) {
    throw new Error(
      `缺少 Silero VAD 模型：${vadModelPath()}。请先运行 npm run fetch:models 下载本地识别模型。`
    )
  }

  const api = await getSherpa()
  const detector = new api.Vad(
    sherpaVadConfig(vadModelPath(), {
      threshold: opts.threshold ?? 0.5,
      minSilenceDuration: (opts.minSilenceMs ?? 500) / 1000,
      maxSpeechDuration: opts.maxSegmentSec ?? 30
    }),
    10
  )

  const segments = []
  for (let i = 0; i < samples.length; i += WINDOW) {
    detector.acceptWaveform(samples.subarray(i, Math.min(i + WINDOW, samples.length)))
    while (!detector.isEmpty()) {
      const seg = detector.front(false)
      segments.push({
        startMs: (seg.start / sampleRate) * 1000,
        endMs: ((seg.start + seg.samples.length) / sampleRate) * 1000,
        samples: seg.samples
      })
      detector.pop()
    }
  }
  detector.flush()
  while (!detector.isEmpty()) {
    const seg = detector.front(false)
    segments.push({
      startMs: (seg.start / sampleRate) * 1000,
      endMs: ((seg.start + seg.samples.length) / sampleRate) * 1000,
      samples: seg.samples
    })
    detector.pop()
  }
  return segments
}
