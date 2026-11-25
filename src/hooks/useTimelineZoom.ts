import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type WaveSurfer from 'wavesurfer.js'
import { clamp } from '../utils/format'

export const DEFAULT_ZOOM = 40
export const ZOOM_MIN = 10
export const ZOOM_MAX = 400

const round2 = (value: number) => Math.round(value * 100) / 100

interface Options {
  scrollRef: RefObject<HTMLDivElement>
  projectDuration: number
  totalDuration: number
  durationRef: { current: number }
  currentTimeRef: { current: number }
  ready: boolean
  wavesurferRef: RefObject<WaveSurfer | null>
}

// 校对页时间轴的缩放：首帧自适应、Ctrl+滚轮锚点缩放、按钮以播放头为中心缩放
export function useTimelineZoom({ scrollRef, projectDuration, totalDuration, durationRef, currentTimeRef, ready, wavesurferRef }: Options) {
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_ZOOM)
  const pxPerSecRef = useRef(pxPerSec)
  // 初始自适应缩放是否已应用，避免 ready 时重复触发一次重排
  const initialFitRef = useRef(false)
  // offset 统一为「相对滚动视口左边」的像素位置；time 为锚点对应的媒体时间
  const zoomAnchorRef = useRef<{ time: number; offset: number } | null>(null)
  // 连续滚轮在 React 重渲染前累计缩放值，避免多事件互相覆盖
  const zoomTargetRef = useRef<number | null>(null)
  // 滚轮缩放合并到每帧最多一次状态更新
  const zoomFrameRef = useRef<number | null>(null)
  pxPerSecRef.current = pxPerSec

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

  // 首帧绘制前确定初始缩放：避免先按默认 40px/s 渲染、ready 后再跳到自适应比例
  useLayoutEffect(() => {
    if (!initialFitRef.current) {
      const width = scrollRef.current?.clientWidth ?? 0
      if (projectDuration > 0 && width > 0) {
        setPxPerSec(clamp(Math.round(width / projectDuration), 15, 120))
        initialFitRef.current = true
      }
    }
  }, [])

  // 兜底：首帧前没拿到视口宽度（如窗口尚未布局）时，等 ready 后再自适应
  useEffect(() => {
    if (!ready || initialFitRef.current || totalDuration <= 0) return
    const width = scrollRef.current?.clientWidth ?? 0
    if (width > 0) {
      setPxPerSec(clamp(Math.round(width / totalDuration), 15, 120))
      initialFitRef.current = true
    }
  }, [ready, totalDuration])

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

  return { pxPerSec, pxPerSecRef, fitToViewport, zoomByPlayhead }
}
