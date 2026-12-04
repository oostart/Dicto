import { app, net } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { tm } from './i18n'

// 依赖清单变化时递增版本号，触发已有环境重新安装
const RUNTIME_VERSION = '1'
const PYTHON_VERSION = '3.11.9'
const PYTHON_URL = `https://www.python.org/ftp/python/${PYTHON_VERSION}/python-${PYTHON_VERSION}-embed-amd64.zip`
const GET_PIP_URL = 'https://bootstrap.pypa.io/get-pip.py'
// 国内访问 PyPI 经常超时，默认源失败后换清华镜像再试一次
const MIRROR_INDEX_URL = 'https://pypi.tuna.tsinghua.edu.cn/simple'

export interface LocalRuntimeStatus {
  /** 托管运行时是否已可直接使用 */
  ready: boolean
  /** 当前平台是否支持自动准备运行时（目前仅 Windows） */
  managed: boolean
  pythonPath?: string
}

interface RuntimeMarker {
  version: string
  pythonPath: string
  installedAt: string
}

const CANCELLED_MESSAGE = 'IMPORT_CANCELLED'

let installing: Promise<string> | null = null

function cancelledError() {
  const error = new Error(CANCELLED_MESSAGE)
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw cancelledError()
}

function runtimeDir(dataDir: string) {
  return path.join(dataDir, 'runtime')
}

function pythonDir(dataDir: string) {
  return path.join(runtimeDir(dataDir), 'python')
}

function pythonExePath(dataDir: string) {
  return path.join(pythonDir(dataDir), 'python.exe')
}

function markerPath(dataDir: string) {
  return path.join(runtimeDir(dataDir), 'runtime.json')
}

function sitePackagesDir(dataDir: string) {
  return path.join(pythonDir(dataDir), 'Lib', 'site-packages')
}

function projectRoot() {
  return app.isPackaged && !process.env.ELECTRON_RENDERER_URL
    ? path.dirname(app.getPath('exe'))
    : (process.env.LISTENWRITE_PROJECT_ROOT || process.cwd())
}

function requirementsPath() {
  return app.isPackaged && !process.env.ELECTRON_RENDERER_URL
    ? path.join(process.resourcesPath, 'python', 'requirements.txt')
    : path.join(projectRoot(), 'python', 'requirements.txt')
}

export function localRuntimeStatus(dataDir: string): LocalRuntimeStatus {
  const managed = process.platform === 'win32'
  if (!managed) return { ready: false, managed }
  try {
    const marker = JSON.parse(fs.readFileSync(markerPath(dataDir), 'utf8')) as RuntimeMarker
    if (marker.version !== RUNTIME_VERSION) return { ready: false, managed }
    const exe = marker.pythonPath || pythonExePath(dataDir)
    if (!fs.existsSync(exe)) return { ready: false, managed }
    if (!fs.existsSync(path.join(sitePackagesDir(dataDir), 'faster_whisper'))) return { ready: false, managed }
    return { ready: true, managed, pythonPath: exe }
  } catch {
    return { ready: false, managed }
  }
}

export async function ensurePythonRuntime(
  dataDir: string,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const status = localRuntimeStatus(dataDir)
  if (status.ready && status.pythonPath) return status.pythonPath
  if (!status.managed) throw new Error(tm('error.runtimeInstallFailed', { detail: process.platform }))
  // 同一次运行内可能被多处触发，复用同一个安装任务
  if (installing) return installing
  const task = installRuntime(dataDir, onProgress, signal)
  installing = task
  try {
    return await task
  } finally {
    if (installing === task) installing = null
  }
}

async function installRuntime(
  dataDir: string,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const dir = runtimeDir(dataDir)
  throwIfAborted(signal)
  // 上次中断会留下半成品，直接清空重来，避免 pip 读到残缺环境
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })

  const zipPath = path.join(dir, 'python-embed.zip')
  const getPipPath = path.join(dir, 'get-pip.py')
  const exe = pythonExePath(dataDir)

  onProgress(0)
  await downloadFile(PYTHON_URL, zipPath, (ratio) => onProgress(ratio * 35), signal)
  await expandZip(zipPath, pythonDir(dataDir), signal)
  onProgress(38)
  enableSitePackages(dataDir)
  onProgress(40)

  await downloadFile(GET_PIP_URL, getPipPath, () => {}, signal)
  await runProcess(exe, [getPipPath, '--no-warn-script-location'], dir, signal)
  onProgress(55)

  const requirements = requirementsPath()
  const installArgs = [
    '-m', 'pip', 'install',
    '--disable-pip-version-check',
    '--no-warn-script-location',
    '--only-binary=:all:',
    '-r', requirements,
  ]
  const customIndex = process.env.DICTO_PIP_INDEX
  try {
    await runProcess(exe, customIndex ? [...installArgs, '-i', customIndex] : installArgs, dir, signal, pipEnv())
  } catch (error) {
    if (signal?.aborted) throw cancelledError()
    // 用户自定义了索引就不再擅自换源
    if (customIndex) throw error
    await runProcess(exe, [...installArgs, '-i', MIRROR_INDEX_URL], dir, signal, pipEnv())
  }
  onProgress(93)

  await runProcess(exe, ['-c', 'import faster_whisper'], dir, signal)
  onProgress(97)

  const marker: RuntimeMarker = { version: RUNTIME_VERSION, pythonPath: exe, installedAt: new Date().toISOString() }
  fs.writeFileSync(markerPath(dataDir), JSON.stringify(marker, null, 2), 'utf8')
  fs.rmSync(zipPath, { force: true })
  fs.rmSync(getPipPath, { force: true })
  onProgress(100)
  return exe
}

// 嵌入式发行版默认不加载 site，pip 装好的包需要靠 ._pth 才能被 import
function enableSitePackages(dataDir: string) {
  const pthName = `python${PYTHON_VERSION.split('.').slice(0, 2).join('')}._pth`
  const pthFile = path.join(pythonDir(dataDir), pthName)
  const lines = fs.readFileSync(pthFile, 'utf8').split(/\r?\n/).map((line) => line.trim())
  const kept = lines.filter((line) => line && !line.startsWith('#') && line !== 'import site' && line !== 'Lib\\site-packages')
  kept.push('Lib\\site-packages', 'import site')
  fs.writeFileSync(pthFile, `${kept.join('\r\n')}\r\n`, 'utf8')
}

function pipEnv(): NodeJS.ProcessEnv {
  return { PIP_PROGRESS_BAR: 'off', PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1' }
}

async function downloadFile(
  url: string,
  dest: string,
  onRatio: (ratio: number) => void,
  signal?: AbortSignal,
) {
  throwIfAborted(signal)
  let response: Response
  try {
    // 用 Electron 的 net.fetch 才能沿用系统代理配置
    response = await net.fetch(url, { signal })
  } catch (error) {
    if (signal?.aborted) throw cancelledError()
    throw new Error(tm('error.runtimeDownloadFailed'))
  }
  if (!response.ok || !response.body) throw new Error(tm('error.runtimeDownloadFailed'))

  const total = Number(response.headers.get('content-length') ?? 0)
  const file = fs.createWriteStream(dest)
  const reader = response.body.getReader()
  let received = 0
  try {
    for (;;) {
      throwIfAborted(signal)
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (!file.write(Buffer.from(value))) await drain(file)
      if (total > 0) onRatio(Math.min(1, received / total))
    }
  } finally {
    reader.cancel().catch(() => {})
    await new Promise<void>((resolve) => file.end(resolve))
  }
}

function drain(stream: fs.WriteStream) {
  return new Promise<void>((resolve) => stream.once('drain', resolve))
}

// Windows 10+ 自带 bsdtar 版 Expand-Archive，避免为解压新增依赖
async function expandZip(zipPath: string, destDir: string, signal?: AbortSignal) {
  const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
  await runProcess(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath ${quote(zipPath)} -DestinationPath ${quote(destDir)} -Force`],
    path.dirname(destDir),
    signal,
  )
}

function runProcess(
  command: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  extraEnv: NodeJS.ProcessEnv = {},
) {
  return new Promise<void>((resolve, reject) => {
    throwIfAborted(signal)
    const child = spawn(command, args, { cwd, windowsHide: true, env: { ...process.env, ...extraEnv } })
    let output = ''
    const collect = (chunk: Buffer) => {
      output = `${output}${chunk.toString()}`.slice(-4000)
    }
    const onAbort = () => child.kill()
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.once('error', (error) => {
      signal?.removeEventListener('abort', onAbort)
      reject(new Error(tm('error.runtimeInstallFailed', { detail: error.message })))
    })
    child.once('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) {
        reject(cancelledError())
        return
      }
      if (code === 0) {
        resolve()
        return
      }
      const detail = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-2).join(' ').slice(0, 240)
      reject(new Error(tm('error.runtimeInstallFailed', { detail: detail || `exit ${code}` })))
    })
  })
}
