import { describe, expect, it, vi } from 'vitest'
import { pcmLayout, sentenceWave } from './sentenceWave'

function header() {
  const buffer = new ArrayBuffer(54)
  const view = new DataView(buffer)
  view.setUint32(0, 0x52494646)
  view.setUint32(8, 0x57415645)
  view.setUint32(12, 0x666d7420)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x4a554e4b)
  view.setUint32(40, 1, true)
  view.setUint32(46, 0x64617461)
  return buffer
}

describe('sentence waveform', () => {
  it('skips odd-sized metadata with padding', () => {
    expect(pcmLayout(header())).toEqual({ offset: 54, stride: 2, rate: 16000 })
  })
  it('reads only the selected frames and scales the largest peak', async () => {
    const samples = new Int16Array(16000)
    samples[0] = -30000
    const fetchRange = vi.fn().mockResolvedValueOnce(new Response(header(), { status: 206 }))
      .mockResolvedValueOnce(new Response(samples, { status: 206 }))
    vi.stubGlobal('fetch', fetchRange)
    try {
      const result = await sentenceWave('sample', { start: 2, end: 3 }, new AbortController().signal)
      expect(fetchRange.mock.calls[1][1].headers.Range).toBe('bytes=64054-96053')
      expect(result[0]).toBe(100)
      expect(result[1]).toBe(5)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
