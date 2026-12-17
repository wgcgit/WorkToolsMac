import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { targetName, uniqueOutputPath } from '../../electron/lib/paths.js'

test('targetName 换扩展名', () => {
  assert.equal(targetName(path.join('a', 'b', '会议.mp4'), '.mp3'), '会议.mp3')
  assert.equal(targetName(path.join('a', 'b', 'noext'), '.txt'), 'noext.txt')
})

test('uniqueOutputPath 不覆盖同名文件', () => {
  const existing = new Set([path.join('x', 'a.mp3'), path.join('x', 'a_1.mp3')])
  const exists = (p) => existing.has(p)
  assert.equal(uniqueOutputPath(path.join('x', 'a.mp4'), '.mp3', exists), path.join('x', 'a_2.mp3'))
})

test('uniqueOutputPath 首个可用名', () => {
  assert.equal(uniqueOutputPath(path.join('x', 'a.mp4'), '.mp3', () => false), path.join('x', 'a.mp3'))
})
