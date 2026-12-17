import { defineConfig } from '@playwright/test'

/**
 * e2e 直接启动真正的 Electron 应用（tests/e2e/electron.spec.js）。
 * 这样 preload 桥接、IPC、任务队列都是真在跑。
 * 不需要额外下载浏览器。
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list'
})
