/**
 * 重叠段合并：相邻两段之间有 0.4 秒重叠，重叠区在识别结果里会产生重复字。
 * 做法：对前一段的尾部与后一段的头部做「最长公共子串」比对，删掉后一段开头的重复部分。
 *
 * 纯函数，无依赖，便于单测。
 */

/** 最长公共子串长度与位置（后缀 DP，段很短，O(n*m) 足够） */
export function longestCommonSubstring(a, b) {
  if (!a || !b) return { length: 0, startA: -1, startB: -1 }
  const dp = new Array(b.length + 1).fill(0)
  let best = 0
  let startA = -1
  let startB = -1
  for (let i = 1; i <= a.length; i += 1) {
    let prevDiag = 0
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j]
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prevDiag + 1
        if (dp[j] > best) {
          best = dp[j]
          startA = i - dp[j]
          startB = j - dp[j]
        }
      } else {
        dp[j] = 0
      }
      prevDiag = tmp
    }
  }
  return { length: best, startA, startB }
}

/**
 * 去掉后段开头与前段尾部重复的部分。
 * @param {string} prev 前一段文本
 * @param {string} next 后一段文本
 * @param {number} minLen 公共子串达到该长度才认定为重复（默认 4 个字符）
 * @param {number} maxLen 公共子串超过该长度就不动（整段雷同，多半不是重叠）
 */
export function stripOverlap(prev, next, minLen = 4, maxLen = 20) {
  if (!prev || !next) return next
  const tailWindow = prev.slice(-Math.max(60, minLen * 6))
  const headWindow = next.slice(0, Math.max(60, minLen * 6))
  const { length, startA, startB } = longestCommonSubstring(tailWindow, headWindow)
  if (length < minLen || length > maxLen) return next
  // 只在头部切掉重复部分；公共子串若不在头部（startB > 0），说明不是重复前缀，不动
  if (startB !== 0) return next
  // 公共子串必须一路吃到前段末尾，否则不是边界上的重叠
  if (startA + length !== tailWindow.length) return next
  const rest = next.slice(length)
  // 去掉重复后如果整段都被吃掉了，保留原文，避免丢内容
  return rest.trim().length > 0 ? rest : next
}

/**
 * 合并一串识别段文本：相邻段之间去掉重叠重复字，每段自成一个自然段落，段间空一行。
 * 不做时间戳，段落边界即识别段的自然停顿。
 * @param {string[]} segments
 * @returns {string}
 */
export function mergeSegments(segments, minLen = 4) {
  const paragraphs = []
  let prev = ''
  for (const raw of segments) {
    const seg = (raw || '').trim()
    if (!seg) continue
    const cleaned = stripOverlap(prev, seg, minLen)
    paragraphs.push(cleaned.trim())
    prev = seg
  }
  return paragraphs.join('\n\n')
}
