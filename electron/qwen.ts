import { net } from 'electron'
import fs from 'node:fs'
import { tm } from './i18n'
import type { WhisperSegment } from './whisper'

interface QwenSentence {
  begin_time: number
  end_time?: number
  text: string
  sentence_end?: boolean
}

interface QwenResponse {
  output?: {
    text?: string
    sentence?: QwenSentence
    sentences?: QwenSentence[]
  }
  usage?: { duration?: number }
}

const QWEN_ENDPOINT = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'

export async function requestQwen(filePath: string, apiKey: string, signal?: AbortSignal): Promise<WhisperSegment[]> {
  const data = fs.readFileSync(filePath)
  const response = await net.fetch(QWEN_ENDPOINT, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'X-DashScope-SSE': 'enable',
    },
    body: JSON.stringify({
      model: 'qwen-audio-3.1-asr-flash',
      input: {
        messages: [{
          role: 'user',
          content: [{
            type: 'input_audio',
            input_audio: { data: `data:audio/wav;base64,${data.toString('base64')}` },
          }],
        }],
      },
      parameters: { format: 'wav', sample_rate: '16000', language_hints: ['en'] },
    }),
  })

  const body = await response.text()
  if (!response.ok) {
    let message = body
    try {
      const error = JSON.parse(body)
      message = error.message ?? error.error?.message ?? body
    } catch {
      // 网关错误可能直接返回纯文本。
    }
    if (response.status === 401) message = tm('error.qwenKeyInvalid')
    if (response.status === 403) message = tm('error.qwenForbidden')
    throw new Error(tm('error.qwenFailed', { detail: message }))
  }

  const isSse = response.headers.get('content-type')?.includes('text/event-stream') || /^event:/m.test(body)
  const parsed = isSse ? parseQwenSse(body) : JSON.parse(body) as QwenResponse
  return parseQwenSegments(parsed, getWavDuration(data))
}

export function parseQwenSse(text: string): QwenResponse {
  const sentences: QwenSentence[] = []
  let latest: QwenResponse = {}
  for (const block of text.split(/\r?\n\r?\n/)) {
    for (const line of block.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      const event = JSON.parse(payload) as QwenResponse
      latest = event
      if (event.output?.sentence) sentences.push(event.output.sentence)
      if (event.output?.sentences) sentences.push(...event.output.sentences)
    }
  }
  return { ...latest, output: { ...latest.output, sentences } }
}

export function parseQwenSegments(response: QwenResponse, fallbackDuration: number): WhisperSegment[] {
  const candidates = [...(response.output?.sentences ?? [])]
  if (response.output?.sentence) candidates.push(response.output.sentence)
  const seen = new Set<string>()
  const segments = candidates.filter((sentence) => {
    if (!sentence.text.trim() || sentence.sentence_end === false || sentence.end_time === undefined) return false
    const key = `${sentence.begin_time}-${sentence.end_time}-${sentence.text}`
    if (seen.has(key)) return false
    seen.add(key)
    return sentence.begin_time >= 0 && sentence.end_time > sentence.begin_time
  }).map((sentence) => ({
    start: sentence.begin_time / 1000,
    end: sentence.end_time! / 1000,
    text: sentence.text.trim(),
  })).sort((a, b) => a.start - b.start)

  if (segments.length) return segments
  const text = response.output?.text?.trim()
  if (!text) throw new Error(tm('error.qwenNoText'))
  const duration = response.usage?.duration || fallbackDuration
  if (duration <= 0) throw new Error(tm('error.qwenNoTimeline'))
  return [{ start: 0, end: duration, text }]
}

function getWavDuration(data: Buffer): number {
  if (data.length < 44 || data.toString('ascii', 0, 4) !== 'RIFF') return 0
  const byteRate = data.readUInt32LE(28)
  return byteRate > 0 ? Math.max(0, (data.length - 44) / byteRate) : 0
}
