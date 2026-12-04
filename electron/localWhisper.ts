import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import nodeNet from 'node:net'
import path from 'node:path'
import type { AppSettings } from '../src/types'
import { tm } from './i18n'
import { ensurePythonRuntime, localRuntimeStatus } from './pythonRuntime'
import type { WhisperSegment } from './whisper'

let child: ChildProcessWithoutNullStreams | null = null
let readyPromise: Promise<void> | null = null
let activeModel = ''
let baseUrl = ''
let accessToken = ''
let stderrTail = ''

const CANCELLED_MESSAGE = 'IMPORT_CANCELLED'

function cancelledError() {
  const error = new Error(CANCELLED_MESSAGE)
  error.name = 'AbortError'
  return error
}

export async function requestLocalWhisper(
  filePath: string,
  model: AppSettings['localModel'],
  dataDir: string,
  signal?: AbortSignal,
): Promise<WhisperSegment[]> {
  await ensureLocalWhisper(model, dataDir, signal)

  // 取消时连 Python 进程一起结束，避免它继续占用 CPU 跑完整段识别
  const onAbort = () => stopLocalWhisper()
  signal?.addEventListener('abort', onAbort, { once: true })
  let response: { status: number; body: string }
  try {
    response = await postJson(`${baseUrl}/transcribe`, accessToken, { audio_path: filePath }, signal)
  } catch (error) {
    if (signal?.aborted) throw cancelledError()
    if (error instanceof Error && error.name === 'AbortError') throw error
    // socket 层失败（服务崩溃/被杀/端口失效）不再把裸 fetch failed 暴露给用户，带上 Python 的最后输出便于定位
    throw new Error(tm('error.localWhisperRequest', { detail: failureDetail(error) }))
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }

  const payload = parsePayload(response.body)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(payload?.error || tm('error.localWhisperFailed', { status: response.status }))
  }
  return payload?.segments ?? []
}

function postJson(
  url: string,
  token: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError())
      return
    }
    const data = Buffer.from(JSON.stringify(payload), 'utf8')
    // 全局 fetch（undici）默认 5 分钟 headers/body 超时，19 分钟音频单次识别会被误判为失败；
    // node:http 默认不设 socket 超时，长任务可以一直等到 Python 返回。
    const request = http.request(new URL(url), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': data.length,
      },
    }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
      response.on('error', reject)
    })

    const onAbort = () => {
      request.destroy()
      reject(cancelledError())
    }
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    signal?.addEventListener('abort', onAbort, { once: true })
    request.on('error', (error) => {
      cleanup()
      reject(error)
    })
    request.on('close', cleanup)
    request.end(data)
  })
}

function parsePayload(body: string): { segments?: WhisperSegment[]; error?: string } | null {
  try {
    return JSON.parse(body) as { segments?: WhisperSegment[]; error?: string }
  } catch {
    return null
  }
}

function failureDetail(error: unknown) {
  // 只有服务进程已经退出时才展示 Python 输出；服务仍在运行时 stderr 里多是启动日志，容易误导
  if (!child) {
    const lines = stderrTail.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (lines.length) return lines.slice(-2).join(' ').slice(0, 240)
  }
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : ''
  return code || (error instanceof Error ? error.message : String(error)) || tm('error.pythonExited')
}

export function stopLocalWhisper() {
  const process = child
  child = null
  readyPromise = null
  activeModel = ''
  baseUrl = ''
  accessToken = ''
  process?.kill()
}

async function ensureLocalWhisper(model: AppSettings['localModel'], dataDir: string, signal?: AbortSignal) {
  if (child && readyPromise && activeModel === model) return waitForReady(readyPromise, signal)
  stopLocalWhisper()
  activeModel = model
  const pending = startServer(model, dataDir)
  readyPromise = pending
  return waitForReady(pending, signal)
}

function waitForReady(promise: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return promise
  if (signal.aborted) {
    stopLocalWhisper()
    return Promise.reject(cancelledError())
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      stopLocalWhisper()
      reject(cancelledError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

async function startServer(model: AppSettings['localModel'], dataDir: string): Promise<void> {
  const rootDir = projectRoot()
  const scriptPath = app.isPackaged && !process.env.ELECTRON_RENDERER_URL
    ? path.join(process.resourcesPath, 'python', 'asr_server.py')
    : path.join(rootDir, 'python', 'asr_server.py')
  const modelDir = path.join(dataDir, 'models')
  fs.mkdirSync(modelDir, { recursive: true })
  const port = await getFreePort()
  accessToken = randomUUID()
  stderrTail = ''
  const pythonPath = await resolvePython(dataDir)
  const serverProcess = spawn(pythonPath, [
    '-u', scriptPath,
    '--model', model,
    '--model-dir', modelDir,
    '--port', String(port),
    '--token', accessToken,
  ], {
    cwd: rootDir,
    windowsHide: true,
    env: {
      ...process.env,
      HF_HUB_OFFLINE: hasDownloadedModel(modelDir, model) ? '1' : '0',
      HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
    },
  })
  child = serverProcess
  baseUrl = `http://127.0.0.1:${port}`

  return new Promise((resolve, reject) => {
    let settled = false
    const timeout = setTimeout(() => {
      if (!settled) {
        stopLocalWhisper()
        reject(new Error(tm('error.localModelTimeout')))
      }
    }, 10 * 60 * 1000)

    serverProcess.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      if (text.includes('LOCAL_WHISPER_READY') && !settled) {
        settled = true
        clearTimeout(timeout)
        resolve()
      }
    })
    serverProcess.stderr.on('data', (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString()}`.slice(-6000)
    })
    serverProcess.once('error', (error) => {
      if (!settled) {
        settled = true
        clearTimeout(timeout)
        reject(new Error(tm('error.pythonStart', { detail: error.message })))
      }
    })
    serverProcess.once('exit', () => {
      if (!settled) {
        settled = true
        clearTimeout(timeout)
        if (stderrTail.includes("No module named 'faster_whisper'") || stderrTail.includes('No module named "faster_whisper"')) {
          reject(new Error(tm('error.fasterWhisperMissing')))
        } else {
          reject(new Error(tm('error.localWhisperStart', { detail: stderrTail.split('\n').slice(-4).join(' ') || tm('error.pythonExited') })))
        }
      }
      if (child === serverProcess) {
        child = null
        readyPromise = null
        baseUrl = ''
      }
    })
  })
}

function hasDownloadedModel(modelDir: string, model: AppSettings['localModel']) {
  const snapshotsDir = path.join(modelDir, `models--Systran--faster-whisper-${model}`, 'snapshots')
  if (!fs.existsSync(snapshotsDir)) return false
  return fs.readdirSync(snapshotsDir).some((snapshot) => fs.existsSync(path.join(snapshotsDir, snapshot, 'model.bin')))
}

function projectRoot() {
  return app.isPackaged && !process.env.ELECTRON_RENDERER_URL
    ? path.dirname(app.getPath('exe'))
    : (process.env.LISTENWRITE_PROJECT_ROOT || process.cwd())
}

function devVenvPython() {
  const rootDir = projectRoot()
  return process.platform === 'win32'
    ? path.join(rootDir, '.venv', 'Scripts', 'python.exe')
    : path.join(rootDir, '.venv', 'bin', 'python')
}

// 首次使用本地识别时一次性准备好 Python 运行时与依赖；开发者已有的环境直接跳过
export async function prepareLocalRuntime(
  dataDir: string,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
) {
  if (process.env.LISTENWRITE_PYTHON) return
  if (!app.isPackaged && fs.existsSync(devVenvPython())) return
  if (localRuntimeStatus(dataDir).ready) return
  await ensurePythonRuntime(dataDir, onProgress, signal)
}

async function resolvePython(dataDir: string) {
  if (process.env.LISTENWRITE_PYTHON) return process.env.LISTENWRITE_PYTHON
  const runtime = localRuntimeStatus(dataDir)
  if (runtime.ready && runtime.pythonPath) return runtime.pythonPath
  const venv = devVenvPython()
  if (!app.isPackaged && fs.existsSync(venv)) return venv
  // 正常流程里 prepareLocalRuntime 已装好，这里只兜底被跳过的调用
  return ensurePythonRuntime(dataDir, () => {})
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = nodeNet.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error(tm('error.noPort')))
        return
      }
      const port = address.port
      server.close(() => resolve(port))
    })
  })
}
