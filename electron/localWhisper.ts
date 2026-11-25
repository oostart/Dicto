import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import nodeNet from 'node:net'
import path from 'node:path'
import type { AppSettings } from '../src/types'
import { tm } from './i18n'
import type { WhisperSegment } from './whisper'

let child: ChildProcessWithoutNullStreams | null = null
let readyPromise: Promise<void> | null = null
let activeModel = ''
let baseUrl = ''
let accessToken = ''

export async function requestLocalWhisper(
  filePath: string,
  model: AppSettings['localModel'],
  dataDir: string,
): Promise<WhisperSegment[]> {
  await ensureLocalWhisper(model, dataDir)
  const response = await fetch(`${baseUrl}/transcribe`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio_path: filePath }),
  })
  const body = await response.json() as { segments?: WhisperSegment[]; error?: string }
  if (!response.ok) throw new Error(body.error || tm('error.localWhisperFailed', { status: response.status }))
  return body.segments ?? []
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

async function ensureLocalWhisper(model: AppSettings['localModel'], dataDir: string) {
  if (child && readyPromise && activeModel === model) return readyPromise
  stopLocalWhisper()
  activeModel = model
  readyPromise = startServer(model, dataDir)
  return readyPromise
}

async function startServer(model: AppSettings['localModel'], dataDir: string): Promise<void> {
  const rootDir = app.isPackaged && !process.env.ELECTRON_RENDERER_URL
    ? path.dirname(app.getPath('exe'))
    : (process.env.LISTENWRITE_PROJECT_ROOT || process.cwd())
  const scriptPath = app.isPackaged && !process.env.ELECTRON_RENDERER_URL
    ? path.join(process.resourcesPath, 'python', 'asr_server.py')
    : path.join(rootDir, 'python', 'asr_server.py')
  const modelDir = path.join(dataDir, 'models')
  fs.mkdirSync(modelDir, { recursive: true })
  const port = await getFreePort()
  accessToken = randomUUID()
  const pythonPath = findPython(rootDir)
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
    let stderr = ''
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
      stderr = `${stderr}${chunk.toString()}`.slice(-6000)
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
        if (stderr.includes("No module named 'faster_whisper'") || stderr.includes('No module named \"faster_whisper\"')) {
          reject(new Error(tm('error.fasterWhisperMissing')))
        } else {
          reject(new Error(tm('error.localWhisperStart', { detail: stderr.split('\n').slice(-4).join(' ') || tm('error.pythonExited') })))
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

function findPython(rootDir: string) {
  if (process.env.LISTENWRITE_PYTHON) return process.env.LISTENWRITE_PYTHON
  const localPython = process.platform === 'win32'
    ? path.join(rootDir, '.venv', 'Scripts', 'python.exe')
    : path.join(rootDir, '.venv', 'bin', 'python')
  if (fs.existsSync(localPython)) return localPython
  return process.platform === 'win32' ? 'python' : 'python3'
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
