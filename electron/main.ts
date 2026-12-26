import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import {
  closeDatabase,
  completePracticeSegment,
  createProject,
  deleteProject,
  getPracticeProgress,
  getProject,
  initDatabase,
  insertSegments,
  listProjects,
  listSegments,
  mergeSegment,
  migrateProjectFolders,
  practiceWeek,
  recordAttempt,
  reviewSegments,
  recordPractice,
  resetPracticeProgress,
  rewriteSourcePaths,
  savePracticePosition,
  saveRegion,
  splitSegment,
  undoLastEdit,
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
import { setMainLocale, tm } from './i18n'
import { sample } from '../src/sample'
import type { AppSettings, Attempt, ImportProgress, PackProgress, PracticeResult, Project, RelocatePhase, RelocateProgress } from '../src/types'
import { DEFAULT_SHORTCUTS, normalizeShortcuts } from '../src/utils/shortcuts'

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
let activeImport: { controller: AbortController; done: Promise<unknown> } | null = null

const defaultSettings: AppSettings = {
  provider: 'local',
  apiKey: '',
  qwenApiKey: '',
  localModel: 'small.en',
  playbackRate: 1,
  strictCase: false,
  snapEnabled: true,
  locale: 'en',
  shortcuts: { ...DEFAULT_SHORTCUTS },
}

function getSettings(): AppSettings {
  try {
    const stored = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    return { ...defaultSettings, ...stored, shortcuts: normalizeShortcuts(stored.shortcuts) }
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
    title: tm('dialog.selectMedia'),
    properties: ['openFile'],
    filters: [
      { name: tm('dialog.filterMedia'), extensions: ['mp4', 'mkv', 'mov', 'mp3', 'wav', 'm4a'] },
      { name: tm('dialog.filterAll'), extensions: ['*'] },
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

  if (from === to) throw new Error(tm('error.sameLocation'))
  if (isSubPath(to, from)) throw new Error(tm('error.targetInsideCurrent'))
  if (isSubPath(from, to)) throw new Error(tm('error.targetContainsCurrent'))
  if (fs.existsSync(to) && fs.readdirSync(to).length > 0) throw new Error(tm('error.targetNotEmpty'))
  if (!isDirWritable(to)) throw new Error(tm('error.targetNotWritable'))

  const send = (progress: number, phase: RelocatePhase, message: string) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('data:relocate-progress', { phase, progress, message } satisfies RelocateProgress)
    }
  }

  const projectCountBefore = listProjects().length
  stopLocalWhisper()
  closeDatabase()

  try {
    send(0, 'copy', tm('progress.copying'))
    await copyDirWithProgress(from, to, (progress) => {
      const ratio = progress.totalBytes > 0 ? progress.copiedBytes / progress.totalBytes : 0
      send(Math.round(ratio * 80), 'copy', tm('progress.copyingFiles', { done: progress.copiedFiles, total: progress.totalFiles }))
    })

    send(80, 'verify', tm('progress.verifyingCopy'))
    const compared = compareDirs(from, to)
    if (!compared.ok) throw new Error(compared.reason || tm('error.copyVerifyFailed'))

    send(88, 'verify', tm('progress.verifyingDatabase'))
    const verified = verifyDatabase(to)
    if (!verified.ok) throw new Error(verified.reason || tm('error.dbVerifyFailed'))
    if (verified.projects !== projectCountBefore) throw new Error(tm('error.projectCountMismatch'))

    send(92, 'switch', tm('progress.switching'))
    initDatabase(to)
    migrateProjectFolders()
    rewriteSourcePaths(from, to)
    // 位置记录最后写：之前任何一步失败都不会污染下次启动的指向
    writeCustomDataDir(to)
    dataDir = to
    dataDirCustom = true
    projectsDir = path.join(dataDir, 'projects')
    configPath = path.join(dataDir, 'config.json')

    send(97, 'clean', tm('progress.cleaning'))
    const cleaned = deleteDirSafely(from)
    send(100, 'clean', tm('progress.relocated'))

    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 800)
    return cleaned ? { ok: true } : { ok: true, warning: tm('progress.relocationWarning', { path: from }) }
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
  ipcMain.handle('projects:sample', () => {
    const { id, title, duration, segments } = sample
    if (getProject(id)) return id
    const audio_path = path.join(projectFolderRelPath(title, id), 'audio.wav')
    const file = path.join(dataDir, audio_path)
    const bundled = isDev
      ? path.join(__dirname, '../../src/public/two-moons.wav')
      : path.join(__dirname, '../renderer/two-moons.wav')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.copyFileSync(bundled, file, fs.constants.COPYFILE_EXCL)
    try {
      createProject({ id, title, duration, audio_path, source_path: '' })
      insertSegments(id, segments)
    } catch (error) {
      deleteProject(id)
      fs.unlinkSync(file)
      throw error
    }
    return id
  })
  ipcMain.handle('practice:week', practiceWeek)
  ipcMain.handle('practice:review-list', (_event, id: string) => reviewSegments(id))
  ipcMain.handle('practice:review', (_event, id: string, segmentId: number, attempt: Attempt) => recordAttempt(id, segmentId, attempt))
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
    if (!fs.existsSync(sourcePath)) throw new Error(tm('error.fileNotFound'))
    updateSourcePath(id, sourcePath)
    const project = getProject(id)
    return project ? decorateProject(project) : null
  })
  ipcMain.handle('segments:list', (_event, projectId: string) => listSegments(projectId))
  ipcMain.handle('segments:update', (_event, id: number, text: string) => updateSegment(id, text))
  ipcMain.handle('segments:split', (_event, id: number, cursor?: number) => splitSegment(id, cursor))
  ipcMain.handle('segments:merge', (_event, id: number) => mergeSegment(id))
  ipcMain.handle('segments:update-times', (_event, id: number, start: number, end: number) => updateSegmentTimes(id, start, end))
  ipcMain.handle('segments:undo', (_event, projectId: string) => undoLastEdit(projectId))
  ipcMain.handle('practice:record', (_event, projectId: string, result: PracticeResult) => recordPractice(projectId, result))
  ipcMain.handle('practice:get-progress', (_event, projectId: string) => getPracticeProgress(projectId))
  ipcMain.handle('practice:save-position', (_event, projectId: string, segmentId: number) => savePracticePosition(projectId, segmentId))
  ipcMain.handle('practice:complete-segment', (_event, projectId: string, segmentId: number, nextSegmentId: number | null, attempt: Attempt) => completePracticeSegment(projectId, segmentId, nextSegmentId, attempt))
  ipcMain.handle('practice:reset-progress', (_event, projectId: string, firstSegmentId: number) => resetPracticeProgress(projectId, firstSegmentId))
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:save', (_event, settings: AppSettings) => {
    const safeSettings: AppSettings = {
      provider: ['groq', 'qwen', 'local'].includes(settings.provider) ? settings.provider : 'local',
      apiKey: settings.apiKey.trim(),
      qwenApiKey: settings.qwenApiKey.trim(),
      localModel: settings.localModel === 'base.en' ? 'base.en' : 'small.en',
      playbackRate: [0.5, 0.75, 1, 1.25].includes(settings.playbackRate) ? settings.playbackRate : 1,
      strictCase: Boolean(settings.strictCase),
      snapEnabled: settings.snapEnabled !== false,
      locale: settings.locale === 'zh' ? 'zh' : 'en',
      shortcuts: normalizeShortcuts(settings.shortcuts),
    }
    fs.writeFileSync(configPath, JSON.stringify(safeSettings, null, 2), 'utf8')
    setMainLocale(safeSettings.locale)
  })

  ipcMain.handle('pack:export', async (event, projectId: string) => {
    const project = getProject(projectId)
    if (!project) throw new Error(tm('error.projectMissing'))
    const audioPath = path.join(dataDir, project.audio_path)
    if (!fs.existsSync(audioPath)) throw new Error(tm('error.audioMissing'))
    const hasSource = Boolean(project.source_path) && fs.existsSync(project.source_path)
    const sourceKind: 'video' | 'audio' = /\.(mp4|mkv|mov|m4v|webm)$/i.test(project.source_path) ? 'video' : 'audio'
    const defaultPath = path.join(app.getPath('downloads'), `${safeFileName(project.title) || tm('pack.defaultName')}.lwpack`)
    const options = { title: tm('dialog.exportPack'), defaultPath, filters: [{ name: tm('dialog.packFilter'), extensions: ['lwpack'] }] }
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { canceled: true }

    const send = (progress: number, message: string) => {
      if (!event.sender.isDestroyed()) {
        const payload: PackProgress = { stage: progress >= 100 ? 'save' : 'write', progress, message }
        event.sender.send('pack:progress', payload)
      }
    }
    send(0, tm('progress.writingPack'))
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
      title: tm('dialog.openPack'),
      properties: ['openFile'],
      filters: [{ name: tm('dialog.packFilter'), extensions: ['lwpack'] }],
    })
    if (result.canceled || !result.filePaths[0]) return null
    return buildPackPreview(result.filePaths[0], listProjects().map((project) => project.title))
  })

  ipcMain.handle('pack:preview', (_event, packPath: string) =>
    buildPackPreview(packPath, listProjects().map((project) => project.title)))

  ipcMain.handle('pack:import', async (event, packPath: string) => {
    if (!fs.existsSync(packPath)) throw new Error(tm('error.packMissing'))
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
    if (!fs.existsSync(sourcePath)) throw new Error(tm('error.mediaMissing'))
    const settings = getSettings()
    const providerName = settings.provider === 'qwen' ? tm('provider.qwen') : settings.provider === 'local' ? tm('provider.local') : 'Groq'
    if (settings.provider !== 'local' && (settings.provider === 'qwen' ? !settings.qwenApiKey : !settings.apiKey)) {
      throw new Error(tm('error.apiKeyMissing', { provider: providerName }))
    }
    const recognitionMessage = settings.provider === 'local'
      ? tm('progress.loadingLocalModel', { model: settings.localModel })
      : tm('progress.transcribing', { provider: providerName })

    const id = randomUUID()
    const finalTitle = title.trim() || path.basename(sourcePath, path.extname(sourcePath))
    const folderName = projectFolderName(finalTitle, id)
    const projectMediaDir = path.join(projectsDir, folderName)
    const audioPath = path.join(projectMediaDir, 'audio.wav')
    const relativeAudioPath = projectFolderRelPath(finalTitle, id)
    const sendProgress = (progress: ImportProgress) => {
      if (!event.sender.isDestroyed()) event.sender.send('import:progress', progress)
    }
    const controller = new AbortController()

    const run = async (): Promise<Project | null> => {
      try {
        sendProgress({ stage: 'extract', progress: 0, message: tm('progress.extractingAudio') })
        let duration = await extractAudio(sourcePath, audioPath, (percent) => {
          sendProgress({ stage: 'extract', progress: percent * 0.35, message: tm('progress.extractingAudio') })
        }, controller.signal)
        sendProgress({ stage: 'transcribe', progress: 35, message: recognitionMessage })
        const segments = await transcribeAudio(audioPath, settings, dataDir, (percent) => {
          sendProgress({ stage: 'transcribe', progress: 35 + percent * 0.6, message: recognitionMessage })
        }, controller.signal)
        sendProgress({ stage: 'save', progress: 97, message: tm('progress.savingDatabase') })
        duration = Math.max(duration, ...segments.map((segment) => segment.end))
        createProject({ id, title: finalTitle, source_path: sourcePath, audio_path: relativeAudioPath, duration })
        insertSegments(id, segments.map((segment) => ({ start_time: segment.start, end_time: segment.end, text: segment.text })))
        sendProgress({ stage: 'save', progress: 100, message: tm('progress.importDone') })
        return decorateProject(getProject(id)!)
      } catch (error) {
        deleteProject(id)
        try {
          // ffmpeg/Python 被中止后句柄释放有延迟，Windows 上重试删除避免 EBUSY 掩盖取消结果
          fs.rmSync(projectMediaDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        } catch {
          // 清理失败不覆盖原始错误
        }
        // 用户主动取消：清理后返回 null，界面不显示错误
        if (controller.signal.aborted) return null
        throw error
      }
    }

    const job = { controller, done: run() as Promise<unknown> }
    activeImport = job
    try {
      return await job.done
    } finally {
      if (activeImport === job) activeImport = null
    }
  })

  // 等导入任务完全收尾（磁盘/数据库/Python 进程）再返回，避免立刻重新导入时互相干扰
  ipcMain.handle('import:cancel', async () => {
    const job = activeImport
    if (!job) return
    job.controller.abort()
    await job.done.catch(() => {})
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
      title: tm('dialog.chooseDataDir'),
      buttonLabel: tm('dialog.useFolder'),
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('data:relocate', (event, target: string) => relocateDataDir(event, target))
}

async function loadInterface(win: BrowserWindow) {
  while (!win.isDestroyed()) {
    try {
      if (isDev) await win.loadURL(process.env.ELECTRON_RENDERER_URL!)
      else await win.loadFile(path.join(__dirname, '../renderer/index.html'))
      return
    } catch (error) {
      if (win.isDestroyed()) return
      console.error('[Dicto] 页面加载失败', error)
      const { response } = await dialog.showMessageBox(win, {
        type: 'error',
        title: 'Dicto',
        message: tm('app.loadFailed'),
        detail: error instanceof Error ? error.message : String(error),
        buttons: [tm('app.retryLoad'), tm('common.close')],
        defaultId: 0,
        cancelId: 1,
      })
      if (response !== 0) {
        if (!win.isDestroyed()) win.close()
        return
      }
    }
  }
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

  void loadInterface(mainWindow)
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
  setMainLocale(getSettings().locale)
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
