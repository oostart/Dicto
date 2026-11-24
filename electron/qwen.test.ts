import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

import { parseQwenSegments, parseQwenSse } from './qwen'

describe('Qwen ASR 响应解析', () => {
  it('收集 SSE 中的所有完整句子并转换为秒', () => {
    const events = [
      { output: { text: 'Hello.', sentence: { begin_time: 200, end_time: 1200, text: 'Hello.', sentence_end: true } } },
      { output: { text: 'Hello. World.', sentence: { begin_time: 1500, end_time: 2800, text: 'World.', sentence_end: true } }, usage: { duration: 3 } },
    ]
    const sse = events.map((event) => `event:result\ndata:${JSON.stringify(event)}`).join('\n\n')
    const response = parseQwenSse(sse)
    expect(parseQwenSegments(response, 3)).toEqual([
      { start: 0.2, end: 1.2, text: 'Hello.' },
      { start: 1.5, end: 2.8, text: 'World.' },
    ])
  })

  it('去除流式最终结果中的重复句子', () => {
    const sentence = { begin_time: 0, end_time: 1000, text: 'Hello.', sentence_end: true }
    const response = parseQwenSse(`data:${JSON.stringify({ output: { sentence } })}\n\ndata:${JSON.stringify({ output: { sentence } })}`)
    expect(parseQwenSegments(response, 1)).toHaveLength(1)
  })

  it('普通响应只有全文时使用音频时长兜底', () => {
    expect(parseQwenSegments({ output: { text: 'Hello world.' }, usage: { duration: 4 } }, 4)).toEqual([
      { start: 0, end: 4, text: 'Hello world.' },
    ])
  })
})
