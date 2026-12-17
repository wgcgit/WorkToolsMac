import fs from 'node:fs'
import path from 'node:path'
import { MODELS_DIR } from '../../config.js'

/**
 * 识别引擎：本地 ONNX 模型（SenseVoice-Small int8），全程离线。
 * 用 sherpa-onnx-node 原生包（Windows / macOS / Linux 都有预编译二进制）。
 */

export const SENSE_VOICE_DIR = path.join(MODELS_DIR, 'sense-voice')

export function senseVoiceModelPath() {
  return path.join(SENSE_VOICE_DIR, 'model.onnx')
}

export function senseVoiceTokensPath() {
  return path.join(SENSE_VOICE_DIR, 'tokens.txt')
}

export function senseVoiceReady() {
  return fs.existsSync(senseVoiceModelPath()) && fs.existsSync(senseVoiceTokensPath())
}

/** 载入 sherpa-onnx-node 原生模块（懒加载，缺模型时不白加载） */
let sherpaPromise = null

export function getSherpa() {
  if (!sherpaPromise) {
    sherpaPromise = import('sherpa-onnx-node')
      .then((mod) => mod.default || mod)
      .catch(() => {
        sherpaPromise = null
        throw new Error('没有装 sherpa-onnx-node，无法在本机识别。请执行 npm install 后重试。')
      })
  }
  return sherpaPromise
}

/** VAD 配置（sherpa 的 VadConfig） */
export function sherpaVadConfig(modelPath, opts = {}) {
  return {
    sileroVad: {
      model: modelPath,
      threshold: opts.threshold ?? 0.5,
      minSilenceDuration: opts.minSilenceDuration ?? 0.5,
      minSpeechDuration: opts.minSpeechDuration ?? 0.25,
      maxSpeechDuration: opts.maxSpeechDuration ?? 30
    },
    sampleRate: 16000,
    numThreads: 1,
    provider: 'cpu',
    debug: 0
  }
}

let enginePromise = null

export function getEngine() {
  if (!enginePromise) {
    enginePromise = createEngine().catch((err) => {
      enginePromise = null
      throw err
    })
  }
  return enginePromise
}

async function createEngine() {
  if (!senseVoiceReady()) {
    throw new Error(
      `本地缺少识别模型（应放在 ${SENSE_VOICE_DIR}）。请先运行 npm run fetch:models 下载模型。`
    )
  }
  return createSherpaEngine()
}

/**
 * sherpa-onnx 原生路线。
 * API 见 node_modules/sherpa-onnx-node/README 与 types.js：
 *   acceptWaveform({ samples, sampleRate })  —— 对象参数
 *   decode(stream) / getResult(stream)
 */
async function createSherpaEngine() {
  const modelPath = senseVoiceModelPath()
  const tokensPath = senseVoiceTokensPath()
  const api = await getSherpa()

  const recognizer = new api.OfflineRecognizer({
    modelConfig: {
      senseVoice: {
        model: modelPath,
        language: 'auto',
        useInverseTextNormalization: 1
      },
      tokens: tokensPath,
      numThreads: 2,
      provider: 'cpu',
      debug: 0
    }
  })

  return {
    name: 'sherpa-onnx-node/sense-voice',
    async transcribe(samples, sampleRate) {
      const stream = recognizer.createStream()
      stream.acceptWaveform({ samples, sampleRate })
      recognizer.decode(stream)
      const result = recognizer.getResult(stream)
      let text = result?.text || ''
      // SenseVoice 会带上语言/情绪标记，剥掉
      text = text.replace(/<\|[^|]*\|>/g, '').trim()
      return text
    }
  }
}
