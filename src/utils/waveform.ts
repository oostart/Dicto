// 音轨包络渲染：校对页与练习页共用，逐设备像素列取 min/max 绘制连续波形

export interface WaveformPeakLevel {
  min: Float32Array
  max: Float32Array
  secondsPerBucket: number
}

export interface WaveformPeaks {
  levels: WaveformPeakLevel[]
  duration: number
  peak: number
}

const MAX_PEAK_LEVEL_BUCKETS = 2048

// 构建多分辨率峰值金字塔：只扫一遍采样，后续缩放/滚动都按桶查表，避免每次重扫全部采样
export function buildWaveformPeaks(
  channels: Array<Float32Array | number[]>,
  duration: number,
  baseBucketsPerSecond = 400,
): WaveformPeaks {
  const active = channels.filter((channel) => channel.length > 0)
  const total = duration > 0 ? duration : 1
  const bucketCount = Math.max(1, Math.ceil(total * baseBucketsPerSecond))
  const min = new Float32Array(bucketCount)
  const max = new Float32Array(bucketCount)
  let peak = 0

  const sampleCount = active[0]?.length ?? 0
  if (sampleCount > 0) {
    const samplesPerBucket = sampleCount / bucketCount
    for (let bucket = 0; bucket < bucketCount; bucket += 1) {
      const start = Math.floor(bucket * samplesPerBucket)
      const end = Math.max(start + 1, Math.floor((bucket + 1) * samplesPerBucket))
      let low = 0
      let high = 0
      for (const channel of active) {
        const limit = Math.min(end, channel.length)
        for (let i = start; i < limit; i += 1) {
          const value = channel[i]
          if (value < low) low = value
          else if (value > high) high = value
        }
      }
      min[bucket] = low
      max[bucket] = high
      if (-low > peak) peak = -low
      if (high > peak) peak = high
    }
  }

  const levels: WaveformPeakLevel[] = [{ min, max, secondsPerBucket: total / bucketCount }]
  while (levels[levels.length - 1].min.length > MAX_PEAK_LEVEL_BUCKETS) {
    const prev = levels[levels.length - 1]
    const nextCount = Math.ceil(prev.min.length / 2)
    const nextMin = new Float32Array(nextCount)
    const nextMax = new Float32Array(nextCount)
    for (let index = 0; index < nextCount; index += 1) {
      const left = index * 2
      const right = Math.min(left + 1, prev.min.length - 1)
      nextMin[index] = Math.min(prev.min[left], prev.min[right])
      nextMax[index] = Math.max(prev.max[left], prev.max[right])
    }
    levels.push({ min: nextMin, max: nextMax, secondsPerBucket: total / nextCount })
  }

  return { levels, duration: total, peak: peak || 1 }
}

interface WaveformWindow {
  startTime: number
  pxPerSec: number
  progressTime: number
  waveColor: string
  progressColor: string
}

// 只绘制当前可见窗口：每个设备像素列查 1-2 个峰值桶，与素材总长度无关
export function drawWaveformWindow(canvas: HTMLCanvasElement, peaks: WaveformPeaks, view: WaveformWindow) {
  const cssWidth = canvas.clientWidth
  const cssHeight = canvas.clientHeight
  if (!cssWidth || !cssHeight || !view.pxPerSec) return
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
  const width = Math.max(1, Math.round(cssWidth * dpr))
  const height = Math.max(1, Math.round(cssHeight * dpr))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, width, height)

  const secondsPerPixel = 1 / (view.pxPerSec * dpr)
  let level = peaks.levels[0]
  for (const candidate of peaks.levels) {
    if (candidate.secondsPerBucket <= secondsPerPixel) level = candidate
    else break
  }

  const half = height / 2
  const scale = (half * 0.92) / peaks.peak
  const ups = new Float32Array(width)
  const downs = new Float32Array(width)
  const bucketCount = level.min.length
  for (let x = 0; x < width; x += 1) {
    const time = view.startTime + x * secondsPerPixel
    const first = Math.floor(time / level.secondsPerBucket)
    const last = Math.max(first + 1, Math.ceil((time + secondsPerPixel) / level.secondsPerBucket))
    const startBucket = Math.max(0, first)
    const endBucket = Math.min(bucketCount - 1, last)
    let low = 0
    let high = 0
    for (let bucket = startBucket; bucket <= endBucket; bucket += 1) {
      if (level.min[bucket] < low) low = level.min[bucket]
      if (level.max[bucket] > high) high = level.max[bucket]
    }
    ups[x] = half - high * scale
    downs[x] = half - low * scale
  }

  const path = new Path2D()
  path.moveTo(0, ups[0])
  for (let x = 1; x < width; x += 1) path.lineTo(x, ups[x])
  for (let x = width - 1; x >= 0; x -= 1) path.lineTo(x, downs[x])
  path.closePath()

  ctx.fillStyle = view.waveColor
  ctx.fill(path)

  const progressX = (view.progressTime - view.startTime) * view.pxPerSec * dpr
  if (progressX > 0) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, Math.min(width, progressX), height)
    ctx.clip()
    ctx.fillStyle = view.progressColor
    ctx.fill(path)
    ctx.restore()
  }
}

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
