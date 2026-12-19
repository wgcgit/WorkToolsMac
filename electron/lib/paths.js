import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

/** 源文件名换成目标扩展名，不带目录 */
export function targetName(srcPath, ext) {
  const base = path.basename(srcPath, path.extname(srcPath))
  return `${base}${ext}`
}

/**
 * 同名已存在时追加下划线和序号：a.mp3 -> a_1.mp3 -> a_2.mp3
 * 始终返回一个不存在的路径（不覆盖已有文件）。
 */
export function uniqueOutputPath(srcPath, ext, existsFn = fs.existsSync) {
  const dir = path.dirname(srcPath)
  const name = targetName(srcPath, ext)
  let candidate = path.join(dir, name)
  if (!existsFn(candidate)) return candidate
  const stem = path.basename(srcPath, path.extname(srcPath))
  let i = 1
  while (i < 10000) {
    candidate = path.join(dir, `${stem}_${i}${ext}`)
    if (!existsFn(candidate)) return candidate
    i += 1
  }
  throw new Error(`无法为 ${srcPath} 找到可用的输出文件名`)
}

/**
 * 视频压缩的产物路径：<原名>_压缩.mp4。
 *
 * 默认落在源视频旁边（跟另外两个媒体工具一致）；给了 targetDir 就落那儿。
 * 同名已存在时按 uniqueOutputPath 的规矩加序号，绝不覆盖已有文件。
 */
export function compressOutputPath(srcPath, targetDir = '', existsFn = fs.existsSync) {
  const dir = targetDir || path.dirname(srcPath)
  const stem = path.basename(srcPath, path.extname(srcPath))
  return uniqueOutputPath(path.join(dir, `${stem}_压缩.mp4`), '.mp4', existsFn)
}

/** 系统临时目录下的本应用独立子目录 */
export function workTempDir() {
  const base = path.join(os.tmpdir(), 'worktools-mac-tasks')
  fs.mkdirSync(base, { recursive: true })
  return base
}

/** 单个任务的工作目录，结束/取消/异常时整目录删除 */
export function taskTempDir(taskId) {
  const dir = path.join(workTempDir(), taskId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function rmDirSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    /* 清理失败不阻断主流程 */
  }
}
