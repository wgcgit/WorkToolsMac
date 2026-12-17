import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeText, cnNumberToNumber } from '../../electron/lib/transcribe/normalize.js'

test('中文数字转阿拉伯数字', () => {
  assert.equal(cnNumberToNumber('一百二十'), 120)
  assert.equal(cnNumberToNumber('三千'), 3000)
  assert.equal(cnNumberToNumber('十'), 10)
  assert.equal(cnNumberToNumber('一万二千'), 12000)
})

test('无法解析返回 null', () => {
  assert.equal(cnNumberToNumber('会议'), null)
})

test('整句规范化', () => {
  const out = normalizeText('我们一共有一百二十个文件，下午三点开会。', { enabled: true })
  assert.ok(out.includes('120'))
  assert.ok(out.includes('3'))
})

test('关闭时原样返回', () => {
  const raw = '一百二十个文件'
  assert.equal(normalizeText(raw, { enabled: false }), raw)
})

test('语气词保留', () => {
  const out = normalizeText('嗯我们这个方案呢其实还行', { enabled: true })
  assert.ok(out.includes('嗯'))
  assert.ok(out.includes('呢'))
})
