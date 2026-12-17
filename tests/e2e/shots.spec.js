import test from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

  await app.close()
})
