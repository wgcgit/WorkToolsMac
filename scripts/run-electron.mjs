#!/usr/bin/env node
/**
 * 启动应用：先设好国内镜像，再拉起 Electron。
 *
 * 为什么不能直接 `electron .`？
 *   Electron 45 起**取消了 postinstall**（实测：`npm install` 装完，
 *   node_modules/electron/ 里没有 dist/，也没有 path.txt）。
 *   改成**第一次用到时才下载** —— 谁 require('electron') 谁负责下载。
 *   下载走的是 @electron/get，它认 `ELECTRON_MIRROR` 环境变量。
 *
 *   也就是说：不设这个环境变量，国内第一次启动会从 GitHub 拉 100+ MB，
 *   表现就是「双击图标半天没反应」。这里提前把镜像设好。
 *
 * 用法：
 *   node scripts/run-electron.mjs            # 等同于 electron .
 *   node scripts/run-electron.mjs --dev      # 等同于 electron . --dev
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withMirrors } from './mirrors.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const args = process.argv.slice(2)
const env = withMirrors()

// electron 包自己的入口（node_modules/electron/cli.js）
const cli = path.join(ROOT, 'node_modules', 'electron', 'cli.js')

const child = spawn(process.execPath, [cli, ...args], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
})

child.on('error', (err) => {
  console.error(`跑不起来 Electron：${err.message}`)
  console.error('是不是依赖没装全？先执行：npm install')
  process.exit(1)
})

child.on('exit', (code, signal) => {
  process.exit(signal ? 1 : (code ?? 1))
})
