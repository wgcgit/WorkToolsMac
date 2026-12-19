import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  BITRATE_K,
  MIN_VIDEO_BITRATE_KBPS,
  MAX_AUDIO_BITRATE_KBPS,
  MIN_WIDTH,
  kbpsToKBps,
  kbPerSecToKbps,
  formatBitrate,
  clampVideoBitrateKBps,
  displayDimensions,
  targetWidth,
  targetHeight,
  audioBitrateFor,
  estimateBytes,
  deriveCompressPlan
} from '../../shared/compress.js'
import { parseStreams, buildCompressArgs } from '../../electron/lib/ffmpeg.js'
import { compressOutputPath } from '../../electron/lib/paths.js'

/* ============ 单位换算 ============ */

test('kb/s → KB/s 是 8.192 的倒数', () => {
  assert.equal(BITRATE_K, 8.192)
  assert.equal(kbpsToKBps(8000), 976.5625)
})

test('往返闭合（中途不能截断）', () => {
  assert.equal(kbPerSecToKbps(kbpsToKBps(8000)), 8000)
  assert.equal(kbPerSecToKbps(300), 2458)
})

test('展示时取整', () => {
  assert.equal(formatBitrate(976.5625), 977)
})

test('码率下限夹取', () => {
  assert.equal(MIN_VIDEO_BITRATE_KBPS, 64)
  assert.equal(clampVideoBitrateKBps(0), 64)
  assert.equal(clampVideoBitrateKBps(10), 64)
  assert.equal(clampVideoBitrateKBps(300), 300)
})

/* ============ 分辨率换算 ============ */

test('旋转 90/270 时宽高互换', () => {
  assert.deepEqual(displayDimensions(1920, 1080, 90), { width: 1080, height: 1920 })
  assert.deepEqual(displayDimensions(1920, 1080, 270), { width: 1080, height: 1920 })
  assert.deepEqual(displayDimensions(1920, 1080, 0), { width: 1920, height: 1080 })
  assert.deepEqual(displayDimensions(1920, 1080, 180), { width: 1920, height: 1080 })
})

test('宽度取偶数并夹在 [160, 源宽]', () => {
  assert.equal(MIN_WIDTH, 160)
  assert.equal(targetWidth(1279, 1920), 1278)
  assert.equal(targetWidth(0, 1920), 160)
  assert.equal(targetWidth(5000, 1920), 1920)
})

test('默认档也要偶数化（奇数源否则编码必失败）', () => {
  assert.equal(targetWidth(1921, 1921), 1920)
  assert.equal(targetHeight(1920, 1921, 1081), 1080)
})

test('源片太小就不缩放', () => {
  assert.equal(targetWidth(0, 100), 100)
})

test('高度按比例算并取偶数', () => {
  assert.equal(targetHeight(1278, 1920, 1080), 718)
  assert.equal(targetHeight(720, 1440, 1080), 540)
  assert.equal(targetHeight(1080, 1080, 1920), 1920)
})

/* ============ 音频码率与体积估算 ============ */

test('音频码率上限 128 且不超过源音频', () => {
  assert.equal(MAX_AUDIO_BITRATE_KBPS, 128)
  assert.equal(audioBitrateFor(126, true), 126)
  assert.equal(audioBitrateFor(128, true), 128)
  assert.equal(audioBitrateFor(200, true), 128)
  assert.equal(audioBitrateFor(0, false), 0)
})

test('有音轨但码率解析不出来时兜底 128（不能是 0）', () => {
  assert.equal(audioBitrateFor(0, true), 128)
})

test('体积估算含音频项', () => {
  assert.equal(estimateBytes(300, 128, 221), 71427200)
  assert.equal(estimateBytes(300, 126, 221), 71371950)
})

test('滑杆为 0 时先夹下限再估算', () => {
  assert.equal(estimateBytes(0, 128, 221), 18019456)
})

/* ============ 推导一份完整方案 ============ */

const sampleInfo = {
  videoWidth: 1920,
  videoHeight: 1080,
  displayWidth: 1920,
  displayHeight: 1080,
  videoBitrateKbps: 2000,
  audioBitrateKbps: 128,
  hasAudio: true,
  duration: 60
}

test('推导方案：分辨率不动时码率等于源码率', () => {
  const plan = deriveCompressPlan(sampleInfo, 1920, 0, false)
  assert.equal(plan.outW, 1920)
  assert.equal(plan.outH, 1080)
  assert.equal(Math.round(plan.sourceKBps), Math.round(kbpsToKBps(2000)))
  assert.equal(Math.round(plan.autoKBps), Math.round(plan.sourceKBps))
  assert.equal(Math.round(plan.effKBps), Math.round(plan.sourceKBps))
})

test('推导方案：分辨率减半，码率跟着减半', () => {
  const plan = deriveCompressPlan(sampleInfo, 960, 0, false)
  assert.equal(plan.outW, 960)
  assert.equal(plan.outH, 540)
  assert.ok(Math.abs(plan.autoKBps - plan.sourceKBps / 2) < 1)
  assert.ok(Math.abs(plan.effKBps - plan.sourceKBps / 2) < 1)
})

test('推导方案：手动拖过码率后以用户值为准', () => {
  const plan = deriveCompressPlan(sampleInfo, 960, 100, true)
  assert.equal(Math.round(plan.effKBps), 100)
})

test('推导方案：没手动拖时忽略传入的码率', () => {
  const plan = deriveCompressPlan(sampleInfo, 960, 100, false)
  assert.notEqual(Math.round(plan.effKBps), 100)
})

test('推导方案：源码率读不出来时按像素量估一个', () => {
  const info = { ...sampleInfo, videoBitrateKbps: 0 }
  const plan = deriveCompressPlan(info, 1920, 0, false)
  assert.equal(plan.bitrateUnknown, true)
  assert.equal(plan.sourceKBps, Math.round((1920 * 1080) / 1000))
})

test('推导方案：宽高永远是偶数', () => {
  const plan = deriveCompressPlan(sampleInfo, 1279, 0, false)
  assert.equal(plan.outW % 2, 0)
  assert.equal(plan.outH % 2, 0)
})

/* ============ ffmpeg 命令拼装 ============ */

const baseArgs = {
  src: 'a.mp4',
  out: 'b.mp4',
  width: 1280,
  height: 720,
  videoKbps: 2458,
  videoStreamIndex: 0,
  audioStreamIndex: 1
}

test('有音轨：映射两条流、限码率、强制 yuv420p', () => {
  const args = buildCompressArgs({ ...baseArgs, hasAudio: true, audioKbps: 126 })
  assert.ok(args.includes('-map'))
  assert.equal(args[args.indexOf('-map') + 1], '0:0')
  assert.ok(args.includes('0:1?'))
  assert.ok(args.includes('scale=1280:720,setsar=1'))
  assert.ok(args.includes('yuv420p'))
  assert.ok(args.includes('2458k'))
  assert.ok(args.includes('126k'))
  assert.ok(args.includes('aac'))
  assert.ok(args.includes('+faststart'))
  assert.ok(!args.includes('-an'))
})

test('无音轨：加 -an，且不带音频编码参数', () => {
  const args = buildCompressArgs({ ...baseArgs, hasAudio: false })
  assert.ok(args.includes('-an'))
  assert.ok(!args.includes('-c:a'))
  assert.ok(!args.includes('-b:a'))
})

test('命令里不会出现 -b:a 0k', () => {
  const args = buildCompressArgs({ ...baseArgs, hasAudio: true, audioKbps: 0 })
  assert.ok(!args.includes('0k'))
})

test('丢掉字幕与数据轨', () => {
  const args = buildCompressArgs({ ...baseArgs, hasAudio: true, audioKbps: 126 })
  assert.ok(args.includes('-sn'))
  assert.ok(args.includes('-dn'))
})

/* ============ probe 的流块解析 ============ */

// 样例 A：现代 mp4 + 旋转
const sampleA = `Duration: 00:00:06.00, start: 0.000000, bitrate: 821 kb/s
Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive),
    1920x1080 [SAR 1:1 DAR 16:9], 688 kb/s, 25 fps, 25 tbr, 12800 tbn (default)
    Side data:
      displaymatrix: rotation of -90.00 degrees
Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 121 kb/s (default)`

// 样例 B：4:4:4 源
const sampleB = `Duration: 00:00:06.00, start: 0.000000, bitrate: 693 kb/s
Stream #0:0[0x1](und): Video: h264 (High 4:4:4 Predictive) (avc1 / 0x31637661), yuv444p(progressive),
    1280x720 [SAR 1:1 DAR 16:9], 557 kb/s, 25 fps, 25 tbr, 12800 tbn (default)
Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 126 kb/s (default)`

// 样例 C：AVI，像素格式没有括号
const sampleC = `Duration: 00:00:06.00, start: 0.000000, bitrate: 463 kb/s
Stream #0:0: Video: mpeg4 (Simple Profile) (FMP4 / 0x34504D46), yuv420p, 640x360 [SAR 1:1 DAR 16:9], 463 kb/s, 25 fps, 25 tbr, 12800 tbn`

// 样例 D：封面在前，真视频在后
const sampleD = `Duration: 00:00:06.00, start: 0.000000, bitrate: 700 kb/s
Stream #0:0[0x0]: Video: png, rgb24(pc, gbr/unknown/unknown), 64x64 [SAR 1:1 DAR 1:1], 90k tbr, 90k tbn (attached pic)
Stream #0:1[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1280x720 [SAR 1:1 DAR 16:9], 688 kb/s, 25 fps, 25 tbr, 12800 tbn (default)
Stream #0:2[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 121 kb/s (default)`

// 样例 E：只有封面，没有真视频
const sampleE = `Duration: 00:00:06.00, start: 0.000000, bitrate: 100 kb/s
Stream #0:0[0x0]: Video: png, rgb24(pc, gbr/unknown/unknown), 64x64 [SAR 1:1 DAR 1:1], 90k tbr, 90k tbn (attached pic)
Stream #0:1[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 121 kb/s (default)`

test('样例 A：现代 mp4 的分辨率/码率/像素格式/旋转', () => {
  const { video, audio, containerBitrateKbps } = parseStreams(sampleA)
  assert.equal(video.width, 1920)
  assert.equal(video.height, 1080)
  assert.equal(video.bitrateKbps, 688)
  assert.equal(video.pixFmt, 'yuv420p')
  assert.equal(video.codec, 'h264')
  assert.equal(video.streamIndex, 0)
  assert.equal(video.rotation, 90)
  assert.equal(audio.bitrateKbps, 121)
  assert.equal(audio.streamIndex, 1)
  assert.equal(containerBitrateKbps, 821)
})

test('样例 B：4:4:4 源', () => {
  const { video, audio } = parseStreams(sampleB)
  assert.equal(video.width, 1280)
  assert.equal(video.height, 720)
  assert.equal(video.bitrateKbps, 557)
  assert.equal(video.pixFmt, 'yuv444p')
  assert.equal(audio.bitrateKbps, 126)
})

test('样例 C：AVI 的像素格式没有括号', () => {
  const { video } = parseStreams(sampleC)
  assert.equal(video.pixFmt, 'yuv420p')
  assert.equal(video.width, 640)
  assert.equal(video.height, 360)
  assert.equal(video.bitrateKbps, 463)
})

test('样例 D：跳过封面流，取到真视频', () => {
  const { video } = parseStreams(sampleD)
  assert.equal(video.streamIndex, 1)
  assert.equal(video.width, 1280)
  assert.equal(video.height, 720)
})

test('样例 E：只有封面时没有视频流', () => {
  const { video } = parseStreams(sampleE)
  assert.equal(video, null)
})

/* ============ 产物落盘位置 ============ */

test('默认落在源视频同目录，文件名加 _压缩', () => {
  const out = compressOutputPath(path.join('D', 'videos', 'a.mp4'), '', () => false)
  assert.equal(out, path.join('D', 'videos', 'a_压缩.mp4'))
})

test('指定目录时落在那个目录', () => {
  const out = compressOutputPath(path.join('D', 'videos', 'a.mp4'), path.join('E', 'out'), () => false)
  assert.equal(out, path.join('E', 'out', 'a_压缩.mp4'))
})

test('同名已存在时加序号，绝不覆盖', () => {
  const existing = new Set([
    path.join('D', 'videos', 'a_压缩.mp4'),
    path.join('D', 'videos', 'a_压缩_1.mp4')
  ])
  const out = compressOutputPath(path.join('D', 'videos', 'a.mp4'), '', (p) => existing.has(p))
  assert.equal(out, path.join('D', 'videos', 'a_压缩_2.mp4'))
})
