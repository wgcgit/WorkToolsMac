/**
 * 视频压缩的换算规则（主进程与渲染进程共用同一份）。
 *
 * 这个文件必须是纯函数、无平台依赖 —— 渲染层要实时显示「压缩后」的分辨率/码率/体积，
 * 主进程要按同一套规则真正编码，两边各写一份必然会漂。
 *
 * 单位约定（别搞混）：
 *   - 界面与请求体里的**视频码率**用 KB/s（1 KB = 1024 字节，和文件大小显示一致）。
 *   - ffmpeg 命令里的 `k` 后缀是 kbps（千比特）。两者差 8.192 倍。
 *   - **音频码率**内部与 ffmpeg 统一用 kbps（界面不展示音频码率，不必绕这一圈）。
 */

/** 1 KB/s 与 1 kb/s 的换算常数：1024 × 8 / 1000 */
export const BITRATE_K = 8.192

/** 视频码率下限（KB/s）。再低画面就没法看了 */
export const MIN_VIDEO_BITRATE_KBPS = 64

/** 音频码率上限（kbps）。AAC 的常规质量档 */
export const MAX_AUDIO_BITRATE_KBPS = 128

/** 分辨率下限（像素宽）。再小就没有观看价值了 */
export const MIN_WIDTH = 160

/** ffmpeg 的 kb/s → KB/s */
export function kbpsToKBps(kbps) {
  const v = Number(kbps)
  if (!Number.isFinite(v)) return 0
  return v / BITRATE_K
}

/** KB/s → ffmpeg 的 kb/s（取整，命令里用） */
export function kbPerSecToKbps(kbPerSec) {
  const v = Number(kbPerSec)
  if (!Number.isFinite(v)) return 0
  return Math.round(v * BITRATE_K)
}

/** 展示用：KB/s 取整 */
export function formatBitrate(kbPerSec) {
  const v = Number(kbPerSec)
  if (!Number.isFinite(v)) return 0
  return Math.round(v)
}

/** 视频码率下限夹取（滑杆拖到 0 时按 64 KB/s 算，不是 0） */
export function clampVideoBitrateKBps(kbPerSec) {
  const v = Number(kbPerSec)
  if (!Number.isFinite(v) || v <= 0) return MIN_VIDEO_BITRATE_KBPS
  return Math.max(MIN_VIDEO_BITRATE_KBPS, v)
}

/**
 * 源宽高 + 旋转角 → 显示方向的宽高。
 * rotation 是 0/90/180/270，90 与 270 时宽高互换（竖拍手机：编码 1920×1080、显示 1080×1920）。
 */
export function displayDimensions(srcWidth, srcHeight, rotation) {
  const w = Number(srcWidth) || 0
  const h = Number(srcHeight) || 0
  const r = Math.abs(Math.round(Number(rotation) || 0)) % 360
  if (r === 90 || r === 270) return { width: h, height: w }
  return { width: w, height: h }
}

/**
 * 生效宽度。
 * @param {number} slider 滑杆值（像素）
 * @param {number} srcDisplayWidth 源视频的显示宽度
 */
export function targetWidth(slider, srcDisplayWidth) {
  const src = Number(srcDisplayWidth) || 0
  if (src <= 0) return 0
  // 源片太小就不缩放了（否则上下界交叉，下限反而失效）
  if (src < MIN_WIDTH) return Math.floor(src / 2) * 2
  const want = Math.floor((Number(slider) || 0) / 2) * 2
  return Math.min(Math.max(want, MIN_WIDTH), src)
}

/**
 * 生效高度：按源宽高比等比算，再取偶数。
 * 偶数是硬要求 —— libx264 遇奇数宽高会直接失败。
 */
export function targetHeight(width, srcDisplayWidth, srcDisplayHeight) {
  const w = Number(width) || 0
  const sw = Number(srcDisplayWidth) || 0
  const sh = Number(srcDisplayHeight) || 0
  if (!w || !sw || !sh) return 0
  if (sw < MIN_WIDTH) return Math.floor(sh / 2) * 2
  return Math.round((w * sh) / sw / 2) * 2
}

/**
 * 输出音频码率（kbps）。
 * @param {number} sourceAudioKbps 源音频码率
 * @param {boolean} hasAudio 有没有音轨
 */
export function audioBitrateFor(sourceAudioKbps, hasAudio) {
  if (!hasAudio) return 0
  const v = Number(sourceAudioKbps)
  // 解析不出码率时兜底 128：命令里绝不能出现 `-b:a 0k`
  // （0 会被 ffmpeg 当成「不指定码率」，退化成编码器默认码率，行为不可控）
  if (!Number.isFinite(v) || v <= 0) return MAX_AUDIO_BITRATE_KBPS
  return Math.min(MAX_AUDIO_BITRATE_KBPS, v)
}

/**
 * 估算压缩后的体积（字节）。
 * 必须含音频项，且视频码率要先过下限夹取 —— 否则滑杆拖到 0 时
 * 估出来 3 MB、实际产出 17 MB。
 */
export function estimateBytes(videoKBps, audioKbps, durationSec) {
  const v = clampVideoBitrateKBps(videoKBps)
  const a = kbpsToKBps(audioKbps)
  const d = Number(durationSec) || 0
  if (!d) return 0
  return Math.round((v + a) * 1024 * d)
}

/**
 * 源视频码率（KB/s）。
 *
 * 个别容器（部分 mkv / mov）不给码率，这时按像素量估一个够用的默认值，
 * 好过让滑杆没有参考值。渲染层和主进程都调这个，别各写一份。
 *
 * @param {object} info probe 出来的媒体信息
 * @returns {{kbps: number, guessed: boolean}}
 */
export function sourceBitrateKBps(info) {
  const displayW = info?.displayWidth || info?.videoWidth || 0
  const displayH = info?.displayHeight || info?.videoHeight || 0
  const probed = kbpsToKBps(info?.videoBitrateKbps)
  if (probed) return { kbps: probed, guessed: false }
  const guessed = displayW ? Math.round((displayW * displayH) / 1000) : 0
  return { kbps: guessed, guessed: true }
}

/**
 * 根据源视频信息与用户意图，算出「压缩后」的参数。
 *
 * 渲染层用它实时显示预估，主进程用它真正编码 —— 同一份规则、同一份结果。
 *
 * @param {object} info  probe 出来的媒体信息
 * @param {number} width 用户拖的分辨率（像素宽）
 * @param {number} bitrateKBps 用户拖的码率（KB/s）
 * @param {boolean} bitrateTouched 用户是否手动拖过码率滑杆
 */
export function deriveCompressPlan(info, width, bitrateKBps, bitrateTouched) {
  if (!info) return null
  const displayW = info.displayWidth || info.videoWidth || 0
  const displayH = info.displayHeight || info.videoHeight || 0
  // 源比特率读不出来时（个别容器不给码率），按像素量估一个够用的默认值
  const { kbps: sourceKBps, guessed: bitrateUnknown } = sourceBitrateKBps(info)

  const outW = targetWidth(width, displayW)
  const outH = targetHeight(outW, displayW, displayH)

  // 码率没手动调过时，跟随分辨率按像素比例联动（降分辨率 → 码率降 → 体积降）
  const scale = displayW ? outW / displayW : 1
  const autoKBps = sourceKBps * scale
  const effKBps = clampVideoBitrateKBps(bitrateTouched ? bitrateKBps : autoKBps)
  const audioKbps = audioBitrateFor(info.audioBitrateKbps, info.hasAudio)

  return {
    displayW,
    displayH,
    sourceKBps,
    bitrateUnknown,
    outW,
    outH,
    autoKBps,
    effKBps,
    audioKbps,
    estimate: estimateBytes(effKBps, audioKbps, info.duration)
  }
}
