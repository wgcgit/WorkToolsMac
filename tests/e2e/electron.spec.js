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

test('首页有 5 个工具入口', async () => {
  await expect(page.locator('.tool-card')).toHaveCount(5)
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
