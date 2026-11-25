import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { AlertTriangle, AudioLines, Captions, Loader2, Magnet, Maximize2, Pause, Play, RotateCcw, SkipBack, SkipForward, ZoomIn, ZoomOut } from 'lucide-react'
import type { Project, Region, Segment } from '../types'
import { clamp, formatTime, formatTimePrecise } from '../utils/format'
import { useAppStore } from '../stores/useAppStore'

export interface SubtitleTimelineHandle {
  toggle: () => void
  seekBy: (delta: number) => void
  restart: () => void
  /** 播放指定区间，到达 end 后自动暂停 */
  playSpan: (start: number, end: number) => void
  /** 把播放头定位到指定时间并滚入视口 */
  focusTime: (time: number) => void
}

interface Props {
  project: Project
  segments: Segment[]
  activeId: number | null
  region: Region | null
  playbackRate: number
  onPlaybackRateChange: (rate: number) => void
  snapEnabled: boolean
  onSnapEnabledChange: (enabled: boolean) => void
  onActivate: (id: number) => void
  onRegionChange: (region: Region, persist: boolean) => void
  onTimesChange: (id: number, start: number, end: number, persist: boolean) => void
}

const DEFAULT_ZOOM = 40
const ZOOM_MIN = 10
const ZOOM_MAX = 400
const MIN_SPAN = 0.1
const SNAP_PX = 8
const RULER_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]
const RULER_HEIGHT = 28
const MIN_AUDIO_HEIGHT = 104
const SUBTITLE_HEIGHT = 60

// 单块 canvas 的峰值，供首帧（全局峰值尚未计算）兜底使用
function computePeak(channelData: Array<Float32Array | number[]>) {
  let peak = 0
  for (const channel of channelData) {
    for (let i = 0; i < channel.length; i += 1) {
      const value = Math.abs(channel[i])
      if (value > peak) peak = value
    }
  }
  return peak
}

// 逐设备像素列绘制连续 min/max 包络；fillStyle 由 WaveSurfer 设为 waveColor
function renderEnvelope(channelData: Array<Float32Array | number[]>, ctx: CanvasRenderingContext2D, peak: number) {
  const width = ctx.canvas.width
  const height = ctx.canvas.height
  if (!width || !height) return
  const channels = channelData.filter((channel) => channel.length > 0)
  if (!channels.length) return
  const sampleCount = channels[0].length
  if (!sampleCount) return
  const scalePeak = peak > 0 ? peak : computePeak(channels)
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

interface DragBase {
  originX: number
  moved: boolean
  latestStart: number
  latestEnd: number
}

type BlockDragKind = 'block-move' | 'block-left' | 'block-right'
type RegionDragKind = 'region-move' | 'region-left' | 'region-right'

type DragState =
  | (DragBase & { kind: BlockDragKind; segmentId: number; originStart: number; originEnd: number })
  | (DragBase & { kind: RegionDragKind; originStart: number; originEnd: number })
  | (DragBase & { kind: 'region-new'; anchor: number })
  | (DragBase & { kind: 'scrub'; anchor: number })

const round2 = (value: number) => Math.round(value * 100) / 100

const SubtitleTimeline = forwardRef<SubtitleTimelineHandle, Props>(function SubtitleTimeline(
  { project, segments, activeId, region, playbackRate, onPlaybackRateChange, snapEnabled, onSnapEnabledChange, onActivate, onRegionChange, onTimesChange },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const waveRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const tracksRef = useRef<HTMLDivElement>(null)
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const lastDragAtRef = useRef(0)
  const stopAtRef = useRef<number | null>(null)
  // offset 统一为「相对滚动视口左边」的像素位置；time 为锚点对应的媒体时间
  const zoomAnchorRef = useRef<{ time: number; offset: number } | null>(null)
  // 连续滚轮在 React 重渲染前累计缩放值，避免多事件互相覆盖
  const zoomTargetRef = useRef<number | null>(null)
  // 滚轮缩放合并到每帧最多一次状态更新
  const zoomFrameRef = useRef<number | null>(null)
  // 整段音频的全局峰值，保证多块 canvas 的包络振幅一致
  const peakRef = useRef(0)
  const setCurrentProject = useAppStore((state) => state.setCurrentProject)

  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(project.duration)
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_ZOOM)
  const [audioHeight, setAudioHeight] = useState(MIN_AUDIO_HEIGHT)
  const [dragging, setDragging] = useState(false)
  const [useOriginal, setUseOriginal] = useState(Boolean(project.source_url))
  const [mediaWarning, setMediaWarning] = useState('')
  const [loadError, setLoadError] = useState('')

  const isVisualMedia = /\.(mp4|mkv|mov)$/i.test(project.source_path)
  const canShowVideo = isVisualMedia && useOriginal && Boolean(project.source_url)
  const mediaUrl = canShowVideo && project.source_url ? project.source_url : project.audio_url

  const readyRef = useRef(ready)
  const durationRef = useRef(duration)
  const pxPerSecRef = useRef(pxPerSec)
  const currentTimeRef = useRef(currentTime)
  const audioHeightRef = useRef(audioHeight)
  const segmentsRef = useRef(segments)
  const regionRef = useRef(region)
  const playbackRateRef = useRef(playbackRate)
  const snapEnabledRef = useRef(snapEnabled)
  const callbacksRef = useRef({ onActivate, onRegionChange, onTimesChange })
  readyRef.current = ready
  durationRef.current = duration
  pxPerSecRef.current = pxPerSec
  currentTimeRef.current = currentTime
  audioHeightRef.current = audioHeight
  segmentsRef.current = segments
  regionRef.current = region
  playbackRateRef.current = playbackRate
  snapEnabledRef.current = snapEnabled
  callbacksRef.current = { onActivate, onRegionChange, onTimesChange }

  // 滚轮高频事件合并到每帧最多一次状态更新
  const scheduleZoom = (next: number) => {
    zoomTargetRef.current = next
    if (zoomFrameRef.current != null) return
    zoomFrameRef.current = requestAnimationFrame(() => {
      zoomFrameRef.current = null
      const value = zoomTargetRef.current
      if (value != null) setPxPerSec(value)
    })
  }

  const cancelScheduledZoom = () => {
    if (zoomFrameRef.current != null) {
      cancelAnimationFrame(zoomFrameRef.current)
      zoomFrameRef.current = null
    }
  }

  const activeSegment = segments.find((segment) => segment.id === activeId) ?? null
  const innerWidth = Math.max(1, duration * pxPerSec)
  const totalDuration = duration > 0 ? duration : project.duration

  // 视频画面上的字幕：跟随播放头所在句，落在句间空白时不显示
  const orderedSegments = useMemo(
    () => [...segments].sort((a, b) => a.seq_index - b.seq_index),
    [segments],
  )
  const captionText = canShowVideo
    ? orderedSegments.find((segment) => currentTime >= segment.start_time && currentTime < segment.end_time)?.text ?? ''
    : ''

  const ticks = useMemo(() => {
    let step = RULER_STEPS.find((value) => value * pxPerSec >= 72) ?? RULER_STEPS[RULER_STEPS.length - 1]
    // 极长项目在高倍率下限制刻度数量，避免一次渲染上万个节点
    while (totalDuration / step > 1200) step *= 2
    const list: number[] = []
    for (let time = 0; time <= totalDuration + 0.001; time += step) list.push(Math.round(time * 1000) / 1000)
    return { step, list }
  }, [pxPerSec, totalDuration])

  // 创建 WaveSurfer：视频元素同时作为媒体源，波形容器宽度由时间轴内容宽度决定
  useEffect(() => {
    if (!waveRef.current || !videoRef.current || !mediaUrl) return
    setReady(false)
    setLoadError('')
    setCurrentTime(0)
    setPlaying(false)
    stopAtRef.current = null
    peakRef.current = 0
    const wavesurfer = WaveSurfer.create({
      container: waveRef.current,
      media: videoRef.current,
      url: mediaUrl,
      height: audioHeightRef.current,
      waveColor: '#c3cce4',
      progressColor: '#7183ef',
      cursorWidth: 0,
      interact: false,
      dragToSeek: false,
      autoScroll: false,
      hideScrollbar: true,
      fillParent: true,
      renderFunction: (data, ctx) => renderEnvelope(data, ctx, peakRef.current),
    })
    wavesurferRef.current = wavesurfer

    let lastPaint = 0
    const paintTime = (time: number) => {
      const stopAt = stopAtRef.current
      if (stopAt != null && time >= stopAt - 0.01) {
        stopAtRef.current = null
        wavesurfer.pause()
      }
      // 播放中按 ~20fps 更新播放头，避免长项目每帧重绘全部字幕块
      const now = performance.now()
      if (wavesurfer.isPlaying() && now - lastPaint < 50) return
      lastPaint = now
      setCurrentTime(time)
    }
    wavesurfer.on('ready', () => {
      const total = wavesurfer.getDuration()
      // 计算整段音频的全局峰值，避免每块 canvas 各自归一化导致振幅跳变
      const buffer = wavesurfer.getDecodedData()
      let peak = 0
      if (buffer) {
        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
          const data = buffer.getChannelData(channel)
          for (let i = 0; i < data.length; i += 1) {
            const value = Math.abs(data[i])
            if (value > peak) peak = value
          }
        }
      }
      peakRef.current = peak || 1
      setDuration(total)
      setReady(true)
      wavesurfer.setPlaybackRate(playbackRateRef.current, true)
      const viewportWidth = scrollRef.current?.clientWidth ?? 0
      if (total > 0 && viewportWidth > 0) {
        setPxPerSec(clamp(Math.round(viewportWidth / total), 15, 120))
      }
    })
    wavesurfer.on('play', () => setPlaying(true))
    wavesurfer.on('pause', () => setPlaying(false))
    wavesurfer.on('finish', () => {
      setPlaying(false)
      stopAtRef.current = null
    })
    wavesurfer.on('timeupdate', paintTime)
    wavesurfer.on('audioprocess', paintTime)
    wavesurfer.on('error', (error) => setLoadError(error instanceof Error ? error.message : '音频波形加载失败'))

    return () => {
      stopAtRef.current = null
      wavesurfer.destroy()
      wavesurferRef.current = null
    }
  }, [project.id, mediaUrl])

  useEffect(() => {
    wavesurferRef.current?.setPlaybackRate(playbackRate, true)
  }, [playbackRate])

  // 时间轴撑满剩余高度：实测横向滚动条后，把剩余高度全部分配给音轨
  useLayoutEffect(() => {
    const tracks = tracksRef.current
    if (!tracks) return
    let frame: number | null = null
    const apply = () => {
      frame = null
      const viewport = scrollRef.current
      const scrollbar = viewport ? viewport.offsetHeight - viewport.clientHeight : 6
      const next = Math.max(
        MIN_AUDIO_HEIGHT,
        Math.round(tracks.clientHeight - RULER_HEIGHT - SUBTITLE_HEIGHT - scrollbar),
      )
      setAudioHeight((current) => (current === next ? current : next))
    }
    apply()
    const observer = new ResizeObserver(() => {
      if (frame != null) return
      frame = requestAnimationFrame(apply)
    })
    observer.observe(tracks)
    return () => {
      if (frame != null) cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [])

  // 音轨高度变化后按新高度重绘波形（绘制前完成，避免高度滞后一帧）
  useLayoutEffect(() => {
    const wavesurfer = wavesurferRef.current
    if (!ready || !wavesurfer) return
    wavesurfer.setOptions({ height: audioHeight })
  }, [audioHeight, ready])

  // 缩放锚点与波形重绘：都在 DOM 宽度更新后、浏览器绘制前同步完成，避免闪一帧旧画面
  useLayoutEffect(() => {
    const viewport = scrollRef.current
    if (viewport) {
      const anchor = zoomAnchorRef.current
      if (anchor) {
        const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
        viewport.scrollLeft = clamp(anchor.time * pxPerSec - anchor.offset, 0, maxScroll)
        zoomAnchorRef.current = null
      }
    }
    zoomTargetRef.current = pxPerSec

    const wavesurfer = wavesurferRef.current
    if (ready && wavesurfer && wavesurfer.getDecodedData()) {
      wavesurfer.zoom(0)
    }
  }, [pxPerSec, ready])

  // 播放时让播放头保持在视口内
  useEffect(() => {
    if (!playing) return
    const viewport = scrollRef.current
    if (!viewport) return
    const x = currentTime * pxPerSec
    const start = viewport.scrollLeft
    const width = viewport.clientWidth
    if (x < start + 24 || x > start + width - 64) {
      viewport.scrollLeft = Math.max(0, x - width * 0.3)
    }
  }, [currentTime, playing, pxPerSec])

  const seekTo = (time: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    const total = durationRef.current || wavesurfer.getDuration()
    const next = clamp(time, 0, total)
    stopAtRef.current = null
    wavesurfer.setTime(next)
    setCurrentTime(next)
  }

  const scrollTimeIntoView = (time: number, smooth = true, margin = 24) => {
    const viewport = scrollRef.current
    if (!viewport) return
    const x = time * pxPerSecRef.current
    const start = viewport.scrollLeft
    const width = viewport.clientWidth
    const rightMargin = Math.max(8, margin)
    if (x >= start + margin && x <= start + width - rightMargin) return
    const target = Math.max(0, x - width * 0.3)
    viewport.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'auto' })
  }

  const toggle = () => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    if (wavesurfer.isPlaying()) {
      wavesurfer.pause()
      stopAtRef.current = null
      return
    }
    stopAtRef.current = null
    const total = durationRef.current
    if (total > 0 && wavesurfer.getCurrentTime() >= total - 0.05) wavesurfer.setTime(0)
    void wavesurfer.play()
  }

  const restart = () => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    stopAtRef.current = null
    const start = regionRef.current?.start ?? 0
    wavesurfer.setTime(start)
    setCurrentTime(start)
    scrollTimeIntoView(start)
    void wavesurfer.play()
  }

  const seekBy = (delta: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    seekTo(wavesurfer.getCurrentTime() + delta)
  }

  const playSpan = (start: number, end: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    stopAtRef.current = end
    wavesurfer.setTime(start)
    setCurrentTime(start)
    scrollTimeIntoView(start)
    void wavesurfer.play()
  }

  useImperativeHandle(ref, () => ({
    toggle,
    seekBy,
    restart,
    playSpan,
    focusTime: (time) => {
      seekTo(time)
      // 点击已可见的字幕块时不要滚动视口，避免拖动起点被带走
      scrollTimeIntoView(time, true, 0)
    },
  }), [ready])

  const fitToViewport = () => {
    const viewport = scrollRef.current
    if (!viewport || totalDuration <= 0) return
    cancelScheduledZoom()
    const next = clamp(round2(viewport.clientWidth / totalDuration), ZOOM_MIN, ZOOM_MAX)
    zoomAnchorRef.current = null
    zoomTargetRef.current = next
    setPxPerSec(next)
    viewport.scrollLeft = 0
  }

  // 按钮缩放：以播放头为中心等比缩放；播放头不在视口内时缩放后落到视口中央
  const zoomByPlayhead = (factor: number) => {
    const viewport = scrollRef.current
    const total = durationRef.current
    if (!viewport || total <= 0) return
    const pps = pxPerSecRef.current
    const next = clamp(round2(pps * factor), ZOOM_MIN, ZOOM_MAX)
    if (Math.abs(next - pps) < 0.01) return
    cancelScheduledZoom()
    const width = viewport.clientWidth
    const playheadX = currentTimeRef.current * pps - viewport.scrollLeft
    const offset = playheadX >= 0 && playheadX <= width ? playheadX : width / 2
    zoomTargetRef.current = next
    zoomAnchorRef.current = { time: currentTimeRef.current, offset }
    setPxPerSec(next)
  }

  // Ctrl / Cmd + 滚轮缩放，普通滚轮横向滚动
  useEffect(() => {
    const viewport = scrollRef.current
    if (!viewport) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        if (!event.deltaY) return
        const pps = pxPerSecRef.current
        const base = zoomTargetRef.current ?? pps
        // 指数因子实现等比缩放，单次事件最多放大/缩小 2 倍
        const factor = clamp(Math.exp(-event.deltaY * 0.0015), 0.5, 2)
        const next = clamp(round2(base * factor), ZOOM_MIN, ZOOM_MAX)
        if (next === base) return
        const rect = viewport.getBoundingClientRect()
        const offset = clamp(event.clientX - rect.left, 0, viewport.clientWidth)
        const time = clamp((viewport.scrollLeft + offset) / pps, 0, durationRef.current)
        zoomTargetRef.current = next
        zoomAnchorRef.current = { time, offset }
        scheduleZoom(next)
        return
      }
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      if (!viewport.scrollWidth || viewport.scrollWidth <= viewport.clientWidth) return
      event.preventDefault()
      viewport.scrollLeft += event.deltaY
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      viewport.removeEventListener('wheel', onWheel)
      cancelScheduledZoom()
    }
  }, [])

  const timeAt = (clientX: number) => {
    const rect = innerRef.current?.getBoundingClientRect()
    if (!rect || pxPerSecRef.current <= 0) return 0
    return clamp((clientX - rect.left) / pxPerSecRef.current, 0, durationRef.current)
  }

  const snapTime = (value: number, candidates: number[], pps: number) => {
    const threshold = SNAP_PX / pps
    let result = value
    let best = threshold
    for (const candidate of candidates) {
      const distance = Math.abs(candidate - value)
      if (distance <= best) {
        best = distance
        result = candidate
      }
    }
    return result
  }

  // 拖动：窗口级监听，松手落库
  useEffect(() => {
    if (!dragging) return

    const handleMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const pps = pxPerSecRef.current
      const total = durationRef.current
      if (Math.abs(event.clientX - drag.originX) > 2) drag.moved = true
      const dx = (event.clientX - drag.originX) / pps
      const callbacks = callbacksRef.current

      if (drag.kind === 'scrub') {
        seekTo(drag.anchor + dx)
        return
      }

      if (drag.kind === 'region-new') {
        const edge = clamp(drag.anchor + dx, 0, total)
        let start = round2(Math.min(drag.anchor, edge))
        let end = round2(Math.max(drag.anchor, edge))
        if (end - start < MIN_SPAN) end = round2(Math.min(total, start + MIN_SPAN))
        drag.latestStart = start
        drag.latestEnd = end
        if (drag.moved) callbacks.onRegionChange({ start, end }, false)
        return
      }

      if (drag.kind === 'region-move' || drag.kind === 'region-left' || drag.kind === 'region-right') {
        const span = drag.originEnd - drag.originStart
        let start = drag.originStart
        let end = drag.originEnd
        if (drag.kind === 'region-move') {
          start = clamp(drag.originStart + dx, 0, Math.max(0, total - span))
          end = start + span
        } else if (drag.kind === 'region-left') {
          start = clamp(drag.originStart + dx, 0, drag.originEnd - MIN_SPAN)
        } else {
          end = clamp(drag.originEnd + dx, drag.originStart + MIN_SPAN, total)
        }
        start = round2(start)
        end = round2(end)
        drag.latestStart = start
        drag.latestEnd = end
        callbacks.onRegionChange({ start, end }, false)
        return
      }

      if (!('segmentId' in drag)) return
      const ordered = [...segmentsRef.current].sort((a, b) => a.seq_index - b.seq_index)
      const index = ordered.findIndex((item) => item.id === drag.segmentId)
      const prev = index > 0 ? ordered[index - 1] : undefined
      const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : undefined
      const minStart = prev ? prev.end_time : 0
      const maxEnd = Math.min(next ? next.start_time : total, total)
      const playhead = currentTimeRef.current
      const candidates = [playhead, 0, total, prev?.end_time, next?.start_time].filter((value): value is number => typeof value === 'number')
      // 吸附开关关闭时完全跟随鼠标，仍保留相邻句不重叠的硬约束
      const snap = (value: number) => (snapEnabledRef.current ? snapTime(value, candidates, pps) : value)

      let start = drag.originStart
      let end = drag.originEnd

      if (drag.kind === 'block-move') {
        const span = drag.originEnd - drag.originStart
        const lower = minStart
        const upper = maxEnd - span
        start = snap(drag.originStart + dx)
        start = upper >= lower ? clamp(start, lower, upper) : drag.originStart
        end = start + span
      } else if (drag.kind === 'block-left') {
        const upper = drag.originEnd - MIN_SPAN
        start = snap(drag.originStart + dx)
        start = upper >= minStart ? clamp(start, minStart, upper) : drag.originStart
        end = drag.originEnd
      } else {
        const lower = drag.originStart + MIN_SPAN
        end = snap(drag.originEnd + dx)
        end = maxEnd >= lower ? clamp(end, lower, maxEnd) : drag.originEnd
        start = drag.originStart
      }

      start = round2(start)
      end = round2(end)
      drag.latestStart = start
      drag.latestEnd = end
      callbacks.onTimesChange(drag.segmentId, start, end, false)
    }

    const handleUp = () => {
      const drag = dragRef.current
      dragRef.current = null
      setDragging(false)
      if (!drag) return
      if (drag.moved) lastDragAtRef.current = Date.now()
      const callbacks = callbacksRef.current
      if (drag.kind === 'scrub') return
      if (drag.kind === 'region-new') {
        if (drag.moved) callbacks.onRegionChange({ start: drag.latestStart, end: drag.latestEnd }, true)
        return
      }
      if (drag.kind === 'region-move' || drag.kind === 'region-left' || drag.kind === 'region-right') {
        if (drag.moved) callbacks.onRegionChange({ start: drag.latestStart, end: drag.latestEnd }, true)
        return
      }
      if ('segmentId' in drag) {
        callbacks.onTimesChange(drag.segmentId, drag.latestStart, drag.latestEnd, true)
      }
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleUp)
    }
  }, [dragging])

  const beginSeekDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const time = timeAt(event.clientX)
    if (event.shiftKey) {
      event.preventDefault()
      dragRef.current = {
        kind: 'region-new',
        originX: event.clientX,
        moved: false,
        latestStart: time,
        latestEnd: time,
        anchor: time,
      }
      setDragging(true)
      return
    }
    seekTo(time)
    dragRef.current = {
      kind: 'scrub',
      originX: event.clientX,
      moved: false,
      latestStart: time,
      latestEnd: time,
      anchor: time,
    }
    setDragging(true)
  }

  const beginBlockDrag = (event: ReactPointerEvent<HTMLDivElement>, segment: Segment, kind: BlockDragKind) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    callbacksRef.current.onActivate(segment.id)
    dragRef.current = {
      kind,
      originX: event.clientX,
      moved: false,
      latestStart: segment.start_time,
      latestEnd: segment.end_time,
      segmentId: segment.id,
      originStart: segment.start_time,
      originEnd: segment.end_time,
    }
    setDragging(true)
  }

  const beginRegionDrag = (event: ReactPointerEvent<HTMLDivElement>, kind: RegionDragKind) => {
    const activeRegion = regionRef.current
    if (!activeRegion || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = {
      kind,
      originX: event.clientX,
      moved: false,
      latestStart: activeRegion.start,
      latestEnd: activeRegion.end,
      originStart: activeRegion.start,
      originEnd: activeRegion.end,
    }
    setDragging(true)
  }

  const relocate = async () => {
    const selected = await window.api.relocateMedia()
    if (!selected) return
    const updated = await window.api.relocateProject(project.id, selected.path)
    if (updated) {
      setCurrentProject(updated)
      setUseOriginal(true)
      setMediaWarning('')
    }
  }

  return (
    <>
      <section className="panel col-start-2 row-start-1 flex h-full min-h-0 flex-col overflow-hidden">
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[#111728]">
          {project.source_path && project.source_exists === false && (
            <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 bg-amber-50/95 px-4 py-2 text-xs text-amber-800">
              <span className="flex items-center gap-2"><AlertTriangle size={14} />原始文件缺失，已切换为本地缓存音频</span>
              <button className="font-semibold underline underline-offset-2" onClick={() => void relocate()}>重新定位</button>
            </div>
          )}
          {mediaWarning && <div className="absolute inset-x-0 top-0 z-10 bg-amber-50/95 px-4 py-2 text-xs text-amber-800">{mediaWarning}</div>}
          {canShowVideo ? (
            <video
              ref={videoRef}
              src={mediaUrl}
              playsInline
              preload="auto"
              className="h-full w-full object-contain"
              onError={() => {
                setUseOriginal(false)
                setMediaWarning('视频无法解码，已自动使用抽离后的音频继续校对')
              }}
            />
          ) : (
            <>
              <video
                ref={videoRef}
                src={mediaUrl}
                className="hidden"
                onError={() => {
                  if (useOriginal) {
                    setUseOriginal(false)
                    setMediaWarning('原媒体无法播放，已自动使用缓存音频')
                  }
                }}
              />
              <div className="flex flex-col items-center text-white/55">
                <AudioLines size={36} />
                <p className="mt-3 text-sm">{isVisualMedia ? '视频不可用' : '音频项目 · 无视频画面'}</p>
                <p className="mt-1 text-[11px] text-white/35">{project.title}</p>
              </div>
            </>
          )}
          {!ready && !loadError && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0b1020]/50 text-xs text-white/70">
              <Loader2 size={17} className="mr-2 animate-spin" />正在加载媒体…
            </div>
          )}
          {loadError && <div className="absolute inset-0 flex items-center justify-center bg-[#0b1020]/80 px-6 text-center text-xs text-red-300">{loadError}</div>}
          {captionText && (
            <div className="pointer-events-none absolute inset-x-0 bottom-[6%] z-10 flex justify-center px-6">
              <p
                className="max-w-[86%] rounded-md bg-black/45 px-3 py-1.5 text-center font-medium leading-snug text-white/95"
                style={{ fontSize: 'clamp(13px, 1.35vw, 20px)', textShadow: '0 1px 3px rgba(0,0,0,.55)' }}
              >
                {captionText}
              </p>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-[#eef0f4] px-4 py-2.5">
          <div className="flex items-center gap-1">
            <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); restart() }} title="从练习区间起点重播"><RotateCcw size={16} /></button>
            <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); seekBy(-3) }} title="快退 3 秒"><SkipBack size={17} /></button>
            <button
              onClick={(event) => { event.currentTarget.blur(); toggle() }}
              disabled={!ready}
              className="mx-1 flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white transition hover:bg-accent disabled:opacity-40"
              title="播放 / 暂停 (Space)"
            >
              {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} className="ml-0.5" fill="currentColor" />}
            </button>
            <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); seekBy(3) }} title="快进 3 秒"><SkipForward size={17} /></button>
            <div className="ml-3 font-mono text-[11px] tabular-nums text-muted">
              <span className="text-ink">{formatTime(currentTime, true)}</span>
              <span className="mx-1.5 text-[#c5cad4]">/</span>
              {formatTime(totalDuration, true)}
            </div>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-[#f2f3f7] p-1">
            {[0.5, 0.75, 1, 1.25].map((rate) => (
              <button
                key={rate}
                onClick={(event) => { event.currentTarget.blur(); onPlaybackRateChange(rate) }}
                className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition ${playbackRate === rate ? 'bg-white text-accent shadow-sm' : 'text-muted hover:text-ink'}`}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel col-span-3 row-start-2 flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#eceef3] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[#5e687e]">
            <Captions size={15} className="text-accent" />
            <span>时间轴</span>
            <span className="text-[10px] font-normal text-muted">{segments.length} 句</span>
            {region && (
              <>
                <span className="ml-1 rounded-md bg-[#f0f2ff] px-2 py-1 font-mono text-[10px] font-medium text-accent">
                  {formatTimePrecise(region.start)} — {formatTimePrecise(region.end)}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={snapEnabled}
              onClick={(event) => { event.currentTarget.blur(); onSnapEnabledChange(!snapEnabled) }}
              title="拖动字幕块时自动吸附到播放头与相邻句边界"
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                snapEnabled ? 'border-accent/40 bg-[#f0f2ff] text-accent' : 'border-[#e3e6ec] bg-white text-muted hover:text-ink'
              }`}
            >
              <Magnet size={12} />
              吸附
              <span className={`relative h-3.5 w-6 rounded-full transition ${snapEnabled ? 'bg-accent' : 'bg-[#d9dde5]'}`}>
                <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow-sm transition ${snapEnabled ? 'left-3' : 'left-0.5'}`} />
              </span>
            </button>
            <button className="icon-btn h-7 w-7" title="适应窗口" onClick={fitToViewport} disabled={!ready}><Maximize2 size={13} /></button>
            <div className="flex items-center rounded-lg bg-[#f2f3f7] p-0.5">
              <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition hover:bg-white hover:text-ink disabled:opacity-30" disabled={!ready || pxPerSec <= ZOOM_MIN + 0.01} onClick={() => zoomByPlayhead(0.8)} title="以播放头为中心缩小"><ZoomOut size={13} /></button>
              <span className="w-10 text-center font-mono text-[10px] font-semibold tabular-nums text-muted">{Math.round((pxPerSec / DEFAULT_ZOOM) * 100)}%</span>
              <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition hover:bg-white hover:text-ink disabled:opacity-30" disabled={!ready || pxPerSec >= ZOOM_MAX - 0.01} onClick={() => zoomByPlayhead(1.25)} title="以播放头为中心放大"><ZoomIn size={13} /></button>
            </div>
          </div>
        </div>

        <div ref={tracksRef} className="flex min-h-0 flex-1">
          <div className="w-14 shrink-0 overflow-hidden border-r border-[#eef0f4] bg-[#fafbfc] text-[10px] text-muted">
            <div className="flex items-center justify-center" style={{ height: RULER_HEIGHT }}>时间</div>
            <div className="flex flex-col items-center justify-center gap-1 border-t border-[#f0f1f4]" style={{ height: audioHeight }}><AudioLines size={13} /><span>音轨</span></div>
            <div className="flex flex-col items-center justify-center gap-1 border-t border-[#f0f1f4]" style={{ height: SUBTITLE_HEIGHT }}><Captions size={13} /><span>字幕</span></div>
          </div>

          <div ref={scrollRef} className="relative min-w-0 flex-1 overflow-x-scroll overflow-y-hidden" style={{ cursor: dragging ? 'grabbing' : undefined }}>
            <div ref={innerRef} className="relative select-none" style={{ width: innerWidth, height: RULER_HEIGHT + audioHeight + SUBTITLE_HEIGHT }}>
              {/* 标尺 */}
              <div className="relative border-b border-[#eef0f4] bg-[#fbfcfe]" style={{ height: RULER_HEIGHT }} onPointerDown={beginSeekDrag}>
                {ticks.list.map((time) => (
                  <div key={time} className="absolute top-0 h-full" style={{ left: time * pxPerSec }}>
                    <div className="h-2 w-px bg-[#d9deeb]" />
                    <span className="absolute left-1 top-1 whitespace-nowrap font-mono text-[9px] text-[#9aa3b5]">
                      {ticks.step < 1 ? formatTimePrecise(time) : formatTime(time)}
                    </span>
                  </div>
                ))}
                {region && (
                  <>
                    <div
                      className="absolute bottom-0 h-2 cursor-grab rounded-sm bg-accent/25 transition hover:bg-accent/40"
                      style={{ left: region.start * pxPerSec, width: Math.max(2, (region.end - region.start) * pxPerSec) }}
                      onPointerDown={(event) => beginRegionDrag(event, 'region-move')}
                    />
                    <div className="absolute top-0 h-full w-2 -translate-x-1/2 cursor-ew-resize rounded-full bg-accent/70 transition hover:bg-accent" style={{ left: region.start * pxPerSec }} onPointerDown={(event) => beginRegionDrag(event, 'region-left')} />
                    <div className="absolute top-0 h-full w-2 -translate-x-1/2 cursor-ew-resize rounded-full bg-accent/70 transition hover:bg-accent" style={{ left: region.end * pxPerSec }} onPointerDown={(event) => beginRegionDrag(event, 'region-right')} />
                  </>
                )}
              </div>

              {/* 音轨 */}
              <div className="relative overflow-hidden border-b border-[#eef0f4]" style={{ height: audioHeight }} onPointerDown={beginSeekDrag}>
                <div className="pointer-events-none absolute inset-x-0 top-1/2 z-0 h-px bg-[#eef1f7]" />
                <div ref={waveRef} className="relative z-10 h-full w-full" />
                {activeSegment && (
                  <div
                    className="pointer-events-none absolute inset-y-0 z-20 bg-accent/[0.08]"
                    style={{ left: activeSegment.start_time * pxPerSec, width: Math.max(1, (activeSegment.end_time - activeSegment.start_time) * pxPerSec) }}
                  />
                )}
                {!ready && !loadError && <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-white/60 text-[10px] text-muted">正在绘制波形…</div>}
              </div>

              {/* 字幕轨 */}
              <div className="relative bg-[#fcfdff]" style={{ height: SUBTITLE_HEIGHT }} onPointerDown={beginSeekDrag}>
                {segments.map((segment) => {
                  const left = segment.start_time * pxPerSec
                  const width = Math.max(2, (segment.end_time - segment.start_time) * pxPerSec)
                  const active = segment.id === activeId
                  return (
                    <div
                      key={segment.id}
                      className={`group absolute inset-y-1 cursor-grab rounded-md border transition ${active ? 'border-accent bg-[#eef1ff] shadow-sm' : 'border-[#dfe4f7] bg-[#f4f6ff] hover:border-[#b9c4ef]'}`}
                      style={{ left, width, zIndex: active ? 20 : 10 }}
                      title={`${segment.text}\n${formatTimePrecise(segment.start_time)} — ${formatTimePrecise(segment.end_time)}`}
                      onPointerDown={(event) => beginBlockDrag(event, segment, 'block-move')}
                      onDoubleClick={(event) => {
                        event.stopPropagation()
                        if (Date.now() - lastDragAtRef.current > 200) playSpan(segment.start_time, segment.end_time)
                      }}
                    >
                      <div className="pointer-events-none flex h-full flex-col justify-center gap-0.5 overflow-hidden px-1.5">
                        {width >= 60 && (
                          <p className={`truncate text-[11px] leading-4 ${active ? 'font-medium text-[#3345a8]' : 'text-[#55607a]'}`}>{segment.text}</p>
                        )}
                        {width >= 84 && (
                          <p className="truncate font-mono text-[9px] text-[#8d97ad]">{formatTimePrecise(segment.start_time)} → {formatTimePrecise(segment.end_time)}</p>
                        )}
                      </div>
                      {segment.is_edited ? <span className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-mint" /> : null}
                      <div className="absolute inset-y-0 -left-1 w-2 cursor-ew-resize opacity-0 transition group-hover:opacity-100" onPointerDown={(event) => beginBlockDrag(event, segment, 'block-left')} />
                      <div className="absolute inset-y-0 -right-1 w-2 cursor-ew-resize opacity-0 transition group-hover:opacity-100" onPointerDown={(event) => beginBlockDrag(event, segment, 'block-right')} />
                    </div>
                  )
                })}
                {!segments.length && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] text-muted">暂无字幕</div>}
              </div>

              {/* 练习区间带（覆盖轨道，不拦截操作） */}
              {region && (
                <div
                  className="pointer-events-none absolute z-20 border-x border-accent/30 bg-accent/[0.05]"
                  style={{ top: RULER_HEIGHT, bottom: 0, left: region.start * pxPerSec, width: Math.max(1, (region.end - region.start) * pxPerSec) }}
                />
              )}

              {/* 播放头 */}
              <div className="pointer-events-none absolute bottom-0 top-0 z-30 w-px bg-accent" style={{ left: currentTime * pxPerSec }}>
                <div className="absolute -left-[5px] top-0 h-2.5 w-[11px] rounded-b-sm bg-accent" />
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  )
})

export default SubtitleTimeline
