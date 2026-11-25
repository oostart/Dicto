// 音轨包络渲染：校对页与练习页共用，逐设备像素列取 min/max 绘制连续波形

export function computeWaveformPeak(channels: Array<Float32Array | number[]>) {
  let peak = 0
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      const value = Math.abs(channel[i])
      if (value > peak) peak = value
    }
  }
  return peak
}

// fillStyle 由 WaveSurfer 设为 waveColor
export function renderWaveformEnvelope(
  channelData: Array<Float32Array | number[]>,
  ctx: CanvasRenderingContext2D,
  peak: number,
) {
  const width = ctx.canvas.width
  const height = ctx.canvas.height
  if (!width || !height) return
  const channels = channelData.filter((channel) => channel.length > 0)
  if (!channels.length) return
  const sampleCount = channels[0].length
  if (!sampleCount) return
  const scalePeak = peak > 0 ? peak : computeWaveformPeak(channels)
  if (!scalePeak) return

  const samplesPerPixel = sampleCount / width
  const lows = new Float32Array(width)
  const highs = new Float32Array(width)
  for (let x = 0; x < width; x += 1) {
    const start = Math.floor(x * samplesPerPixel)
    const end = Math.max(start + 1, Math.floor((x + 1) * samplesPerPixel))
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    for (const channel of channels) {
      const limit = Math.min(end, channel.length)
      for (let i = start; i < limit; i += 1) {
        const value = channel[i]
        if (value < min) min = value
        if (value > max) max = value
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0
      max = 0
    }
    lows[x] = min
    highs[x] = max
  }

  const half = height / 2
  const scale = (half * 0.92) / scalePeak
  ctx.beginPath()
  for (let x = 0; x < width; x += 1) {
    const y = half - highs[x] * scale
    if (x === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  for (let x = width - 1; x >= 0; x -= 1) {
    ctx.lineTo(x, half - lows[x] * scale)
  }
  ctx.closePath()
  ctx.fill()
}
