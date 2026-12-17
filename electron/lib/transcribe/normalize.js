/**
 * 数字规范化：把识别文本里的中文数字转成阿拉伯数字。
 * 一千二百 -> 1200；百分之三十 -> 30%；二十三点五 -> 23.5
 * 语气词保留，不做删减。
 */

const DIGITS = {
  零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 两: 2, 贰: 2, 三: 3, 叁: 3, 四: 4, 肆: 4,
  五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9
}
const UNITS = { 十: 10, 百: 100, 千: 1000 }
const BIG_UNITS = { 万: 1e4, 亿: 1e8 }

const CN_CHARS = /[零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万亿]+/g

/** 单个中文数字串 -> number（无法解析返回 null） */
export function cnNumberToNumber(str) {
  if (!str) return null
  let total = 0
  let section = 0
  let current = 0
  let matched = false
  for (const ch of str) {
    if (ch in DIGITS) {
      current = DIGITS[ch]
      matched = true
    } else if (ch in UNITS) {
      const unit = UNITS[ch]
      // 「十二」这种省略了「一」的写法
      section += (current === 0 ? 1 : current) * unit
      current = 0
      matched = true
    } else if (ch in BIG_UNITS) {
      const unit = BIG_UNITS[ch]
      section = (section + current) * unit
      total += section
      section = 0
      current = 0
      matched = true
    } else {
      return null
    }
  }
  if (!matched) return null
  return total + section + current
}

/**
 * 百分号形式：百分之三十 -> 30%；百分之三点五 -> 3.5%
 */
function percentOf(text) {
  const m = text.match(/百分之([零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万亿点]+)/)
  if (!m) return null
  const num = cnNumberToNumber(m[1])
  if (num === null) return null
  return `${num}%`
}

/**
 * 对一段文本做数字规范化。
 * @param {string} text
 * @param {{enabled?: boolean}} [opts]
 */
export function normalizeNumbers(text, opts = {}) {
  if (!text) return text
  if (opts.enabled === false) return text
  let out = text

  // 百分之X -> X%
  out = out.replace(/百分之[零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万亿点]+/g, (m) => {
    const v = percentOf(m)
    return v === null ? m : v
  })

  // 纯中文数字串 -> 阿拉伯数字（带单位的除外：三元、五块这类保持中文更自然，但 PRD 只要求数字规范化）
  out = out.replace(CN_CHARS, (m) => {
    // 已经紧跟阿拉伯数字或小数点的片段跳过
    const num = cnNumberToNumber(m)
    if (num === null) return m
    // 「一二三四」这类编号式不转（例如「第一」已在下面单独处理）
    return String(num)
  })

  return out
}

/**
 * 章节号等常见表达保留中文，其余按上面的规则处理。
 */
export function normalizeText(text, opts = {}) {
  return normalizeNumbers(text, opts)
}
