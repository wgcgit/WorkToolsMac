import { EventEmitter } from 'node:events'
import crypto from 'node:crypto'

/**
 * 全局串行任务队列：同一时间只跑一个任务，跨应用也串行。
 * 队列上限 20，超出提示队列已满。
 */
export const MAX_QUEUE = 20

const jobs = new Map()
const pending = []
const emitter = new EventEmitter()
emitter.setMaxListeners(0)

let running = false

function newId() {
  return crypto.randomBytes(8).toString('hex')
}

function snapshot(job) {
  return {
    id: job.id,
    type: job.type,
    app: job.app,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    message: job.message,
    meta: job.meta || null,
    result: job.result,
    error: job.error,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt
  }
}

function emit(job) {
  emitter.emit('job', snapshot(job))
}

export function getJob(id) {
  const job = jobs.get(id)
  return job ? snapshot(job) : null
}

export function listJobs() {
  return Array.from(jobs.values()).map(snapshot)
}

/** 当前在跑的任务（首页卡片角标用） */
export function currentJob() {
  for (const job of jobs.values()) {
    if (job.status === 'running' || job.status === 'validating') return snapshot(job)
  }
  return null
}

export function subscribe(listener) {
  emitter.on('job', listener)
  return () => emitter.off('job', listener)
}

/**
 * 入队一个任务。
 * @param {{type: string, app: string, run: (ctx) => Promise<any>, validate?: (ctx)=>Promise<any>}} spec
 */
export function enqueue(spec) {
  const queued = pending.length + (running ? 1 : 0)
  if (queued >= MAX_QUEUE) {
    const err = new Error('队列已满，请稍后再试')
    err.code = 'QUEUE_FULL'
    throw err
  }
  const job = {
    id: newId(),
    type: spec.type,
    app: spec.app,
    status: 'queued',
    stage: '排队中',
    progress: 0,
    message: '',
    result: null,
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
    controller: new AbortController(),
    run: spec.run,
    validate: spec.validate
  }
  jobs.set(job.id, job)
  emit(job)
  pending.push(job)
  queueMicrotask(drain)
  return snapshot(job)
}

async function drain() {
  if (running) return
  const job = pending.shift()
  if (!job) return
  running = true
  try {
    job.status = 'validating'
    job.stage = '校验中'
    job.progress = 0
    emit(job)

    if (job.validate) {
      await job.validate({ signal: job.controller.signal, update: (patch) => patchJob(job, patch) })
    }
    if (job.controller.signal.aborted) throw abortError()

    job.status = 'running'
    job.stage = job.stage === '校验中' ? '处理中' : job.stage
    emit(job)

    const result = await job.run({
      signal: job.controller.signal,
      update: (patch) => patchJob(job, patch),
      setProgress: (p, stage) => patchJob(job, { progress: p, stage }),
      setMessage: (m) => patchJob(job, { message: m })
    })

    if (job.controller.signal.aborted) throw abortError()

    job.status = 'done'
    job.stage = '已完成'
    job.progress = 1
    job.result = result ?? null
    job.finishedAt = Date.now()
  } catch (err) {
    job.finishedAt = Date.now()
    const aborted =
      (err && (err.code === 'ABORTED' || err.name === 'AbortError')) || job.controller.signal.aborted
    if (aborted) {
      job.status = 'cancelled'
      job.stage = '已取消'
      job.message = '已取消'
    } else {
      job.status = 'error'
      job.stage = '失败'
      job.error = {
        message: err?.message || '处理失败',
        detail: err?.stderr ? String(err.stderr).slice(-800) : ''
      }
    }
  } finally {
    running = false
    emit(job)
    if (pending.length) queueMicrotask(drain)
  }
}

function patchJob(job, patch) {
  Object.assign(job, patch)
  emit(job)
}

function abortError() {
  const err = new Error('已取消')
  err.code = 'ABORTED'
  return err
}

export function cancelJob(id) {
  const job = jobs.get(id)
  if (!job) return false
  if (job.status === 'queued') {
    const idx = pending.indexOf(job)
    if (idx >= 0) pending.splice(idx, 1)
    job.status = 'cancelled'
    job.stage = '已取消'
    job.finishedAt = Date.now()
    emit(job)
    return true
  }
  if (job.status === 'running' || job.status === 'validating') {
    job.controller.abort()
    return true
  }
  return false
}

/** 清理已完成的历史任务（保留最近 50 条） */
export function prune() {
  const done = Array.from(jobs.values())
    .filter((j) => j.status === 'done' || j.status === 'error' || j.status === 'cancelled')
    .sort((a, b) => a.finishedAt - b.finishedAt)
  while (done.length > 50) {
    const job = done.shift()
    jobs.delete(job.id)
  }
}
