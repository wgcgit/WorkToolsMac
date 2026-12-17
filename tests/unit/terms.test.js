import test from 'node:test'
import assert from 'node:assert/strict'
import { findTermIssues, similarity, syllables } from '../../electron/lib/transcribe/terms.js'

test('音节提取去声调', () => {
  assert.deepEqual(syllables('张伟'), ['zhang', 'wei'])
})

test('同音词相似度接近 1', () => {
  assert.ok(similarity(syllables('张伟'), syllables('章伟')) > 0.7)
})

test('完全不同的词相似度低', () => {
  assert.ok(similarity(syllables('张伟'), syllables('会议')) < 0.5)
})

test('找出疑似写错的术语', () => {
  const text = '今天章伟也来了'
  const issues = findTermIssues(text, [{ correct: '张伟', aliases: [] }])
  assert.equal(issues.length, 1)
  assert.equal(issues[0].text, '章伟')
  assert.equal(issues[0].suggestion, '张伟')
})

test('原样出现不算问题', () => {
  const issues = findTermIssues('今天张伟也来了', [{ correct: '张伟', aliases: [] }])
  assert.equal(issues.length, 0)
})

test('别名命中不算问题', () => {
  const issues = findTermIssues('今天小伟也来了', [
    { correct: '张伟', aliases: ['小伟'] }
  ])
  assert.equal(issues.length, 0)
})

test('没有术语表时返回空数组', () => {
  assert.deepEqual(findTermIssues('随便一段话', []), [])
})
