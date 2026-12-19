/**
 * 视频转音频 / 音视频文案提取
 *
 * 沿用 WorkTools2 的页面组织方式（renderXxxPage 返回 HTML 字符串，
 * setupXxxPage 绑定事件），后端能力通过 preload 暴露的 window.wt 调用。
 */

const MEDIA_EXT_HINT = '支持 mp4 / mov / mkv / avi / mp3 / wav / m4a / flac'

const QUALITY_PRESETS = [
  { id: 'standard', name: '标准', meta: '16 kHz · 单声道 · 64 kbps' },
  { id: 'high', name: '高音质', meta: '44.1 kHz · 立体声 · 192 kbps' }
]

const MediaState = {
  videoToAudio: {
    file: null,
    quality: 'standard',
    jobId: null,
    job: null,
    error: '',
    outputDir: ''
  },
  audioToText: {
    file: null,
    jobId: null,
    job: null,
    error: '',
    text: '',
    issues: [],
    edited: false,
    outputDir: '',
    terms: [],
    showTerms: false,
    termInput: ''
  },
  // 本地识别模型状态（打包后没法跑 npm 脚本，得在应用里下）
  models: null,
  modelsUnsub: null
}

// 任务状态由主进程推送，这里统一收口
let mediaJobUnsub = null

// 菜单「文件 > 打开…」：在媒体页上就是选文件，别的页面回首页
window.wt?.onMenuOpen?.(() => {
  const tool = currentMediaTool()
  if (tool === 'video-to-audio' || tool === 'audio-to-text') {
    pickMediaFile(tool)
  } else if (tool === 'video-compress') {
    pickCompressFile()
  } else {
    window.navigateTo?.('home')
  }
})

/** 拉一次模型状态，并把下载进度挂上 */
async function refreshModels() {  try {
    const status = await window.wt.getModels()
    const prev = MediaState.models
    MediaState.models = {
      ...status,
      downloading: prev?.downloading || false,
      got: prev?.got || 0,
      total: prev?.total || 0,
      currentLabel: prev?.currentLabel || '',
      error: prev?.error || ''
    }
  } catch (err) {
    MediaState.models = {
      allReady: false,
      files: [],
      modelsDir: '',
      error: err.message
    }
  }
}

function ensureModelsSubscription() {
  if (MediaState.modelsUnsub) return
  MediaState.modelsUnsub = window.wt.onModelsProgress((progress) => {
    const m = MediaState.models
    if (!m) return
    if (progress.phase === 'start') {
      m.downloading = true
      m.got = 0
      m.total = progress.total || 0
      m.currentLabel = (m.files.find((f) => f.id === progress.id) || {}).label || '正在下载识别模型'
      m.error = ''
    } else if (progress.phase === 'download') {
      m.got = progress.got || 0
      m.total = progress.total || m.total
    }
    refreshMediaPage()
  })
}

async function downloadModels() {
  const m = MediaState.models
  if (m) {
    m.downloading = true
    m.error = ''
    m.got = 0
  }
  refreshMediaPage()
  try {
    const res = await window.wt.downloadModels()
    await refreshModels()
    if (MediaState.models) MediaState.models.downloading = false
  } catch (err) {
    await refreshModels()
    if (MediaState.models) {
      MediaState.models.downloading = false
      MediaState.models.error = err.message
    }
  }
  refreshMediaPage()
}

function ensureJobSubscription() {
  if (mediaJobUnsub) return
  mediaJobUnsub = window.wt.onJob((job) => {
    const vta = MediaState.videoToAudio
    const att = MediaState.audioToText
    const cmp = window.CompressState
    if (vta.jobId === job.id) {
      vta.job = job
    } else if (att.jobId === job.id) {
      att.job = job
      if (job.status === 'done' && typeof job.result?.text === 'string') {
        att.text = job.result.text
        att.issues = job.result.issues || []
      }
    } else if (cmp && cmp.jobId === job.id) {
      cmp.job = job
    } else {
      return
    }
    refreshMediaPage()
  })
}

function formatSize(bytes) {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const gb = bytes / 1024 / 1024 / 1024
  if (gb >= 1) return `${gb.toFixed(2)} GB`
  const mb = bytes / 1024 / 1024
  if (mb >= 1) return `${mb.toFixed(1)} MB`
  return `${(bytes / 1024).toFixed(0)} KB`
}

function formatDuration(sec) {
  if (!sec) return '--:--'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** 预计耗时：按 1 小时音频 2~5 分钟估算 */
function estimateMinutes(durationSec) {
  if (!durationSec) return ''
  const hours = durationSec / 3600
  const lo = Math.max(1, Math.round(hours * 2))
  const hi = Math.max(2, Math.round(hours * 5))
  return `预计耗时 ${lo}~${hi} 分钟`
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function mediaToast(message) {
  if (typeof window.showError === 'function') {
    window.showError(message)
  } else {
    console.error(message)
  }
}

/* ============ 通用片段 ============ */

function renderMediaDropZone(tool) {
  return `
    <div class="drop-zone" data-dropzone>
      <svg class="drop-zone-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
        <polyline points="17 8 12 3 7 8"/>
        <line x1="12" y1="3" x2="12" y2="15"/>
      </svg>
      <div class="drop-zone-text">点击选择文件，或把文件拖到这里</div>
      <div class="drop-zone-hint">${MEDIA_EXT_HINT}</div>
    </div>
  `
}

function renderMediaProgress(job) {
  const percent = Math.round((job.progress || 0) * 100)
  return `
    <div class="media-card">
      <div class="media-progress-head">
        <span data-stage>${escapeHtml(job.stage || '处理中')}</span>
        <span>${percent}%</span>
      </div>
      <div class="media-progress-track">
        <div class="media-progress-fill" style="width: ${percent}%"></div>
      </div>
      ${renderMediaProgressMeta(job)}
      <div class="media-actions">
        <button class="btn btn-secondary" data-cancel>取消</button>
      </div>
    </div>
  `
}

/**
 * 进度下面那行小字：已处理到哪、预计还要多久。
 *
 * 「预计还需」是按已用时推的：还剩的比例 × 已经花掉的时间。
 * 进度太小（<5%）时这个外推很不准，就不显示，免得给一个假数字。
 */
function renderMediaProgressMeta(job) {
  const duration = Number(job.meta?.duration) || 0
  if (!duration) return ''
  const progress = Math.min(1, Math.max(0, Number(job.progress) || 0))
  const processed = progress * duration
  const elapsed = job.createdAt ? Math.max(0, (Date.now() - job.createdAt) / 1000) : 0
  const eta = progress >= 0.05 ? ((1 - progress) * elapsed) / progress : null
  return `
    <div class="media-progress-meta">
      <span>已处理 ${formatClock(processed)} / ${formatClock(duration)}</span>
      ${eta !== null ? `<span>预计还需 ${formatClock(eta)}</span>` : ''}
    </div>
  `
}

/**
 * 时钟格式（分:秒）。
 *
 * 跟媒体页那个 formatDuration 的区别：0 秒这里要显示「00:00」，不能是「--:--」——
 * 进度刚开始时「已处理 00:00 / 00:30」才对，「--:--」看着像是出了错。
 */
function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const m = Math.floor(s / 60)
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function renderMediaResult(job, options) {
  const result = job.result || {}
  const noSpeech = result.noSpeech
  return `
    <div class="media-card">
      <div class="media-result">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"/>
        </svg>
        ${noSpeech ? '没有检测到说话内容，没有生成文件' : escapeHtml(options.successText)}
      </div>
      ${result.outputPath ? `<div class="media-path">${escapeHtml(result.outputPath)}</div>` : ''}
      <div class="media-actions">
        ${result.outputPath
          ? `<button class="btn" data-reveal="${escapeHtml(result.outputPath)}">${escapeHtml(options.revealText)}</button>`
          : ''}
        <button class="btn btn-secondary" data-again>${escapeHtml(options.againText)}</button>
        <button class="btn btn-secondary" data-reset>换一个文件</button>
      </div>
    </div>
  `
}

function renderMediaError(job, options) {
  const cancelled = job.status === 'cancelled'
  return `
    <div class="media-card">
      <div class="media-error">${escapeHtml(
        cancelled ? options.cancelledText : job.error?.message || '处理失败'
      )}</div>
      <div class="media-actions">
        <button class="btn" data-retry>重试</button>
        <button class="btn btn-secondary" data-reset>换一个文件</button>
      </div>
    </div>
  `
}

/* ============ 视频转音频 ============ */

function renderVideoToAudioPage() {
  const state = MediaState.videoToAudio
  const job = state.job
  const busy = job && ['queued', 'validating', 'running'].includes(job.status)

  let body = ''
  if (!state.file && !busy) {
    body = renderMediaDropZone('video-to-audio')
  } else if (busy) {
    body = renderMediaProgress(job)
  } else if (job && job.status === 'done') {
    body = renderMediaResult(job, {
      successText: '转换完成',
      revealText: '在访达中显示',
      againText: '再转一个',
      cancelledText: '已取消，没有留下半成品'
    })
  } else if (job && (job.status === 'error' || job.status === 'cancelled')) {
    body = renderMediaError(job, {
      cancelledText: '已取消，没有留下半成品'
    })
  } else if (state.file) {
    const info = state.file.info || {}
    const estimate =
      job?.meta?.estimatedSize ||
      (info.duration
        ? Math.round((Number(state.quality === 'high' ? 192 : 64) * 1000 * info.duration) / 8)
        : 0)
    body = `
      <div class="media-card">
        <div class="media-row">
          <span class="media-file-name">${escapeHtml(state.file.name)}</span>
          <span class="media-file-meta">${formatDuration(info.duration)} · ${formatSize(info.size)}</span>
        </div>
        <div class="media-path">${escapeHtml(state.file.path)}</div>

        <div class="media-presets">
          ${QUALITY_PRESETS.map(
            (p) => `
            <button class="media-preset ${state.quality === p.id ? 'active' : ''}" data-quality="${p.id}" ${busy ? 'disabled' : ''}>
              <span class="media-preset-name">${p.name}</span>
              <span class="media-preset-meta">${p.meta}</span>
            </button>`
          ).join('')}
        </div>

        <div class="media-note">预计输出体积约 ${formatSize(estimate)}</div>

        <div class="media-row">
          <span class="media-note">输出目录：${escapeHtml(state.outputDir || '与源文件同目录（默认）')}</span>
          <span class="media-actions">
            <button class="btn btn-secondary" data-pick-dir>选择目录</button>
            ${state.outputDir ? '<button class="btn btn-secondary" data-reset-dir>恢复默认</button>' : ''}
          </span>
        </div>

        ${state.error ? `<div class="media-error">${escapeHtml(state.error)}</div>` : ''}

        <div class="media-actions">
          <button class="btn" data-start>开始转换</button>
          <button class="btn btn-secondary" data-reset>移除</button>
        </div>
      </div>
    `
  }

  return `
    <button class="back-btn" onclick="navigateTo('home')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="19" y1="12" x2="5" y2="12"/>
        <polyline points="12 19 5 12 12 5"/>
      </svg>
      返回首页
    </button>
    <div class="media-page" data-page="video-to-audio">
      <div class="media-head">
        <h2 class="media-title">视频转音频</h2>
        <p class="media-desc">本地转码成 mp3，文件不出本机，产物落在源文件同目录</p>
      </div>
      ${body}
    </div>
  `
}

function setupVideoToAudioPage() {
  const state = MediaState.videoToAudio
  ensureJobSubscription()

  const dropZone = document.querySelector('[data-dropzone]')
  if (dropZone) {
    dropZone.addEventListener('click', () => pickMediaFile('video-to-audio'))
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault()
      dropZone.classList.add('drag-over')
    })
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'))
    dropZone.addEventListener('drop', async (e) => {
      e.preventDefault()
      dropZone.classList.remove('drag-over')
      const file = e.dataTransfer?.files?.[0]
      if (!file) return
      const filePath = window.wt.getPathForFile ? window.wt.getPathForFile(file) : ''
      if (!filePath) {
        mediaToast('拿不到这个文件的路径，请用「点击选择文件」')
        return
      }
      selectMediaFile('video-to-audio', { path: filePath, name: file.name, size: file.size })
    })
  }

  document.querySelectorAll('[data-quality]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.quality = btn.dataset.quality
      refreshMediaPage()
    })
  })

  const pickDirBtn = document.querySelector('[data-pick-dir]')
  if (pickDirBtn) {
    pickDirBtn.addEventListener('click', async () => {
      try {
        const res = await window.wt.pickDir({ title: '选择输出目录' })
        if (!res?.path) return
        state.outputDir = res.path
        await window.wt.saveSettings({ outputDir: res.path })
        refreshMediaPage()
      } catch (err) {
        mediaToast(err.message)
      }
    })
  }

  const resetDirBtn = document.querySelector('[data-reset-dir]')
  if (resetDirBtn) {
    resetDirBtn.addEventListener('click', async () => {
      state.outputDir = ''
      await window.wt.saveSettings({ outputDir: '' }).catch(() => {})
      refreshMediaPage()
    })
  }

  const startBtn = document.querySelector('button[data-start]')
  if (startBtn) {
    startBtn.addEventListener('click', () => startConvert())
  }

  const cancelBtn = document.querySelector('[data-cancel]')
  if (cancelBtn) {
    cancelBtn.addEventListener('click', async () => {
      if (state.jobId) await window.wt.cancelJob(state.jobId).catch(() => {})
    })
  }

  const retryBtn = document.querySelector('[data-retry]')
  if (retryBtn) {
    retryBtn.addEventListener('click', () => startConvert())
  }

  const againBtn = document.querySelector('[data-again]')
  if (againBtn) {
    againBtn.addEventListener('click', () => startConvert())
  }

  const resetBtn = document.querySelector('[data-reset]')
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.file = null
      state.job = null
      state.jobId = null
      state.error = ''
      refreshMediaPage()
    })
  }

  const revealBtn = document.querySelector('[data-reveal]')
  if (revealBtn) {
    revealBtn.addEventListener('click', async () => {
      await window.wt.reveal(revealBtn.dataset.reveal).catch(() => {})
    })
  }
}

async function startConvert() {
  const state = MediaState.videoToAudio
  if (!state.file) return
  state.error = ''
  refreshMediaPage()
  try {
    const job = await window.wt.startConvert({
      path: state.file.path,
      quality: state.quality,
      outputDir: state.outputDir
    })
    state.jobId = job.id
    state.job = job
    // 入队瞬间的状态可能早于这次调用返回，补一次同步
    await syncJob(state)
  } catch (err) {
    state.error = err.message
  }
  refreshMediaPage()
}

/* ============ 音视频文案提取 ============ */

function renderAudioToTextPage() {
  const state = MediaState.audioToText
  const job = state.job
  const busy = job && ['queued', 'validating', 'running'].includes(job.status)

  let body = ''
  if (!state.file && !busy) {
    body = renderMediaDropZone('audio-to-text')
  } else if (busy) {
    body = renderMediaProgress(job)
  } else if (job && job.status === 'done') {
    body = renderMediaResult(job, {
      successText: '提取完成',
      revealText: '在访达中显示',
      againText: '再提取一个',
      cancelledText: '已取消，没有留下半截文件'
    })
    if (state.text) {
      body += `
        <div class="media-card">
          <div class="media-note">文稿预览：点一下高亮的词可以替换成术语表里的写法。</div>
          <div class="media-text" data-text-preview>${renderHighlightedText(state.text, state.issues)}</div>
          ${
            state.edited && job.result?.outputPath
              ? `<div class="media-actions">
                   <button class="btn" data-save>保存修改到文件</button>
                   <span class="media-note" data-save-state></span>
                 </div>`
              : ''
          }
        </div>
      `
    }
  } else if (job && (job.status === 'error' || job.status === 'cancelled')) {
    body = renderMediaError(job, {
      cancelledText: '已取消，没有留下半截文件'
    })
  } else if (state.file) {
    const info = state.file.info || {}
    body = `
      <div class="media-card">
        <div class="media-row">
          <span class="media-file-name">${escapeHtml(state.file.name)}</span>
          <span class="media-file-meta">${formatDuration(info.duration)} · ${escapeHtml(estimateMinutes(info.duration))}</span>
        </div>
        <div class="media-path">${escapeHtml(state.file.path)}</div>

        <div class="media-row">
          <span class="media-note">输出目录：${escapeHtml(state.outputDir || '与源文件同目录（默认）')}</span>
          <span class="media-actions">
            <button class="btn btn-secondary" data-pick-dir>选择目录</button>
            ${state.outputDir ? '<button class="btn btn-secondary" data-reset-dir>恢复默认</button>' : ''}
          </span>
        </div>

        ${state.error ? `<div class="media-error">${escapeHtml(state.error)}</div>` : ''}

        <div class="media-actions">
          <button class="btn" data-start>开始提取</button>
          <button class="btn btn-secondary" data-reset>移除</button>
        </div>
      </div>
    `
  }

  const termsBox = state.showTerms
    ? `
      <div class="media-card">
        <div class="media-note">
          识别完成后按术语表做拼音近似匹配，把疑似写错的词高亮出来，由你点一下替换。
        </div>
        <div class="media-terms">
          <div class="media-term-row">
            <input class="media-term-input" data-term-input placeholder="例如：张伟" value="${escapeHtml(state.termInput)}">
            <button class="btn btn-secondary" data-term-add>添加</button>
          </div>
          ${state.terms
            .map(
              (t, i) => `
            <div class="media-term-item">
              <span>${escapeHtml(t.correct)}</span>
              <button class="btn btn-secondary" data-term-remove="${i}">移除</button>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `
    : ''

  const modelsBox = renderModelsBox()

  return `
    <button class="back-btn" onclick="navigateTo('home')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="19" y1="12" x2="5" y2="12"/>
        <polyline points="12 19 5 12 12 5"/>
      </svg>
      返回首页
    </button>
    <div class="media-page" data-page="audio-to-text">
      <div class="media-head">
        <h2 class="media-title">音视频文案提取</h2>
        <p class="media-desc">本地识别语音，输出一份纯文稿 txt，文件不出本机</p>
      </div>
      ${modelsBox}
      <div class="media-row">
        <span></span>
        <button class="btn btn-secondary" data-toggle-terms>术语表（${state.terms.length}）</button>
      </div>
      ${termsBox}
      ${body}
    </div>
  `
}

/**
 * 本地模型状态。
 * 打包成 .app 之后用户没法跑 npm 脚本，所以模型得能在应用里下载。
 */
function renderModelsBox() {
  const m = MediaState.models
  if (!m) return ''

  if (m.downloading) {
    const pct = m.total > 0 ? Math.min(100, Math.round((m.got / m.total) * 100)) : 0
    const label = m.currentLabel || '正在下载识别模型'
    return `
      <div class="media-card" data-models>
        <div class="media-note">${escapeHtml(label)}…</div>
        <div class="media-progress-track"><div class="media-progress-fill" style="width:${pct}%"></div></div>
        <div class="media-note">${m.total > 0 ? `${formatSize(m.got)} / ${formatSize(m.total)}` : '正在连接下载源…'}</div>
      </div>
    `
  }

  if (m.allReady) {
    return `
      <div class="media-card" data-models>
        <div class="media-note">本地识别模型已就绪，全程离线识别，文件不出本机。</div>
      </div>
    `
  }

  const missing = m.files.filter((f) => !f.ready)
  return `
    <div class="media-card" data-models>
      <div class="media-note">还没有本地识别模型，第一次使用需要下载一次（约 230 MB，之后离线可用）。</div>
      <ul class="media-model-list">
        ${missing
          .map(
            (f) => `<li>${escapeHtml(f.label)}${f.size > 0 ? `（已下载 ${formatSize(f.size)}）` : ''}</li>`
          )
          .join('')}
      </ul>
      ${m.error ? `<div class="media-error">${escapeHtml(m.error)}</div>` : ''}
      <div class="media-actions">
        <button class="btn" data-download-models>下载模型</button>
      </div>
      <div class="media-note">模型存放在 ${escapeHtml(m.modelsDir || '')}</div>
    </div>
  `
}

/**
 * 文稿 + 疑似错词高亮（点击高亮块替换）
 * 后端给的 start/end 是按「字符」（码点）算的，这里也按码点切，
 * 免得 emoji 之类的多字节字符把高亮位置带偏。
 */
function renderHighlightedText(text, issues) {
  if (!issues?.length) return escapeHtml(text)
  const chars = Array.from(text)
  let out = ''
  let cursor = 0
  issues.forEach((issue) => {
    if (issue.start < cursor) return
    out += escapeHtml(chars.slice(cursor, issue.start).join(''))
    out += `<mark data-issue-start="${issue.start}" data-issue-end="${issue.end}" data-issue-suggestion="${escapeHtml(
      issue.suggestion
    )}" title="点击替换为「${escapeHtml(issue.suggestion)}」">${escapeHtml(
      chars.slice(issue.start, issue.end).join('')
    )}</mark>`
    cursor = issue.end
  })
  out += escapeHtml(chars.slice(cursor).join(''))
  return out
}

function setupAudioToTextPage() {
  const state = MediaState.audioToText
  ensureJobSubscription()
  ensureModelsSubscription()
  if (!MediaState.models) {
    refreshModels().then(() => refreshMediaPage())
  }

  const dropZone = document.querySelector('[data-dropzone]')
  if (dropZone) {
    dropZone.addEventListener('click', () => pickMediaFile('audio-to-text'))
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault()
      dropZone.classList.add('drag-over')
    })
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'))
    dropZone.addEventListener('drop', async (e) => {
      e.preventDefault()
      dropZone.classList.remove('drag-over')
      const file = e.dataTransfer?.files?.[0]
      if (!file) return
      const filePath = window.wt.getPathForFile ? window.wt.getPathForFile(file) : ''
      if (!filePath) {
        mediaToast('拿不到这个文件的路径，请用「点击选择文件」')
        return
      }
      selectMediaFile('audio-to-text', { path: filePath, name: file.name, size: file.size })
    })
  }

  const toggleTermsBtn = document.querySelector('[data-toggle-terms]')
  if (toggleTermsBtn) {
    toggleTermsBtn.addEventListener('click', () => {
      state.showTerms = !state.showTerms
      refreshMediaPage()
    })
  }

  const termInput = document.querySelector('[data-term-input]')
  if (termInput) {
    termInput.addEventListener('input', (e) => {
      state.termInput = e.target.value
    })
    termInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addTerm()
    })
  }

  const addTermBtn = document.querySelector('[data-term-add]')
  if (addTermBtn) {
    addTermBtn.addEventListener('click', () => addTerm())
  }

  document.querySelectorAll('[data-term-remove]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.termRemove)
      state.terms = state.terms.filter((_, i) => i !== idx)
      await window.wt.saveTerms(state.terms).catch(() => {})
      refreshMediaPage()
    })
  })

  const pickDirBtn = document.querySelector('[data-pick-dir]')
  if (pickDirBtn) {
    pickDirBtn.addEventListener('click', async () => {
      try {
        const res = await window.wt.pickDir({ title: '选择输出目录' })
        if (!res?.path) return
        state.outputDir = res.path
        await window.wt.saveSettings({ outputDir: res.path })
        refreshMediaPage()
      } catch (err) {
        mediaToast(err.message)
      }
    })
  }

  const resetDirBtn = document.querySelector('[data-reset-dir]')
  if (resetDirBtn) {
    resetDirBtn.addEventListener('click', async () => {
      state.outputDir = ''
      await window.wt.saveSettings({ outputDir: '' }).catch(() => {})
      refreshMediaPage()
    })
  }

  const startBtn = document.querySelector('button[data-start]')
  if (startBtn) {
    startBtn.addEventListener('click', () => startTranscribe())
  }

  const modelsBtn = document.querySelector('[data-download-models]')
  if (modelsBtn) {
    modelsBtn.addEventListener('click', () => downloadModels())
  }

  const cancelBtn = document.querySelector('[data-cancel]')
  if (cancelBtn) {
    cancelBtn.addEventListener('click', async () => {
      if (state.jobId) await window.wt.cancelJob(state.jobId).catch(() => {})
    })
  }

  const retryBtn = document.querySelector('[data-retry]')
  if (retryBtn) {
    retryBtn.addEventListener('click', () => startTranscribe())
  }

  const againBtn = document.querySelector('[data-again]')
  if (againBtn) {
    againBtn.addEventListener('click', () => startTranscribe())
  }

  const resetBtn = document.querySelector('[data-reset]')
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.file = null
      state.job = null
      state.jobId = null
      state.error = ''
      state.text = ''
      state.edited = false
      refreshMediaPage()
    })
  }

  const revealBtn = document.querySelector('[data-reveal]')
  if (revealBtn) {
    revealBtn.addEventListener('click', async () => {
      await window.wt.reveal(revealBtn.dataset.reveal).catch(() => {})
    })
  }

  document.querySelectorAll('[data-text-preview] mark').forEach((mark) => {
    mark.addEventListener('click', () => {
      const start = Number(mark.dataset.issueStart)
      const end = Number(mark.dataset.issueEnd)
      const suggestion = mark.dataset.issueSuggestion
      const chars = Array.from(state.text)
      state.text =
        chars.slice(0, start).join('') + suggestion + chars.slice(end).join('')
      state.edited = true
      // 替换之后原文的字符位置全变了，旧的高亮位置不能再用
      state.issues = []
      refreshMediaPage()
    })
  })

  const saveBtn = document.querySelector('[data-save]')
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const stateEl = document.querySelector('[data-save-state]')
      if (stateEl) stateEl.textContent = '保存中…'
      try {
        await window.wt.saveText(state.jobId, state.text)
        if (stateEl) stateEl.textContent = '已保存到文件'
        state.edited = false
      } catch (err) {
        if (stateEl) stateEl.textContent = err.message
      }
    })
  }
}

async function addTerm() {
  const state = MediaState.audioToText
  const correct = state.termInput.trim()
  if (!correct) return
  state.terms = [...state.terms, { correct, aliases: [] }]
  state.termInput = ''
  await window.wt.saveTerms(state.terms).catch(() => {})
  refreshMediaPage()
}

async function startTranscribe() {
  const state = MediaState.audioToText
  if (!state.file) return
  state.error = ''
  state.text = ''
  state.issues = []
  state.edited = false
  refreshMediaPage()
  try {
    const job = await window.wt.startTranscribe({
      path: state.file.path,
      outputDir: state.outputDir
    })
    state.jobId = job.id
    state.job = job
    await syncJob(state)
  } catch (err) {
    state.error = err.message
  }
  refreshMediaPage()
}

/** 补一次任务状态同步，避免漏掉入队时那一次推送 */
async function syncJob(state) {
  if (!state.jobId) return
  try {
    const job = await window.wt.getJob(state.jobId)
    if (!job) return
    state.job = job
    if (job.status === 'done' && typeof job.result?.text === 'string') {
      state.text = job.result.text
      state.issues = job.result.issues || []
    }
  } catch {
    /* 拿不到就算了，onJob 推送会补上 */
  }
}

/* ============ 公共流程 ============ */

async function pickMediaFile(tool) {
  try {
    const res = await window.wt.pickFiles({ title: '选择要处理的媒体文件' })
    const file = res?.paths?.[0]
    if (file) selectMediaFile(tool, file)
  } catch (err) {
    mediaToast(err.message)
  }
}

async function selectMediaFile(tool, picked) {
  const state = tool === 'video-to-audio' ? MediaState.videoToAudio : MediaState.audioToText
  state.error = ''
  state.file = null
  state.job = null
  state.jobId = null
  refreshMediaPage()
  try {
    const info = await window.wt.probe(picked.path)
    if (!info.hasAudio) {
      state.error = '这个文件里没有音频，换一个带音轨的文件'
      refreshMediaPage()
      return
    }
    state.file = { ...picked, info }
  } catch (err) {
    state.error = err.message || '文件无法解析，可能已损坏或受保护'
  }
  refreshMediaPage()
}

/** 任务状态变化时局部刷新当前页面 */
function refreshMediaPage() {
  if (typeof window.render === 'function') window.render()
}

/** 当前是哪个媒体工具（首页入口设置 AppState.currentTool） */
function currentMediaTool() {
  return typeof AppState !== 'undefined' ? AppState.currentTool : null
}

/** 页面分发：渲染 + 绑定 */
function renderMediaPage() {
  const tool = currentMediaTool()
  if (tool === 'video-to-audio') {
    return renderVideoToAudioPage()
  }
  if (tool === 'audio-to-text') {
    return renderAudioToTextPage()
  }
  if (tool === 'video-compress') {
    return renderVideoCompressPage()
  }
  return '<p>未知工具</p>'
}

function setupMediaPage() {
  const tool = currentMediaTool()
  if (tool === 'video-to-audio') {
    setupVideoToAudioPage()
  } else if (tool === 'audio-to-text') {
    setupAudioToTextPage()
  } else if (tool === 'video-compress') {
    setupVideoCompressPage()
  }
}

/** 首页进入工具 */
function startVideoToAudio() {
  MediaState.videoToAudio.error = ''
  AppState.currentTool = 'video-to-audio'
  AppState.currentPage = 'media'
  if (typeof window.render === 'function') window.render()
}

function startAudioToText() {
  MediaState.audioToText.error = ''
  AppState.currentTool = 'audio-to-text'
  AppState.currentPage = 'media'
  if (typeof window.render === 'function') window.render()
}
