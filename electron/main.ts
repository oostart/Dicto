import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import {
  closeDatabase,
  createProject,
  deleteProject,
  getProject,
  initDatabase,
  insertSegments,
  listProjects,
  listSegments,
  mergeSegment,
  migrateProjectFolders,
  recordPractice,
  rewriteSourcePaths,
  saveRegion,
  splitSegment,
  updateSegment,
  updateSegmentTimes,
  updateSourcePath,
  verifyDatabase,
} from './db'
import { extractAudio } from './media'
import { buildPackPreview, exportPack, importPack } from './pack'
import { projectFolderName, projectFolderRelPath, safeFileName } from './paths'
import {
  compareDirs,
  copyDirWithProgress,
  deleteDirSafely,
  emptyDirSafely,
  isDirWritable,
  isSubPath,
  resolveDataDir,
  writeCustomDataDir,
} from './storage'
import { transcribeAudio } from './whisper'
import { stopLocalWhisper } from './localWhisper'
import type { AppSettings, ImportProgress, PackProgress, PracticeResult, Project, RelocatePhase, RelocateProgress } from '../src/types'

protocol.registerSchemesAsPrivileged([
  { scheme: 'local-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
])

// 打包后固定应用名，保证 userData 落在 %APPDATA%\Dicto 而不是 package.json 的 name
if (app.isPackaged) app.setName('Dicto')

const isDev = !!process.env.ELECTRON_RENDERER_URL
let mainWindow: BrowserWindow | null = null
let dataDir = ''
let projectsDir = ''
let configPath = ''
let dataDirCustom = false

const defaultSettings: AppSettings = {
  provider: 'groq',
  apiKey: '',
  qwenApiKey: '',
  localModel: 'small.en',
  playbackRate: 1,
  strictCase: false,
  snapEnabled: true,
}

function getSettings(): AppSettings {
  try {
    return { ...defaultSettings, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) }
  } catch {
    return { ...defaultSettings }
  }
}

function decorateProject(project: Project): Project {
  const absoluteAudioPath = path.join(dataDir, project.audio_path)
  return {
    ...project,
    source_exists: fs.existsSync(project.source_path),
    audio_url: toMediaUrl(absoluteAudioPath),
    source_url: fs.existsSync(project.source_path) ? toMediaUrl(project.source_path) : undefined,
  }
}

function toMediaUrl(filePath: string) {
  return `local-media://play/${encodeURIComponent(filePath)}`
}

const mediaMimeTypes: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
}

function mediaMimeType(filePath: string) {
  return mediaMimeTypes[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

async function selectMedia() {
  if (!mainWindow) return null
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择音视频文件',
    properties: ['openFile'],
    filters: [
      { name: '音视频文件', extensions: ['mp4', 'mkv', 'mov', 'mp3', 'wav', 'm4a'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePaths[0]) return null
  const filePath = result.filePaths[0]
  return { path: filePath, title: path.basename(filePath, path.extname(filePath)) }
}

// 数据目录迁移：复制 → 校验 → 切换 → 清理，任一步失败都回滚到旧目录
async function relocateDataDir(event: Electron.IpcMainInvokeEvent, target: string) {
  const from = path.resolve(dataDir)
  const to = path.resolve(target)

  if (from === to) throw new Error('新位置和当前数据目录相同')
  if (isSubPath(to, from)) throw new Error('新位置不能是当前数据目录的子目录')
  if (isSubPath(from, to)) throw new Error('新位置不能是当前数据目录的上级目录')
  if (fs.existsSync(to) && fs.readdirSync(to).length > 0) throw new Error('请选择一个空文件夹，避免覆盖已有文件')
  if (!isDirWritable(to)) throw new Error('目标文件夹不可写，请换一个位置')

  const send = (progress: number, phase: RelocatePhase, message: string) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('data:relocate-progress', { phase, progress, message } satisfies RelocateProgress)
    }
  }

  const projectCountBefore = listProjects().length
  stopLocalWhisper()
  closeDatabase()

  try {
    send(0, 'copy', '正在复制数据文件…')
    await copyDirWithProgress(from, to, (progress) => {
      const ratio = progress.totalBytes > 0 ? progress.copiedBytes / progress.totalBytes : 0
      send(Math.round(ratio * 80), 'copy', `正在复制数据文件 ${progress.copiedFiles}/${progress.totalFiles}`)
    })

    send(80, 'verify', '正在校验复制结果…')
    const compared = compareDirs(from, to)
    if (!compared.ok) throw new Error(compared.reason || '复制校验失败')

    send(88, 'verify', '正在校验数据库…')
    const verified = verifyDatabase(to)
    if (!verified.ok) throw new Error(verified.reason || '数据库校验失败')
    if (verified.projects !== projectCountBefore) throw new Error('数据库项目数量不一致，已中止迁移')

    send(92, 'switch', '正在切换数据目录…')
    initDatabase(to)
    migrateProjectFolders()
    rewriteSourcePaths(from, to)
    // 位置记录最后写：之前任何一步失败都不会污染下次启动的指向
    writeCustomDataDir(to)
    dataDir = to
    dataDirCustom = true
    projectsDir = path.join(dataDir, 'projects')
    configPath = path.join(dataDir, 'config.json')

    send(97, 'clean', '正在清理旧目录…')
    const cleaned = deleteDirSafely(from)
    send(100, 'clean', '迁移完成，正在重启…')

    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 800)
    return cleaned ? { ok: true } : { ok: true, warning: `旧数据目录未能自动删除，可稍后手动清理：${from}` }
  } catch (error) {
    // 回滚：先关新库释放文件锁，再清空目标目录，最后重新打开旧库
    closeDatabase()
    emptyDirSafely(to)
    try {
      initDatabase(from)
    } catch (reopenError) {
      console.error('[Dicto] 回滚时重新打开旧数据库失败：', reopenError)
    }
    throw error
  }
}

function registerIpcHandlers() {
  ipcMain.handle('dialog:select-media', selectMedia)
  ipcMain.handle('dialog:relocate-media', selectMedia)
  ipcMain.handle('projects:list', () => listProjects().map(decorateProject))
  ipcMain.handle('projects:get', (_event, id: string) => {
    const project = getProject(id)
    return project ? decorateProject(project) : null
  })
  ipcMain.handle('projects:delete', (_event, id: string) => {
    const project = getProject(id)
    deleteProject(id)
    if (project) fs.rmSync(path.dirname(path.join(dataDir, project.audio_path)), { recursive: true, force: true })
  })
  ipcMain.handle('projects:save-region', (_event, id: string, start: number, end: number) => {
    saveRegion(id, start, Math.max(start, end))
  })
  ipcMain.handle('projects:relocate', (_event, id: string, sourcePath: string) => {
    if (!fs.existsSync(sourcePath)) throw new Error('所选文件不存在')
    updateSourcePath(id, sourcePath)
    const project = getProject(id)
    return project ? decorateProject(project) : null
  })
  ipcMain.handle('segments:list', (_event, projectId: string) => listSegments(projectId))
  ipcMain.handle('segments:update', (_event, id: number, text: string) => updateSegment(id, text))
  ipcMain.handle('segments:split', (_event, id: number, cursor?: number) => splitSegment(id, cursor))
  ipcMain.handle('segments:merge', (_event, id: number) => mergeSegment(id))
  ipcMain.handle('segments:update-times', (_event, id: number, start: number, end: number) => updateSegmentTimes(id, start, end))
  ipcMain.handle('practice:record', (_event, projectId: string, result: PracticeResult) => recordPractice(projectId, result))
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:save', (_event, settings: AppSettings) => {
    const safeSettings: AppSettings = {
      provider: ['groq', 'qwen', 'local'].includes(settings.provider) ? settings.provider : 'groq',
      apiKey: settings.apiKey.trim(),
      qwenApiKey: settings.qwenApiKey.trim(),
      localModel: settings.localModel === 'base.en' ? 'base.en' : 'small.en',
      playbackRate: [0.5, 0.75, 1, 1.25].includes(settings.playbackRate) ? settings.playbackRate : 1,
      strictCase: Boolean(settings.strictCase),
      snapEnabled: settings.snapEnabled !== false,
    }
    fs.writeFileSync(configPath, JSON.stringify(safeSettings, null, 2), 'utf8')
  })

  ipcMain.handle('pack:export', async (event, projectId: string) => {
    const project = getProject(projectId)
    if (!project) throw new Error('项目不存在或已被删除')
    const audioPath = path.join(dataDir, project.audio_path)
    if (!fs.existsSync(audioPath)) throw new Error('项目缓存音频缺失，无法导出')
    const hasSource = Boolean(project.source_path) && fs.existsSync(project.source_path)
    const sourceKind: 'video' | 'audio' = /\.(mp4|mkv|mov|m4v|webm)$/i.test(project.source_path) ? 'video' : 'audio'
    const defaultPath = path.join(app.getPath('downloads'), `${safeFileName(project.title) || '分享包'}.lwpack`)
    const options = { title: '导出分享包', defaultPath, filters: [{ name: 'Dicto 分享包', extensions: ['lwpack'] }] }
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { canceled: true }

    const send = (progress: number, message: string) => {
      if (!event.sender.isDestroyed()) {
        const payload: PackProgress = { stage: progress >= 100 ? 'save' : 'write', progress, message }
        event.sender.send('pack:progress', payload)
      }
    }
    send(0, '正在写入分享包…')
    await exportPack(result.filePath, {
      project,
      segments: listSegments(projectId),
      source: hasSource ? { path: project.source_path, fileName: path.basename(project.source_path), kind: sourceKind } : null,
      audio: { path: audioPath, size: fs.statSync(audioPath).size },
    }, send)
    return { canceled: false, path: result.filePath }
  })

  ipcMain.handle('pack:pick', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '打开分享包',
      properties: ['openFile'],
      filters: [{ name: 'Dicto 分享包', extensions: ['lwpack'] }],
    })
    if (result.canceled || !result.filePaths[0]) return null
    return buildPackPreview(result.filePaths[0], listProjects().map((project) => project.title))
  })

  ipcMain.handle('pack:preview', (_event, packPath: string) =>
    buildPackPreview(packPath, listProjects().map((project) => project.title)))

  ipcMain.handle('pack:import', async (event, packPath: string) => {
    if (!fs.existsSync(packPath)) throw new Error('分享包不存在或已被移动')
    const id = await importPack(packPath, dataDir, (progress, message) => {
      if (!event.sender.isDestroyed()) {
        const payload: PackProgress = { stage: progress >= 100 ? 'save' : 'copy', progress, message }
        event.sender.send('pack:progress', payload)
      }
    })
    return { id }
  })

  ipcMain.handle('pack:reveal', (_event, packPath: string) => {
    shell.showItemInFolder(packPath)
  })

  ipcMain.handle('project:import', async (event, sourcePath: string, title: string) => {
    if (!fs.existsSync(sourcePath)) throw new Error('本地媒体文件不存在，请重新选择')
    const settings = getSettings()
    const providerName = settings.provider === 'qwen' ? '通义 Qwen' : settings.provider === 'local' ? '本地 faster-whisper' : 'Groq'
    if (settings.provider !== 'local' && (settings.provider === 'qwen' ? !settings.qwenApiKey : !settings.apiKey)) {
      throw new Error(`请先在设置中填写 ${providerName} API Key`)
    }
    const recognitionMessage = settings.provider === 'local'
      ? `正在加载 ${settings.localModel} 本地模型并识别，首次使用需下载模型…`
      : `${providerName} 正在识别语音并对齐时间轴…`

    const id = randomUUID()
    const finalTitle = title.trim() || path.basename(sourcePath, path.extname(sourcePath))
    const folderName = projectFolderName(finalTitle, id)
    const projectMediaDir = path.join(projectsDir, folderName)
    const audioPath = path.join(projectMediaDir, 'audio.wav')
    const relativeAudioPath = projectFolderRelPath(finalTitle, id)
    const sendProgress = (progress: ImportProgress) => {
      if (!event.sender.isDestroyed()) event.sender.send('import:progress', progress)
    }

    try {
      sendProgress({ stage: 'extract', progress: 0, message: '正在抽离轻量化音频…' })
      let duration = await extractAudio(sourcePath, audioPath, (percent) => {
        sendProgress({ stage: 'extract', progress: percent * 0.35, message: '正在抽离轻量化音频…' })
      })
      sendProgress({ stage: 'transcribe', progress: 35, message: recognitionMessage })
      const segments = await transcribeAudio(audioPath, settings, dataDir, (percent) => {
        sendProgress({ stage: 'transcribe', progress: 35 + percent * 0.6, message: recognitionMessage })
      })
      sendProgress({ stage: 'save', progress: 97, message: '正在写入本地数据库…' })
      duration = Math.max(duration, ...segments.map((segment) => segment.end))
      createProject({ id, title: finalTitle, source_path: sourcePath, audio_path: relativeAudioPath, duration })
      insertSegments(id, segments.map((segment) => ({ start_time: segment.start, end_time: segment.end, text: segment.text })))
      sendProgress({ stage: 'save', progress: 100, message: '导入完成' })
      return decorateProject(getProject(id)!)
    } catch (error) {
      deleteProject(id)
      fs.rmSync(projectMediaDir, { recursive: true, force: true })
      throw error
    }
  })

  ipcMain.on('window:minimize', () => mainWindow?.minimize())
  ipcMain.on('window:maximize', () => {
    if (mainWindow?.isMaximized()) mainWindow.unmaximize()
    else mainWindow?.maximize()
  })
  ipcMain.on('window:close', () => mainWindow?.close())
  ipcMain.on('window:set-fullscreen', (_event, on: boolean) => {
    if (!mainWindow) return
    if (mainWindow.isFullScreen() !== Boolean(on)) mainWindow.setFullScreen(Boolean(on))
  })
  ipcMain.handle('app:open-data-dir', async () => {
    if (!dataDir) return
    const error = await shell.openPath(dataDir)
    if (error) throw new Error(error)
  })
  ipcMain.handle('data:get-dir', () => ({ dir: dataDir, custom: dataDirCustom }))
  ipcMain.handle('data:choose-location', async () => {
    const options: Electron.OpenDialogOptions = {
      title: '选择数据目录',
      buttonLabel: '使用此文件夹',
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('data:relocate', (event, target: string) => relocateDataDir(event, target))
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    backgroundColor: '#f5f6f8',
    frame: false,
    ...(isDev ? { icon: path.join(__dirname, '../../src/assets/logo.png') } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) event.preventDefault()
  })

  if (isDev) mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL!)
  else mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  const resolved = resolveDataDir()
  if (resolved.fallbackFrom) {
    console.warn(`[Dicto] 自定义数据目录不可用，已回退默认位置：${resolved.fallbackFrom}`)
  }
  dataDir = resolved.dir
  dataDirCustom = resolved.custom
  projectsDir = path.join(dataDir, 'projects')
  configPath = path.join(dataDir, 'config.json')
  console.info(`[Dicto] 本地数据目录：${dataDir}`)
  fs.mkdirSync(projectsDir, { recursive: true })
  if (!fs.existsSync(configPath)) fs.writeFileSync(configPath, JSON.stringify(defaultSettings, null, 2), 'utf8')
  initDatabase(dataDir)
  // 旧版本把项目放在 data/media/{UUID}，启动时自动迁移到可读目录名
  migrateProjectFolders()

  protocol.handle('local-media', async (request) => {
    const encodedPath = new URL(request.url).pathname.slice(1)
    const filePath = decodeURIComponent(encodedPath)
    if (!fs.existsSync(filePath)) return new Response('Media not found', { status: 404 })
    const size = (await fs.promises.stat(filePath)).size
    const headers = { 'Content-Type': mediaMimeType(filePath), 'Accept-Ranges': 'bytes' }
    // 支持 Range 请求，视频才能拖动进度/按区间起点起播
    const range = request.headers.get('range')
    const match = range ? /bytes=(\d*)-(\d*)/.exec(range) : null
    if (match) {
      const start = match[1] ? Number(match[1]) : 0
      const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
      if (start > end) return new Response('Range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
      const stream = Readable.toWeb(fs.createReadStream(filePath, { start, end })) as unknown as ReadableStream
      return new Response(stream, {
        status: 206,
        headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` },
      })
    }
    const stream = Readable.toWeb(fs.createReadStream(filePath)) as unknown as ReadableStream
    return new Response(stream, { status: 200, headers: { ...headers, 'Content-Length': String(size) } })
  })

  Menu.setApplicationMenu(null)
  registerIpcHandlers()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', stopLocalWhisper)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
