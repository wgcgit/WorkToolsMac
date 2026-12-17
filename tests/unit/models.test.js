import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// models.js 在 import 时就读了 config.js 的 MODELS_DIR，
// 所以要先设好环境变量再动态 import。
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-models-'))
process.env.WORKTOOLS_MODELS_DIR = TMP

const { modelsStatus, modelsReady, MODEL_FILES } = await import(
  '../../electron/lib/models.js'
)

test('模型状态：目录为空时全部没就绪', () => {
  const status = modelsStatus()
  assert.equal(status.modelsDir, TMP)
  assert.equal(status.total, MODEL_FILES.length)
  assert.equal(status.ready, 0)
  assert.equal(status.allReady, false)
  assert.equal(modelsReady(), false)
})

test('模型状态：三个文件都在就算就绪', () => {
  for (const item of MODEL_FILES) {
    const target = path.join(TMP, item.dest)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    // 写够一半以上，不然会被当成没下完
    fs.writeFileSync(target, Buffer.alloc(Math.max(1024, Math.floor(item.size * 0.6)), 1))
  }
  const status = modelsStatus()
  assert.equal(status.allReady, true)
  assert.equal(status.ready, MODEL_FILES.length)
  assert.equal(modelsReady(), true)
})

test('模型状态：下了一半的文件不算就绪', () => {
  const target = path.join(TMP, MODEL_FILES[0].dest)
  fs.writeFileSync(target, Buffer.alloc(16, 1))
  const status = modelsStatus()
  assert.equal(status.allReady, false)
  assert.equal(status.files.find((f) => f.id === MODEL_FILES[0].id).ready, false)
})

test('模型状态：缺文件不会抛异常', () => {
  fs.rmSync(TMP, { recursive: true, force: true })
  const status = modelsStatus()
  assert.equal(status.allReady, false)
  assert.equal(status.files.every((f) => f.size === 0), true)
})

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true })
})
