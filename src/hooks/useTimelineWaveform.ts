import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { buildWaveformPeaks, drawWaveformWindow, type WaveformPeaks } from '../utils/waveform'

interface Options {
  ready: boolean
  getAudioBuffer: () => AudioBuffer | null
  projectId: string
  scrollRef: RefObject<HTMLDivElement>
  pxPerSec: number
  audioHeight: number
  currentTime: number
}

// 校对页虚拟化波形：预计算峰值金字塔，只绘制当前可见窗口，长素材缩放/滚动开销恒定
export function useTimelineWaveform({ ready, getAudioBuffer, projectId, scrollRef, pxPerSec, audioHeight, currentTime }: Options) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const peaksRef = useRef<WaveformPeaks | null>(null)
  const frameRef = useRef<number | null>(null)
  const getBufferRef = useRef(getAudioBuffer)
  const pxPerSecRef = useRef(pxPerSec)
  const currentTimeRef = useRef(currentTime)
  getBufferRef.current = getAudioBuffer
  pxPerSecRef.current = pxPerSec
  currentTimeRef.current = currentTime

  const draw = () => {
    const canvas = canvasRef.current
    const viewport = scrollRef.current
    const peaks = peaksRef.current
    if (!canvas || !viewport || !peaks) return
    drawWaveformWindow(canvas, peaks, {
      startTime: viewport.scrollLeft / pxPerSecRef.current,
      pxPerSec: pxPerSecRef.current,
      progressTime: currentTimeRef.current,
      waveColor: '#c3cce4',
      progressColor: '#7183ef',
    })
  }

  const scheduleDraw = () => {
    if (frameRef.current != null) return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      draw()
    })
  }

  // 解码完成后构建峰值金字塔（只做一次），随后立即绘制首帧
  useEffect(() => {
    peaksRef.current = null
    if (!ready) return
    let cancelled = false
    const frame = requestAnimationFrame(() => {
      if (cancelled) return
      const buffer = getBufferRef.current()
      if (!buffer) return
      const channels: Float32Array[] = []
      for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
        channels.push(buffer.getChannelData(channel))
      }
      peaksRef.current = buildWaveformPeaks(channels, buffer.duration)
      draw()
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, projectId])

  // 视口尺寸变化（窗口缩放、布局变化）后重绘
  useEffect(() => {
    const viewport = scrollRef.current
    if (!viewport) return
    const observer = new ResizeObserver(() => scheduleDraw())
    observer.observe(viewport)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRef])

  // 横向滚动时按帧重绘可见窗口
  useEffect(() => {
    const viewport = scrollRef.current
    if (!viewport) return
    const onScroll = () => scheduleDraw()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    return () => viewport.removeEventListener('scroll', onScroll)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRef])

  // 缩放/高度变化与布局同帧重绘，避免闪一帧旧波形
  useLayoutEffect(() => {
    draw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pxPerSec, audioHeight])

  // 播放进度着色：播放头移动时按帧合并重绘
  useEffect(() => {
    scheduleDraw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime])

  useEffect(() => () => {
    if (frameRef.current != null) {
      cancelAnimationFrame(frameRef.current)
      // 必须复位，否则 StrictMode 的「挂载→清理→再挂载」会让后续所有 scheduleDraw 被永久跳过
      frameRef.current = null
    }
  }, [])

  return { canvasRef }
}
