import { pinyin } from 'pinyin-pro'

/**
 * 术语校对辅助：按拼音近似匹配，把疑似写错的词标出来，让人来点一下替换。
 * 不做全自动替换，避免把对的词改错。
 */

/** 编辑距离（按音节序列比对） */
export function syllableDistance(a, b) {
  const dp = new Array(b.length + 1).fill(0)
  for (let j = 0; j <= b.length; j += 1) dp[j] = j
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[j] = Math.min(dp[j - 1] + 1, dp[j] + 1, prev + cost)
      prev = tmp
    }
  }
  return dp[b.length]
}

/** 文本 → 音节数组（无声调） */
export function syllables(text) {
  const arr = pinyin(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
  return Array.isArray(arr) ? arr : []
}

/** 音节序列相似度 0~1 */
export function similarity(a, b) {
  if (!a.length && !b.length) return 1
  const max = Math.max(a.length, b.length)
  if (!max) return 0
  return 1 - syllableDistance(a, b) / max
}

/**
 * 在文本里找疑似写错的术语。
 * @param {string} text
 * @param {Array<{correct: string, aliases?: string[]}>} terms
 * @param {{threshold?: number}} [opts]
 * @returns {Array<{start:number,end:number,text:string,suggestion:string,term:string,score:number}>}
 */
export function findTermIssues(text, terms, opts = {}) {
  const threshold = opts.threshold ?? 0.72
  if (!text || !Array.isArray(terms) || !terms.length) return []
  const textSyll = syllables(text)
  const chars = Array.from(text)
  const issues = []
  const taken = new Set()

  for (const term of terms) {
    const correct = (term.correct || '').trim()
    if (!correct) continue
    const termSyll = syllables(correct)
    const len = Array.from(correct).length
    if (!len) continue
    for (let i = 0; i + len <= chars.length; i += 1) {
      let overlap = false
      for (let k = i; k < i + len; k += 1) {
        if (taken.has(k)) { overlap = true; break }
      }
      if (overlap) continue
      const window = chars.slice(i, i + len).join('')
      if (window === correct) continue
      // 别名列表里有原样出现的，不算疑似错误
      if ((term.aliases || []).some((a) => a && a.trim() === window)) continue
      const winSyll = textSyll.slice(i, i + len)
      const score = similarity(winSyll, termSyll)
      if (score >= threshold) {
        issues.push({
          start: i,
          end: i + len,
          text: window,
          suggestion: correct,
          term: correct,
          score: Number(score.toFixed(3))
        })
        for (let k = i; k < i + len; k += 1) taken.add(k)
        break
      }
    }
  }
  return issues.sort((a, b) => a.start - b.start)
}

/** 把命中片段高亮成 <mark> 标签（前端用 innerHTML 渲染） */
export function highlightIssues(text, issues) {
  if (!issues?.length) return escapeHtml(text)
  let out = ''
  let cursor = 0
  for (const issue of issues) {
    out += escapeHtml(text.slice(cursor, issue.start))
    out += `<mark data-suggestion="${escapeHtml(issue.suggestion)}">${escapeHtml(issue.text)}</mark>`
    cursor = issue.end
  }
  out += escapeHtml(text.slice(cursor))
  return out
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
