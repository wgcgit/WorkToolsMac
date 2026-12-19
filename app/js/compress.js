/**
 * 视频压缩
 *
 * 与另外两个媒体工具同一套页面组织方式（renderXxxPage 返回 HTML 字符串，
 * setupXxxPage 绑定事件），后端能力通过 preload 暴露的 window.wt 调用。
 *
 * 换算规则（码率单位、分辨率下限、宽高取偶数…）不在这里写死，
 * 而是跟主进程共用 ../shared/compress.js 这一份 —— 界面显示的预估
 * 必须跟真正编码出来的结果一致，两边各写一份必然会漂。
 */

/** 视频压缩支持的文件类型（比另外两个工具窄，不含纯音频） */
const COMPRESS_EXT_HINT = '支持 mp4 / mov / mkv / avi / webm / m4v'

/** 码率下限（KB/s）。跟 shared/compress.js 里的 MIN_VIDEO_BITRATE_KBPS 一样 */
const MIN_BITRATE_FLOOR = 64

const CompressState = {
  file: null,          // { path, name, size, info }
  width: 0,            // 分辨率滑杆值（像素宽）
  bitrate: 0,          // 码率滑杆值（KB/s）
  // 用户手动拖过码率滑杆后，就以用户值为准，不再跟着分辨率自动变
  bitrateTouched: false,
  jobId: null,
  job: null,
  error: '',
  outputDir: ''
}

// 显式挂到 window 上：media.js 的任务订阅要读这里的 jobId
window.CompressState = CompressState

// 规则是 ES 模块（延迟执行），页面可能先渲染出来。
// 规则到位后重画一次，省得用户看到「还没加载好」。
window.addEventListener('compress-rules-ready', () => {
  if (typeof currentMediaTool === 'function' && currentMediaTool() === 'video-compress') {
    refreshMediaPage()
  }
})

/* ============ 页面 ============ */

function renderVideoCompressPage() {
  const state = CompressState
  const job = state.job
  const busy = job && ['queued', 'validating', 'running'].includes(job.status)

  let body = ''
  if (!state.file && !busy) {
    body = renderCompressDropZone()
  } else if (busy) {
    body = renderMediaProgress(job)
  } else if (job && job.status === 'done') {
    body = renderCompressResult(job)
  } else if (job && (job.status === 'error' || job.status === 'cancelled')) {
    body = renderMediaError(job, {
      cancelledText: '已取消，没有留下半成品'
    })
  } else if (state.file) {
    body = renderCompressParams(state)
  }

  return `
    <button class="back-btn" onclick="navigateTo('home')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="19" y1="12" x2="5" y2="12"/>
        <polyline points="12 19 5 12 12 5"/>
      </svg>
      返回首页
    </button>
    <div class="media-page" data-page="video-compress">
      <div class="media-head">
        <h2 class="media-title">视频压缩</h2>
        <p class="media-desc">降分辨率与码率，产物默认落在源视频目录，文件不出本机</p>
      </div>
      ${body}
    </div>
  `
}

function renderCompressDropZone() {
  return `
    <div class="drop-zone" data-dropzone>
      <svg class="drop-zone-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
        <polyline points="17 8 12 3 7 8"/>
        <line x1="12" y1="3" x2="12" y2="15"/>
      </svg>
      <div class="drop-zone-text">点击选择视频，或把视频拖到这里</div>
      <div class="drop-zone-hint">${COMPRESS_EXT_HINT}</div>
    </div>
  `
}

/** 参数页：原视频 vs 压缩后 + 两个滑杆 + 输出目录 */
function renderCompressParams(state) {
  const info = state.file.info || {}
  const derived = compressDerived(state)
  if (!derived) {
    return `
      <div class="media-card">
        <div class="media-error">换算规则还没加载好，稍等一下再试</div>
      </div>
    `
  }

  const tooSmall = Boolean(derived.displayW && derived.displayW < 160)
  // 码率滑杆的上限不能低于下限 —— 否则滑杆拖到头也还是被夹回下限，
  // 用户会看到「怎么拖都没反应」。
  const bitrateMax = Math.max(Math.round(derived.sourceKBps), MIN_BITRATE_FLOOR)

  return `
    <div class="media-card">
      <div class="media-row">
        <span class="media-file-name">${escapeHtml(state.file.name)}</span>
        <span class="media-file-meta">${formatDuration(info.duration)} · ${formatSize(info.size)}</span>
      </div>
      <div class="media-path">${escapeHtml(state.file.path)}</div>

      <div class="compress-compare">
        <div class="compress-compare-head">
          <span class="compress-compare-col"></span>
          <span class="compress-compare-col">原视频</span>
          <span class="compress-compare-col">压缩后</span>
        </div>
        <div class="compress-compare-row">
          <span class="compress-compare-label">大小</span>
          <span class="compress-compare-val">${formatSize(info.size)}</span>
          <span class="compress-compare-val" data-cmp="size">
            ${formatSize(derived.estimate)}<span class="compress-tag">估算</span>
          </span>
        </div>
        <div class="compress-compare-row">
          <span class="compress-compare-label">分辨率</span>
          <span class="compress-compare-val">${derived.displayW}×${derived.displayH}</span>
          <span class="compress-compare-val" data-cmp="res">${derived.outW}×${derived.outH}</span>
        </div>
        <div class="compress-compare-row">
          <span class="compress-compare-label">比特率</span>
          <span class="compress-compare-val">${formatBitrate(derived.sourceKBps)} KB/s</span>
          <span class="compress-compare-val" data-cmp="br">${formatBitrate(derived.effKBps)} KB/s</span>
        </div>
      </div>

      <div class="compress-slider-block">
        <div class="compress-slider-head">
          <span class="compress-slider-title">分辨率</span>
          <span class="compress-slider-value" data-cmp="res-value">${derived.outW}×${derived.outH}</span>
        </div>
        <input
          type="range"
          class="compress-slider"
          data-slider="width"
          min="0"
          max="${derived.displayW}"
          step="1"
          value="${state.width}"
          ${tooSmall ? 'disabled' : ''}
          aria-label="分辨率">
        <div class="compress-slider-foot">
          <span>0</span>
          <span>${tooSmall ? '源片尺寸过小，不做缩放' : `${derived.displayW}×${derived.displayH}（原始）`}</span>
        </div>
      </div>

      <div class="compress-slider-block">
        <div class="compress-slider-head">
          <span class="compress-slider-title">比特率</span>
          <span class="compress-slider-value" data-cmp="br-value">${formatBitrate(derived.effKBps)} KB/s</span>
        </div>
        <input
          type="range"
          class="compress-slider"
          data-slider="bitrate"
          min="0"
          max="${bitrateMax}"
          step="1"
          value="${state.bitrateTouched ? state.bitrate : Math.round(derived.autoKBps)}"
          aria-label="比特率">
        <div class="compress-slider-foot">
          <span>0</span>
          <span data-cmp="br-foot">${
            derived.bitrateUnknown
              ? '原视频比特率读不出来，按分辨率估了个默认值'
              : `${formatBitrate(derived.sourceKBps)} KB/s（原始）`
          }</span>
        </div>
        <div class="compress-note">
          <span data-cmp="br-note">${
            state.bitrateTouched
              ? '码率以你设的值为准。'
              : '码率跟着分辨率走：分辨率降一半，码率和预计体积跟着降一半。'
          }</span>
          <button class="compress-link" data-bitrate-auto${
            state.bitrateTouched ? '' : ' hidden'
          }>恢复自动</button>
        </div>
      </div>

      <div class="media-row">
        <span class="media-note">输出目录：${escapeHtml(state.outputDir || '与源视频同目录（默认）')}</span>
        <span class="media-actions">
          <button class="btn btn-secondary" data-pick-dir>选择目录</button>
          ${state.outputDir ? '<button class="btn btn-secondary" data-reset-dir>恢复默认</button>' : ''}
        </span>
      </div>

      ${state.error ? `<div class="media-error">${escapeHtml(state.error)}</div>` : ''}

      <div class="media-actions">
        <button class="btn" data-start>开始压缩</button>
        <button class="btn btn-secondary" data-reset>移除</button>
      </div>
    </div>
  `
}

/** 结果页：预览图 + 参数表 + 原视频对比 */
function renderCompressResult(job) {
  const r = job.result || {}
  const src = r.source || {}
  const rows = [
    ['文件名称', r.outputName || ''],
    ['分辨率', `${r.width || 0}×${r.height || 0}`],
    ['比特率', `${Math.round(r.bitrateKBps || 0)} KB/s`],
    ['大小', formatSize(r.size)],
    ['时长', formatDuration(r.duration)]
  ]

  return `
    <div class="media-card">
      <div class="media-result">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"/>
        </svg>
        压缩完成
      </div>
      ${r.thumbDataUrl ? `<img class="compress-thumb" src="${r.thumbDataUrl}" alt="压缩后视频的第一帧">` : ''}
      <dl class="compress-result-table">
        ${rows
          .map(
            ([label, value]) => `
          <div class="compress-result-row">
            <dt class="compress-result-label">${escapeHtml(label)}</dt>
            <dd class="compress-result-value">${escapeHtml(value)}</dd>
          </div>`
          )
          .join('')}
      </dl>

      <div class="compress-compare">
        <div class="compress-compare-head">
          <span class="compress-compare-col"></span>
          <span class="compress-compare-col">原视频</span>
          <span class="compress-compare-col">压缩后</span>
        </div>
        <div class="compress-compare-row">
          <span class="compress-compare-label">大小</span>
          <span class="compress-compare-val">${formatSize(src.size)}</span>
          <span class="compress-compare-val">${formatSize(r.size)}</span>
        </div>
        <div class="compress-compare-row">
          <span class="compress-compare-label">分辨率</span>
          <span class="compress-compare-val">${src.width || 0}×${src.height || 0}</span>
          <span class="compress-compare-val">${r.width || 0}×${r.height || 0}</span>
        </div>
        <div class="compress-compare-row">
          <span class="compress-compare-label">比特率</span>
          <span class="compress-compare-val">${Math.round(src.bitrateKBps || 0)} KB/s</span>
          <span class="compress-compare-val">${Math.round(r.bitrateKBps || 0)} KB/s</span>
        </div>
      </div>

      ${r.outputPath ? `<div class="media-path">${escapeHtml(r.outputPath)}</div>` : ''}
      <div class="media-actions">
        ${r.outputPath ? `<button class="btn" data-reveal="${escapeHtml(r.outputPath)}">在访达中显示</button>` : ''}
        <button class="btn btn-secondary" data-again>再压一个</button>
        <button class="btn btn-secondary" data-reset>换一个文件</button>
      </div>
    </div>
  `
}

/* ============ 换算（跟主进程共用一份规则） ============ */

/** 算出一份「压缩后」参数。规则不在这里写死 —— 跟主进程共用 shared/compress.js */
function compressDerived(state) {
  const info = state.file?.info
  const rules = window.CompressRules
  if (!info || !rules) return null
  return rules.deriveCompressPlan(info, state.width, state.bitrate, state.bitrateTouched)
}

/** 展示用的码率取整（规则同样来自 shared/compress.js） */
function formatBitrate(kbPerSec) {
  const rules = window.CompressRules
  return rules ? rules.formatBitrate(kbPerSec) : Math.round(Number(kbPerSec) || 0)
}

/**
 * 拖滑杆时只改需要改的那几处文字，不整页重画。
 * 整页重画会把正在拖的滑杆换掉，手感会断。
 */
function updateCompressPreview() {
  const state = CompressState
  const derived = compressDerived(state)
  if (!derived) return

  setText('[data-cmp="size"]', `${formatSize(derived.estimate)}`, true)
  setText('[data-cmp="res"]', `${derived.outW}×${derived.outH}`)
  setText('[data-cmp="br"]', `${formatBitrate(derived.effKBps)} KB/s`)
  setText('[data-cmp="res-value"]', `${derived.outW}×${derived.outH}`)
  setText('[data-cmp="br-value"]', `${formatBitrate(derived.effKBps)} KB/s`)

  // 码率没手动调过时，滑杆要跟着分辨率走
  const bitrateSlider = document.querySelector('[data-slider="bitrate"]')
  if (bitrateSlider && !state.bitrateTouched) {
    bitrateSlider.value = String(Math.round(derived.autoKBps))
  }
}

function setText(selector, text, keepTag) {
  const el = document.querySelector(selector)
  if (!el) return
  if (keepTag) {
    // 「估算」这个小标签要留着，只换前面的数字
    const tag = el.querySelector('.compress-tag')
    el.textContent = text
    if (tag) el.appendChild(tag)
    return
  }
  el.textContent = text
}

/* ============ 事件绑定 ============ */

function setupVideoCompressPage() {
  const state = CompressState
  ensureJobSubscription()

  const dropZone = document.querySelector('[data-dropzone]')
  if (dropZone) {
    dropZone.addEventListener('click', () => pickCompressFile())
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
      selectCompressFile({ path: filePath, name: file.name, size: file.size })
    })
  }

  const widthSlider = document.querySelector('[data-slider="width"]')
  if (widthSlider) {
    widthSlider.addEventListener('input', (e) => {
      state.width = Number(e.target.value)
      updateCompressPreview()
    })
  }

  const bitrateSlider = document.querySelector('[data-slider="bitrate"]')
  if (bitrateSlider) {
    bitrateSlider.addEventListener('input', (e) => {
      state.bitrate = Number(e.target.value)
      state.bitrateTouched = true
      updateCompressPreview()
      // 一旦手动拖过，「恢复自动」就该冒出来
      const autoBtn = document.querySelector('[data-bitrate-auto]')
      if (autoBtn) autoBtn.hidden = false
      const note = document.querySelector('[data-cmp="br-note"]')
      if (note) note.textContent = '码率以你设的值为准。'
    })
  }

  const autoBtn = document.querySelector('[data-bitrate-auto]')
  if (autoBtn) {
    autoBtn.addEventListener('click', () => {
      state.bitrateTouched = false
      refreshMediaPage()
    })
  }

  const pickDirBtn = document.querySelector('[data-pick-dir]')
  if (pickDirBtn) {
    pickDirBtn.addEventListener('click', async () => {
      try {
        const res = await window.wt.pickDir({ title: '选择输出目录' })
        if (!res?.path) return
        state.outputDir = res.path
        await window.wt.saveSettings({ compressOutputDir: res.path })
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
      await window.wt.saveSettings({ compressOutputDir: '' }).catch(() => {})
      refreshMediaPage()
    })
  }

  const startBtn = document.querySelector('button[data-start]')
  if (startBtn) {
    startBtn.addEventListener('click', () => startCompress())
  }

  const cancelBtn = document.querySelector('[data-cancel]')
  if (cancelBtn) {
    cancelBtn.addEventListener('click', async () => {
      if (state.jobId) await window.wt.cancelJob(state.jobId).catch(() => {})
    })
  }

  const retryBtn = document.querySelector('[data-retry]')
  if (retryBtn) {
    retryBtn.addEventListener('click', () => startCompress())
  }

  const againBtn = document.querySelector('[data-again]')
  if (againBtn) {
    againBtn.addEventListener('click', () => {
      state.file = null
      state.job = null
      state.jobId = null
      state.error = ''
      refreshMediaPage()
    })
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

/* ============ 流程 ============ */

async function pickCompressFile() {
  try {
    const res = await window.wt.pickFiles({ title: '选择要压缩的视频', kind: 'video' })
    const file = res?.paths?.[0]
    if (file) selectCompressFile(file)
  } catch (err) {
    mediaToast(err.message)
  }
}

async function selectCompressFile(picked) {
  const state = CompressState
  state.error = ''
  state.file = null
  state.job = null
  state.jobId = null
  refreshMediaPage()
  try {
    const info = await window.wt.probe(picked.path)
    if (!info.hasVideo) {
      state.error = '这个文件里没有视频轨，换一个带画面的文件'
      refreshMediaPage()
      return
    }
    state.file = { ...picked, info }
    state.width = info.displayWidth || info.videoWidth || 0
    state.bitrate = window.CompressRules
      ? window.CompressRules.kbpsToKBps(info.videoBitrateKbps)
      : Math.round((info.videoBitrateKbps || 0) / 8.192)
    state.bitrateTouched = false
  } catch (err) {
    state.error = err.message || '文件无法解析，可能已损坏或受保护'
  }
  refreshMediaPage()
}

async function startCompress() {
  const state = CompressState
  if (!state.file) return
  const derived = compressDerived(state)
  if (!derived) {
    state.error = '换算规则还没加载好，稍等一下再试'
    refreshMediaPage()
    return
  }
  state.error = ''
  refreshMediaPage()
  try {
    const job = await window.wt.startCompress({
      path: state.file.path,
      width: derived.outW,
      bitrateKBps: derived.effKBps,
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

/** 首页进入工具 */
function startVideoCompress() {
  CompressState.error = ''
  AppState.currentTool = 'video-compress'
  AppState.currentPage = 'media'
  if (typeof window.render === 'function') window.render()
  // 输出目录是记住的设置，进页面时把它读回来显示
  loadCompressOutputDir()
}

async function loadCompressOutputDir() {
  try {
    const settings = await window.wt.getSettings()
    if (settings?.compressOutputDir && !CompressState.outputDir) {
      CompressState.outputDir = settings.compressOutputDir
      refreshMediaPage()
    }
  } catch {
    /* 读不到就用默认（与源视频同目录） */
  }
}
