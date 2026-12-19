const { contextBridge, ipcRenderer, webUtils } = require('electron')

/**
 * 渲染进程只能通过这一层跟主进程说话。
 * 通道名与 WorkTools（Windows 版）的 HTTP 接口一一对应，方便对照。
 */
contextBridge.exposeInMainWorld('wt', {
  // 运行环境
  envInfo: () => ipcRenderer.invoke('env:info'),

  // 原生对话框（macOS 上是 NSOpenPanel）
  pickFiles: (payload) => ipcRenderer.invoke('fs:pick-files', payload),
  pickDir: (payload) => ipcRenderer.invoke('fs:pick-dir', payload),
  reveal: (target) => ipcRenderer.invoke('fs:reveal', target),
  openPath: (target) => ipcRenderer.invoke('fs:open', target),

  // 拖拽进来的文件取真实路径（Electron 32 起 File.path 已被移除）
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },

  // 媒体探测
  probe: (target) => ipcRenderer.invoke('media:probe', target),

  // 任务
  startConvert: (payload) => ipcRenderer.invoke('jobs:convert', payload),
  startCompress: (payload) => ipcRenderer.invoke('jobs:compress', payload),
  startTranscribe: (payload) => ipcRenderer.invoke('jobs:transcribe', payload),
  getJob: (id) => ipcRenderer.invoke('jobs:get', id),
  cancelJob: (id) => ipcRenderer.invoke('jobs:cancel', id),
  saveText: (id, text) => ipcRenderer.invoke('jobs:save-text', { id, text }),

  // 设置与术语表
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  getTerms: () => ipcRenderer.invoke('terms:get'),
  saveTerms: (terms) => ipcRenderer.invoke('terms:save', terms),

  // 本地识别模型
  getModels: () => ipcRenderer.invoke('models:status'),
  downloadModels: () => ipcRenderer.invoke('models:download'),
  onModelsProgress: (callback) => {
    const handler = (_event, progress) => callback(progress)
    ipcRenderer.on('models:progress', handler)
    return () => ipcRenderer.removeListener('models:progress', handler)
  },

  // 任务事件推送（主进程 → 渲染进程）
  onJob: (callback) => {
    const handler = (_event, job) => callback(job)
    ipcRenderer.on('job:update', handler)
    return () => ipcRenderer.removeListener('job:update', handler)
  },

  // 菜单「文件 > 打开…」
  onMenuOpen: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('menu:open', handler)
    return () => ipcRenderer.removeListener('menu:open', handler)
  }
})
