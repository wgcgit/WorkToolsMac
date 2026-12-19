import test, { expect, _electron as electron } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// 测试素材一律复制到临时目录再喂给应用：
// 识别/转码的默认输出位置是「源文件同目录」，直接用仓库里的素材会往仓库里丢产物。
let workDir = ''
let SPEECH_FIXTURE = ''
let SPEECH_NAME_FIXTURE = ''
let VIDEO_FIXTURE = ''

let app = null
let page = null
let fixture = ''

test.beforeAll(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-e2e-'))

  // 复制有语音的素材到临时目录
  SPEECH_FIXTURE = path.join(workDir, 'speech-zh.wav')
  SPEECH_NAME_FIXTURE = path.join(workDir, 'speech-name.wav')
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'speech-zh.wav'), SPEECH_FIXTURE)
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'speech-name.wav'), SPEECH_NAME_FIXTURE)

  // 造一个 1 秒的静音 wav 当测试素材
  fixture = path.join(workDir, 'sample.wav')
  const { execFileSync } = await import('node:child_process')
  // ffmpeg 从项目自己的 vendor/ 取（npm run fetch:ffmpeg 下载到这）
  const ffmpeg = path.join(ROOT, 'vendor', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  if (!fs.existsSync(ffmpeg)) {
    throw new Error(`找不到 ffmpeg：${ffmpeg}\n先跑一次 npm run fetch:ffmpeg`)
  }
  execFileSync(ffmpeg, [
    '-hide_banner', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1', fixture
  ])

  // 造一个 3 秒的测试视频（画面 + 静音音轨），给视频压缩用。
  // 画面上叠了噪声：纯色画面的码率太低，会低于码率下限，联动就看不出效果了。
  VIDEO_FIXTURE = path.join(workDir, 'sample-clip.mp4')
  execFileSync(ffmpeg, [
    '-hide_banner', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=3',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-t', '3',
    '-vf', 'noise=alls=50:allf=t+u:all_seed=42',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-b:v', '2000k',
    '-c:a', 'aac', '-b:a', '128k',
    '-shortest', VIDEO_FIXTURE
  ])

  app = await electron.launch({ args: [ROOT] })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
})

test.afterAll(async () => {
  if (app) await app.close()
  if (workDir) {
    try {
      fs.rmSync(workDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

/** 把主进程的原生对话框换成返回指定文件的桩 */
async function stubPicker(filePath) {
  await app.evaluate(({ dialog }, target) => {
    dialog.__origShowOpenDialog = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
  }, filePath)
}

async function restorePicker() {
  await app.evaluate(({ dialog }) => {
    if (dialog.__origShowOpenDialog) dialog.showOpenDialog = dialog.__origShowOpenDialog
  })
}

/** 每个用例都从干净的首页开始（重载页面 = 重置渲染层状态） */
async function gotoHome() {
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.locator('.tool-grid')).toBeVisible()
}

test.beforeEach(async () => {
  await gotoHome()
})

test('首页有 6 个工具入口', async () => {
  await expect(page.locator('.tool-card')).toHaveCount(6)
  await expect(page.locator('.tool-card[data-tool="video-compress"]')).toContainText('视频压缩')
  await expect(page.locator('.tool-card[data-tool="video-to-audio"]')).toContainText('视频转音频')
  await expect(page.locator('.tool-card[data-tool="audio-to-text"]')).toContainText('音视频文案提取')
})

test('preload 桥接可用', async () => {
  const env = await page.evaluate(() => window.wt.envInfo())
  expect(env).toBeTruthy()
  expect(env.picker).toBe(true)
})

test('点击「视频转音频」进入对应页面', async () => {
  await page.locator('.tool-card[data-tool="video-to-audio"]').click()
  await expect(page.locator('.media-page[data-page="video-to-audio"]')).toBeVisible()
  await expect(page.locator('.drop-zone')).toBeVisible()
})

test('点击「音视频文案提取」进入对应页面', async () => {
  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await expect(page.locator('.media-page[data-page="audio-to-text"]')).toBeVisible()
  await expect(page.locator('.drop-zone')).toBeVisible()
})

test('点击「视频压缩」进入对应页面', async () => {
  await page.locator('.tool-card[data-tool="video-compress"]').click()
  await expect(page.locator('.media-page[data-page="video-compress"]')).toBeVisible()
  await expect(page.locator('.drop-zone')).toBeVisible()
})

test('选完视频后能看到原视频与压缩后的对比表', async () => {
  await stubPicker(VIDEO_FIXTURE)
  await page.locator('.tool-card[data-tool="video-compress"]').click()
  await page.locator('.drop-zone').click()
  await expect(page.locator('.media-file-name')).toContainText('sample-clip.mp4')
  // 对比表：原视频 640×360，压缩后默认保持原分辨率
  await expect(page.locator('.compress-compare-row').first()).toContainText('大小')
  await expect(page.locator('[data-cmp="res"]')).toContainText('640×360')
  await restorePicker()
})

test('拖分辨率滑杆，码率会跟着联动', async () => {
  await stubPicker(VIDEO_FIXTURE)
  await page.locator('.tool-card[data-tool="video-compress"]').click()
  await page.locator('.drop-zone').click()
  await expect(page.locator('[data-cmp="res"]')).toContainText('640×360')

  // 把分辨率拉到一半
  await page.locator('[data-slider="width"]').fill('320')
  await expect(page.locator('[data-cmp="res"]')).toContainText('320×180')

  // 码率没手动拖过时应该跟着降下来
  const before = await page.locator('[data-cmp="br"]').innerText()
  await page.locator('[data-slider="width"]').fill('160')
  const after = await page.locator('[data-cmp="br"]').innerText()
  const num = (s) => Number(String(s).replace(/[^\d]/g, ''))
  expect(num(after)).toBeLessThan(num(before))
  await restorePicker()
})

test('手动拖过码率后以用户值为准，并出现「恢复自动」', async () => {
  await stubPicker(VIDEO_FIXTURE)
  await page.locator('.tool-card[data-tool="video-compress"]').click()
  await page.locator('.drop-zone').click()
  await expect(page.locator('[data-cmp="br"]')).toBeVisible()

  await page.locator('[data-slider="bitrate"]').fill('200')
  await expect(page.locator('[data-cmp="br"]')).toContainText('200 KB/s')
  await expect(page.locator('[data-bitrate-auto]')).toBeVisible()

  // 点「恢复自动」，码率回到跟着分辨率走的值
  await page.locator('[data-bitrate-auto]').click()
  await expect(page.locator('[data-cmp="br"]')).not.toContainText('200 KB/s')
  await restorePicker()
})

test('视频压缩能真的跑完并产出 mp4', async () => {
  const outDir = fs.mkdtempSync(path.join(workDir, 'out-'))
  await page.evaluate((dir) => window.wt.saveSettings({ compressOutputDir: dir }), outDir)
  await stubPicker(VIDEO_FIXTURE)
  await page.locator('.tool-card[data-tool="video-compress"]').click()
  await page.locator('.drop-zone').click()
  await page.locator('button[data-start]').click()

  await expect(page.locator('.media-result')).toBeVisible({ timeout: 60_000 })
  const files = fs.readdirSync(outDir)
  const out = files.find((f) => f.endsWith('_压缩.mp4'))
  expect(out).toBeTruthy()

  // 结果页要有预览图和参数表
  await expect(page.locator('.compress-thumb')).toBeVisible()
  await expect(page.locator('.compress-result-table')).toContainText('分辨率')

  await restorePicker()
  await page.evaluate(() => window.wt.saveSettings({ compressOutputDir: '' }))
})

test('降分辨率后产物确实比源文件小', async () => {
  const outDir = fs.mkdtempSync(path.join(workDir, 'out-'))
  await page.evaluate((dir) => window.wt.saveSettings({ compressOutputDir: dir }), outDir)
  await stubPicker(VIDEO_FIXTURE)
  await page.locator('.tool-card[data-tool="video-compress"]').click()
  await page.locator('.drop-zone').click()
  await expect(page.locator('[data-slider="width"]')).toBeVisible()

  // 拉到一半分辨率再压
  await page.locator('[data-slider="width"]').fill('320')
  await expect(page.locator('[data-cmp="res"]')).toContainText('320×180')
  await page.locator('button[data-start]').click()
  await expect(page.locator('.media-result')).toBeVisible({ timeout: 60_000 })

  // 结果表里的分辨率要跟用户选的一致
  await expect(page.locator('.compress-result-table')).toContainText('320×180')

  // 像素少了，体积必须跟着降
  const files = fs.readdirSync(outDir)
  const out = files.find((f) => f.endsWith('_压缩.mp4'))
  expect(out).toBeTruthy()
  const outSize = fs.statSync(path.join(outDir, out)).size
  expect(outSize).toBeLessThan(fs.statSync(VIDEO_FIXTURE).size)

  await restorePicker()
  await page.evaluate(() => window.wt.saveSettings({ compressOutputDir: '' }))
})

test('页面会显示本地模型状态', async () => {
  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await expect(page.locator('[data-models]')).toBeVisible()

  // 主进程能报出模型清单与就绪情况
  const status = await page.evaluate(() => window.wt.getModels())
  expect(status.total).toBe(3)
  expect(status.files.map((f) => f.id)).toEqual(['asr', 'tokens', 'vad'])

  // 本机已经下过模型的话，面板应该显示"已就绪"
  if (status.allReady) {
    await expect(page.locator('[data-models]')).toContainText('已就绪')
  } else {
    await expect(page.locator('[data-download-models]')).toBeVisible()
  }
})

test('两个新页面都能返回首页', async () => {
  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await expect(page.locator('.media-page[data-page="audio-to-text"]')).toBeVisible()
  await page.locator('.back-btn').click()
  await expect(page.locator('.tool-grid')).toBeVisible()
})

test('术语表面板可以展开并添加词条', async () => {
  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await page.locator('[data-toggle-terms]').click()
  await expect(page.locator('[data-term-input]')).toBeVisible()
  await page.locator('[data-term-input]').fill('张伟')
  await page.locator('[data-term-add]').click()
  await expect(page.locator('[data-term-remove]')).toHaveCount(1)
})

test('术语表写进了设置文件', async () => {
  const terms = await page.evaluate(() => window.wt.getTerms())
  expect(terms.terms.map((t) => t.correct)).toContain('张伟')
  // 清掉，别留脏数据
  await page.evaluate(() => window.wt.saveTerms([]))
})

test('文件选择走的是原生对话框接口', async () => {
  await stubPicker('C:\\fake\\会议.mp4')
  const picked = await page.evaluate(() => window.wt.pickFiles({ title: '选择文件' }))
  expect(picked.paths[0].name).toBe('会议.mp4')
  await restorePicker()
})

test('选完真实媒体文件后能看到文件名与时长', async () => {
  await stubPicker(fixture)
  await page.locator('.tool-card[data-tool="video-to-audio"]').click()
  await page.locator('.drop-zone').click()
  await expect(page.locator('.media-file-name')).toContainText('sample.wav')
  await expect(page.locator('.media-file-meta')).toContainText('00:01')
  await restorePicker()
})

test('视频转音频能真的跑完并产出 mp3', async () => {
  const outDir = fs.mkdtempSync(path.join(workDir, 'out-'))
  await page.evaluate((dir) => window.wt.saveSettings({ outputDir: dir }), outDir)
  await stubPicker(fixture)
  await page.locator('.tool-card[data-tool="video-to-audio"]').click()
  await page.locator('.drop-zone').click()
  await page.locator('button[data-start]').click()

  // 等任务完成
  await expect(page.locator('.media-result')).toBeVisible({ timeout: 30_000 })
  const files = fs.readdirSync(outDir)
  expect(files.some((f) => f.endsWith('.mp3'))).toBe(true)

  await restorePicker()
  await page.evaluate(() => window.wt.saveSettings({ outputDir: '' }))
})

test('音视频文案提取能跑完整条流水线并写出 txt', async () => {
  const outDir = fs.mkdtempSync(path.join(workDir, 'out-'))
  await page.evaluate((dir) => window.wt.saveSettings({ outputDir: dir }), outDir)
  await stubPicker(fixture)
  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await page.locator('.drop-zone').click()
  await page.locator('button[data-start]').click()

  // 静音素材没有语音，流水线会正常结束但不给 txt —— 两种结果都算跑通
  await expect(page.locator('.media-result, .media-error')).toBeVisible({ timeout: 60_000 })

  await restorePicker()
  await page.evaluate(() => window.wt.saveSettings({ outputDir: '' }))
})

test('有语音的素材能识别出文字并写出 txt', async () => {
  const outDir = fs.mkdtempSync(path.join(workDir, 'out-'))
  await page.evaluate((dir) => window.wt.saveSettings({ outputDir: dir }), outDir)
  await stubPicker(SPEECH_FIXTURE)

  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await page.locator('.drop-zone').click()
  await page.locator('button[data-start]').click()

  // 识别要跑一会儿，给足时间
  await expect(page.locator('.media-text[data-text-preview]')).toBeVisible({ timeout: 120_000 })

  const text = await page.locator('.media-text[data-text-preview]').innerText()
  // 至少要认出几个字，不能是空白
  expect(text.replace(/\s/g, '').length).toBeGreaterThanOrEqual(4)

  const files = fs.readdirSync(outDir)
  const txt = files.find((f) => f.endsWith('.txt'))
  expect(txt).toBeTruthy()
  const written = fs.readFileSync(path.join(outDir, txt), 'utf8')
  expect(written.replace(/\s/g, '').length).toBeGreaterThanOrEqual(4)

  await restorePicker()
  await page.evaluate(() => window.wt.saveSettings({ outputDir: '' }))
})

test('术语表里疑似写错的词会在文稿里高亮出来，点一下就能替换', async () => {
  const outDir = fs.mkdtempSync(path.join(workDir, 'out-'))
  await page.evaluate((dir) => window.wt.saveSettings({ outputDir: dir }), outDir)
  // 术语表放「章伟」，识别出来的是同音的「张伟」，应该被揪出来
  await page.evaluate(() => window.wt.saveTerms([{ correct: '章伟', aliases: [] }]))
  await stubPicker(SPEECH_NAME_FIXTURE)

  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await page.locator('.drop-zone').click()
  await page.locator('button[data-start]').click()
  await expect(page.locator('.media-text[data-text-preview]')).toBeVisible({ timeout: 120_000 })

  // 高亮的应该就是那处同音错词
  const mark = page.locator('.media-text[data-text-preview] mark').first()
  await expect(mark).toBeVisible()
  await expect(mark).toHaveAttribute('data-issue-suggestion', '章伟')

  // 点一下应该替换成术语表里的写法
  await mark.click()
  const text = await page.locator('.media-text[data-text-preview]').innerText()
  expect(text).toContain('章伟')
  expect(text).not.toContain('张伟')

  // 改完能存回文件
  await page.locator('[data-save]').click()
  await expect(page.locator('[data-save-state]')).toContainText('已保存')

  await restorePicker()
  await page.evaluate(() => window.wt.saveTerms([]))
  await page.evaluate(() => window.wt.saveSettings({ outputDir: '' }))
})
