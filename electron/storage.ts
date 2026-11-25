import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { tm } from './i18n'

// 数据目录位置记录在固定的 userData 下，不随数据本身移动
const LOCATION_FILE = 'data-location.json'

export interface CopyProgress {
  copiedBytes: number
  totalBytes: number
  copiedFiles: number
  totalFiles: number
}

export interface ResolvedDataDir {
  dir: string
  custom: boolean
  // 配置过自定义位置但当前不可用时的原路径，用于日志提示
  fallbackFrom?: string
}

interface FileEntry {
  rel: string
  size: number
}

// 打包版默认放 userData，开发环境保持项目根 ./data
export function defaultDataDir(): string {
  const root = app.isPackaged
    ? app.getPath('userData')
    : (process.env.LISTENWRITE_PROJECT_ROOT || process.cwd())
  return path.join(root, 'data')
}

function locationFilePath(): string {
  return path.join(app.getPath('userData'), LOCATION_FILE)
}

export function readCustomDataDir(): string | null {
  try {
    const raw = JSON.parse(fs.readFileSync(locationFilePath(), 'utf8')) as { dataDir?: unknown }
    return typeof raw.dataDir === 'string' && raw.dataDir.trim() ? raw.dataDir : null
  } catch {
    return null
  }
}

export function writeCustomDataDir(dir: string): void {
  const file = locationFilePath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  fs.writeFileSync(temp, JSON.stringify({ dataDir: dir }, null, 2), 'utf8')
  fs.renameSync(temp, file)
}

export function isDirWritable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, `.write-test-${process.pid}`)
    fs.writeFileSync(probe, 'ok')
    fs.rmSync(probe, { force: true })
    return true
  } catch {
    return false
  }
}

// 自定义位置失效（盘符拔掉/只读）时回退默认目录，避免启动直接崩溃
export function resolveDataDir(): ResolvedDataDir {
  const custom = readCustomDataDir()
  if (custom) {
    if (fs.existsSync(custom) && isDirWritable(custom)) return { dir: custom, custom: true }
    return { dir: defaultDataDir(), custom: false, fallbackFrom: custom }
  }
  return { dir: defaultDataDir(), custom: false }
}

// child 是否位于 parent 内部（两者都应是 path.resolve 之后的绝对路径）
export function isSubPath(child: string, parent: string): boolean {
  const relative = path.relative(parent, child)
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function walkFiles(root: string): FileEntry[] {
  const files: FileEntry[] = []
  const pending: string[] = ['']
  while (pending.length) {
    const rel = pending.pop()!
    for (const item of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const childRel = path.join(rel, item.name)
      if (item.isDirectory()) pending.push(childRel)
      else if (item.isFile()) files.push({ rel: childRel, size: fs.statSync(path.join(root, childRel)).size })
    }
  }
  return files
}

export async function copyDirWithProgress(
  from: string,
  to: string,
  onProgress?: (progress: CopyProgress) => void,
): Promise<CopyProgress> {
  const files = walkFiles(from)
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  let copiedBytes = 0
  let copiedFiles = 0
  let lastReport = 0
  fs.mkdirSync(to, { recursive: true })

  for (const file of files) {
    const target = path.join(to, file.rel)
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    await fs.promises.copyFile(path.join(from, file.rel), target)
    copiedBytes += file.size
    copiedFiles += 1
    const now = Date.now()
    if (onProgress && (now - lastReport > 100 || copiedFiles === files.length)) {
      lastReport = now
      onProgress({ copiedBytes, totalBytes, copiedFiles, totalFiles: files.length })
    }
  }

  const result = { copiedBytes, totalBytes, copiedFiles, totalFiles: files.length }
  if (onProgress) onProgress(result)
  return result
}

export function compareDirs(from: string, to: string): { ok: boolean; reason?: string; fileCount: number; totalBytes: number } {
  const source = walkFiles(from)
  let totalBytes = 0
  for (const file of source) {
    const target = path.join(to, file.rel)
    if (!fs.existsSync(target)) {
      return { ok: false, reason: tm('error.copyMissingFile', { path: file.rel }), fileCount: source.length, totalBytes }
    }
    const size = fs.statSync(target).size
    if (size !== file.size) {
      return { ok: false, reason: tm('error.copySizeMismatch', { path: file.rel }), fileCount: source.length, totalBytes }
    }
    totalBytes += size
  }
  return { ok: true, fileCount: source.length, totalBytes }
}

// 只清空内容，保留用户选中的目录本身
export function emptyDirSafely(dir: string): void {
  try {
    for (const item of fs.readdirSync(dir)) {
      fs.rmSync(path.join(dir, item), { recursive: true, force: true })
    }
  } catch {
    // 回滚尽力而为，失败不覆盖原始错误
  }
}

export function deleteDirSafely(dir: string): boolean {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
    return !fs.existsSync(dir)
  } catch {
    return false
  }
}
