import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeSegments, stripOverlap, longestCommonSubstring } from '../../electron/lib/transcribe/merge.js'

test('最长公共子串定位正确', () => {
  const { length, startA, startB } = longestCommonSubstring('abcdefgh', 'xxcdeyy')
  assert.equal(length, 3)
  assert.equal(startA, 2)
  assert.equal(startB, 2)
})

test('整段被吃掉时保留原文，不丢内容', () => {
  assert.equal(stripOverlap('今天开会讨论进度', '今天开会讨论进度'), '今天开会讨论进度')
})

test('边界上的重叠被切掉', () => {
  const next = stripOverlap('我们今天开会讨论进度安排', '讨论进度安排接下来的工作')
  assert.equal(next, '接下来的工作')
})

test('公共子串不在头部时不动', () => {
  const next = stripOverlap('今天天气不错', '我们讨论进度')
  assert.equal(next, '我们讨论进度')
})

test('段间无重叠时用空行拼接', () => {
  const merged = mergeSegments(['第一段内容', '第二段内容'])
  assert.equal(merged, '第一段内容\n\n第二段内容')
})

test('空段被跳过', () => {
  const merged = mergeSegments(['', '   ', '有效内容'])
  assert.equal(merged, '有效内容')
})

test('空数组返回空串', () => {
  assert.equal(mergeSegments([]), '')
})
