#!/usr/bin/env node
/**
 * 从 build/icon.svg 重新生成 build/icon.icns 和 build/icon.ico。
 *
 *   node scripts/make-icons.mjs
 *
 * 为什么需要它：
 *   electron-builder 的 icons 工具集（`icons@1.2.3`）不是项目依赖，
 *   是它第一次需要转图标时才现下载的（缓存在 electron-builder 的 Cache 目录里）。
 *   国内网络下这一步容易失败，所以：
 *     - 仓库里**已经存好了**转好的 .icns / .ico，正常打包直接用，不触发下载
 *     - 改图标时再跑这个脚本重新生成
 *
 * 这个脚本直接调 electron-builder 自己的 `runIconsTool`，
 * 这样下载源、校验和都跟 electron-builder 完全一致（镜像走 scripts/mirrors.mjs 里的环境变量）。
 *
 * 用法：
 *   npm run make:icons
 */

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { withMirrors } from './mirrors.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const require = createRequire(import.meta.url)

const SVG = path.join(ROOT, 'build', 'icon.svg')
if (!fs.existsSync(SVG)) {
  console.error(`✗ 找不到 ${SVG}`)
  process.exit(1)
}

let runIconsTool
try {
  ;({ runIconsTool } = require('app-builder-lib/out/toolsets/icons'))
} catch (err) {
  console.error('✗ 调不到 electron-builder 的图标工具：')
  console.error(`  ${err.message}`)
  console.error('  先跑一次 npm install')
  process.exit(1)
}

console.log(`图标源文件：${path.relative(ROOT, SVG)}`)
console.log('（首次运行需要下载 electron-builder 的 icons 工具集，走国内镜像）\n')

// 镜像靠环境变量传进去（.npmrc 里配这种键在 npm 12 会失效，详见 scripts/mirrors.mjs）
process.env = withMirrors(process.env)

for (const [format, out] of [
  ['icns', path.join(ROOT, 'build', 'icon.icns')],
  ['ico', path.join(ROOT, 'build', 'icon.ico')]
]) {
  process.stdout.write(`↓ 生成 ${format} … `)
  try {
    await runIconsTool({ inputFile: SVG, outputFormat: format, outDir: ROOT })
  } catch (err) {
    console.log(`失败\n  ${err.message}`)
    process.exit(1)
  }
  const produced = path.join(ROOT, `icon.${format}`)
  if (!fs.existsSync(produced)) {
    console.log(`失败\n  工具没产出 icon.${format}`)
    process.exit(1)
  }
  fs.copyFileSync(produced, out)
  fs.rmSync(produced, { force: true })
  console.log(`✓ ${path.relative(ROOT, out)}（${fs.statSync(out).size} 字节）`)
}

console.log('\n✓ 图标生成完毕')
