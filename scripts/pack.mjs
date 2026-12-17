#!/usr/bin/env node
/**
 * 打包入口：跑 electron-builder 之前，先把国内镜像写进环境变量。
 *
 * 用法：
 *   node scripts/pack.mjs --mac --publish never
 *   node scripts/pack.mjs --win --publish never
 *   node scripts/pack.mjs --dir --publish never
 *
 * 为什么要多这一层？见 scripts/mirrors.mjs 里的说明：
 * 镜像配置放在 .npmrc 里会在 npm 12 失效，放环境变量里则永远有效。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withMirrors, printMirrors } from './mirrors.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const args = process.argv.slice(2)
if (args.length === 0) {
  console.error('用法：node scripts/pack.mjs --mac|--win [--dir] [--publish never]')
  process.exit(1)
}

const env = withMirrors()

console.log('镜像：')
printMirrors(env)

// electron-builder 的真正入口是 node_modules/electron-builder/cli.js。
// 直接用 node 跑它，而不是 node_modules/.bin 里的 .cmd 包装脚本 ——
// 走 shell 的话 Node 会报「Passing args to a child process with shell option true」的安全警告。
const cli = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js')

const child = spawn(process.execPath, [cli, ...args], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
})

child.on('error', (err) => {
  console.error(`跑不起来 electron-builder：${err.message}`)
  console.error('是不是依赖没装全？先执行：npm install')
  process.exit(1)
})

child.on('exit', (code, signal) => {
  process.exit(signal ? 1 : (code ?? 1))
})
