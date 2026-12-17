import fs from 'node:fs'

/**
 * 读 16bit PCM 单声道 WAV，返回 Float32 采样（-1 ~ 1）与采样率。
 */
export function readWav(filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('不是合法的 WAV 文件')
  }
  let offset = 12
  let sampleRate = 16000
  let channels = 1
  let bitsPerSample = 16
  let dataStart = -1
  let dataLength = 0

  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(body + 2)
      sampleRate = buf.readUInt32LE(body + 4)
      bitsPerSample = buf.readUInt16LE(body + 14)
    } else if (id === 'data') {
      dataStart = body
      dataLength = Math.min(size, buf.length - body)
      break
    }
    offset = body + size + (size % 2)
  }

  if (dataStart < 0) throw new Error('WAV 里没有数据段')
  if (bitsPerSample !== 16) throw new Error(`只支持 16bit PCM，当前是 ${bitsPerSample}bit`)

  const total = Math.floor(dataLength / 2)
  const samples = new Float32Array(total)
  for (let i = 0; i < total; i += 1) {
    samples[i] = buf.readInt16LE(dataStart + i * 2) / 32768
  }
  return { sampleRate, channels, samples }
}

/** 从采样里切出一段（毫秒） */
export function sliceByMs(samples, sampleRate, startMs, endMs) {
  const start = Math.max(0, Math.floor((startMs / 1000) * sampleRate))
  const end = Math.min(samples.length, Math.floor((endMs / 1000) * sampleRate))
  return samples.slice(start, end)
}

/** 写 16bit PCM 单声道 WAV */
export function writeWav(filePath, samples, sampleRate = 16000) {
  const dataSize = samples.length * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // 单声道
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  fs.writeFileSync(filePath, buf)
  return filePath
}
