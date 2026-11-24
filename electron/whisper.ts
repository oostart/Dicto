import { net } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { cleanupChunks, splitAudio } from './media'
import { requestQwen } from './qwen'
import { requestLocalWhisper } from './localWhisper'
import type { AppSettings } from '../src/types'

export interface WhisperSegment {
  start: number
  end: number
  text: string
}

interface WhisperResponse {
  text: string
  segments?: WhisperSegment[]
}

const GROQ_MAX_FILE_SIZE = 24 * 1024 * 1024
const QWEN_MAX_FILE_SIZE = 5 * 1024 * 1024

export async function transcribeAudio(
  audioPath: string,
  settings: Pick<AppSettings, 'provider' | 'apiKey' | 'qwenApiKey' | 'localModel'>,
  dataDir: string,
  onProgress?: (percent: number) => void,
): Promise<WhisperSegment[]> {
  const provider = settings.provider
  const maxFileSize = provider === 'local' ? Number.MAX_SAFE_INTEGER : provider === 'qwen' ? QWEN_MAX_FILE_SIZE : GROQ_MAX_FILE_SIZE
  const shouldSplit = fs.statSync(audioPath).size > maxFileSize
  const chunks = shouldSplit
    ? await splitAudio(audioPath, provider === 'qwen' ? 180 : 600)
    : [{ path: audioPath, offset: 0 }]
  const results: WhisperSegment[][] = new Array(chunks.length)
  let nextIndex = 0
  let completed = 0

  try {
    const workers = Array.from({ length: Math.min(provider === 'local' ? 1 : provider === 'qwen' ? 2 : 3, chunks.length) }, async () => {
      while (nextIndex < chunks.length) {
        const index = nextIndex++
        const chunk = chunks[index]
        const segments = provider === 'local'
          ? await requestLocalWhisper(chunk.path, settings.localModel, dataDir)
          : provider === 'qwen'
            ? await requestQwen(chunk.path, settings.qwenApiKey)
            : (await requestWhisper(chunk.path, settings.apiKey)).segments ?? []
        results[index] = segments.map((segment) => ({
          start: segment.start + chunk.offset,
          end: segment.end + chunk.offset,
          text: segment.text.trim(),
        })).filter((segment) => segment.text)
        completed += 1
        onProgress?.((completed / chunks.length) * 100)
      }
    })
    await Promise.all(workers)
    const segments = results.flat().sort((a, b) => a.start - b.start)
    if (!segments.length) throw new Error('AI 未识别到带时间轴的文本，请确认音频中包含清晰语音')
    return segments
  } finally {
    if (shouldSplit) cleanupChunks(audioPath)
  }
}

async function requestWhisper(filePath: string, apiKey: string): Promise<WhisperResponse> {
  const form = new FormData()
  const data = fs.readFileSync(filePath)
  form.append('file', new Blob([data], { type: 'audio/wav' }), path.basename(filePath))
  form.append('model', 'whisper-large-v3-turbo')
  form.append('response_format', 'verbose_json')
  form.append('timestamp_granularities[]', 'segment')

  // Node.js fetch 不会读取系统代理，Electron net.fetch 才能沿用系统的网络配置。
  const response = await net.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  })
  if (!response.ok) {
    const body = await response.text()
    let message = body
    try {
      message = JSON.parse(body)?.error?.message ?? body
    } catch {
      // Groq 的网关错误可能直接返回纯文本。
    }
    if (response.status === 401) message = 'API Key 无效，请在设置中检查后重试'
    if (response.status === 403) message = '当前网络被 Groq 拒绝（403），请更换可用的网络或代理节点后重试'
    throw new Error(`AI 识别失败：${message}`)
  }
  return response.json() as Promise<WhisperResponse>
}
