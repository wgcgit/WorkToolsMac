import test from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

/** 截图用：把几个关键页面拍下来，肉眼确认排版 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

test('截图', async () => {
  const { _electron: electron } = await import('@playwright/test')
  const app = await electron.launch({ args: [ROOT] })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')

  await page.screenshot({ path: 'shots/home.png' })

  await page.locator('.tool-card[data-tool="video-to-audio"]').click()
  await page.screenshot({ path: 'shots/video-to-audio.png' })

  await page.locator('.back-btn').click()
  await page.locator('.tool-card[data-tool="audio-to-text"]').click()
  await page.locator('[data-toggle-terms]').click()
  await page.screenshot({ path: 'shots/audio-to-text.png' })

  // 视频压缩：先造一段素材，选完文件拍参数页，压完拍结果页
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-shot-'))
  const ffmpeg = path.join(ROOT, 'vendor', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  const clip = path.join(workDir, 'clip.mp4')
  execFileSync(ffmpeg, [
    '-hide_banner', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=3',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-t', '3',
    '-vf', 'noise=alls=50:allf=t+u:all_seed=42',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-b:v', '2000k',
    '-c:a', 'aac', '-b:a', '128k',
    '-shortest', clip
  ])
  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
  }, clip)

  await page.locator('.back-btn').click()
  await page.locator('.tool-card[data-tool="video-compress"]').click()
  await page.locator('.drop-zone').click()
  await page.locator('[data-cmp="res"]').waitFor()
  await page.screenshot({ path: 'shots/video-compress.png' })

  await page.locator('[data-slider="width"]').fill('320')
  await page.locator('button[data-start]').click()
  await page.locator('.media-result').waitFor({ timeout: 60_000 })
  await page.screenshot({ path: 'shots/video-compress-result.png' })

  fs.rmSync(workDir, { recursive: true, force: true })
  await app.close()
})
