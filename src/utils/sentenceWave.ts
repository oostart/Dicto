import type { Region } from '../types'

// Dicto extracts 16-bit PCM. Walk RIFF chunks so metadata before "data" is skipped.
export function pcmLayout(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  let stride = 0
  let rate = 0
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) return
  for (let offset = 12; offset + 8 <= buffer.byteLength;) {
    const tag = view.getUint32(offset)
    const size = view.getUint32(offset + 4, true)
    offset += 8
    if (tag === 0x666d7420 && size >= 16) {
      if (view.getUint16(offset, true) !== 1 || view.getUint16(offset + 14, true) !== 16) return
      stride = view.getUint16(offset + 12, true)
      rate = view.getUint32(offset + 4, true)
    }
    if (tag === 0x64617461 && stride && rate) return { offset, stride, rate }
    offset += size + size % 2
  }
}

export async function sentenceWave(url: string, region: Region, signal: AbortSignal) {
  const read = async (start: number, end: number) => {
    const response = await fetch(url, { signal, headers: { Range: `bytes=${start}-${end}` } })
    if (response.status !== 206) throw new Error('Range unavailable')
    return response.arrayBuffer()
  }
  const layout = pcmLayout(await read(0, 4095))
  if (!layout) return []
  const { offset, stride, rate } = layout
  const start = offset + Math.floor(region.start * rate) * stride
  const end = offset + Math.ceil(region.end * rate) * stride - 1
  if (end < start || end - start > 16 * 1024 * 1024) return []
  const samples = new Int16Array(await read(start, end))
  const count = 86
  const peaks = Array.from({ length: count }, (_, i) => {
    let peak = 0
    const limit = Math.floor((i + 1) * samples.length / count)
    for (let j = Math.floor(i * samples.length / count); j < limit; j++) peak = Math.max(peak, Math.abs(samples[j]))
    return peak
  })
  const max = Math.max(1, ...peaks)
  return peaks.map(peak => Math.max(5, Math.sqrt(peak / max) * 100))
}
