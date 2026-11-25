import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import WaveSurfer from 'wavesurfer.js'
import type { Project, Region } from '../types'
import { useT } from '../i18n/useT'
import { clamp } from '../utils/format'
import { computeWaveformPeak, renderWaveformEnvelope } from '../utils/waveform'

interface Options {
  project: Project
  mediaUrl: string | undefined
  layoutReady: boolean
  playbackRate: number
  audioHeight: number
  videoRef: RefObject<HTMLVideoElement>
  waveRef: RefObject<HTMLDivElement>
  regionRef: RefObject<Region | null>
  /** 把时间点滚入视口：由容器提供，内部只依赖 ref，可安全闭包 */
  scrollTimeIntoView: (time: number) => void
}

// 校对页时间轴的播放核心：WaveSurfer 实例、播放状态与区间播放
export function useTimelinePlayback({ project, mediaUrl, layoutReady, playbackRate, audioHeight, videoRef, waveRef, regionRef, scrollTimeIntoView }: Options) {
  const t = useT()
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const stopAtRef = useRef<number | null>(null)
  const peakRef = useRef(0)
  const audioHeightRef = useRef(audioHeight)

  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(project.duration)
  const [loadError, setLoadError] = useState('')

  const readyRef = useRef(ready)
  const durationRef = useRef(duration)
  const currentTimeRef = useRef(currentTime)
  const playbackRateRef = useRef(playbackRate)
  readyRef.current = ready
  durationRef.current = duration
  currentTimeRef.current = currentTime
  playbackRateRef.current = playbackRate
  audioHeightRef.current = audioHeight

  // 创建 WaveSurfer：视频元素同时作为媒体源，波形容器宽度由时间轴内容宽度决定
  useEffect(() => {
    if (!layoutReady) return
    const container = waveRef.current
    const media = videoRef.current
    if (!container || !media || !mediaUrl) return
    setReady(false)
    setLoadError('')
    setCurrentTime(0)
    setPlaying(false)
    stopAtRef.current = null
    peakRef.current = 0
    const wavesurfer = WaveSurfer.create({
      container,
      media,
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
      renderFunction: (data, ctx) => renderWaveformEnvelope(data, ctx, peakRef.current),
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
        const channels: Float32Array[] = []
        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
          channels.push(buffer.getChannelData(channel))
        }
        peak = computeWaveformPeak(channels)
      }
      peakRef.current = peak || 1
      setDuration((current) => (Math.abs(current - total) < 0.05 ? current : total))
      setReady(true)
      wavesurfer.setPlaybackRate(playbackRateRef.current, true)
    })
    wavesurfer.on('play', () => setPlaying(true))
    wavesurfer.on('pause', () => setPlaying(false))
    wavesurfer.on('finish', () => {
      setPlaying(false)
      stopAtRef.current = null
    })
    wavesurfer.on('timeupdate', paintTime)
    wavesurfer.on('audioprocess', paintTime)
    wavesurfer.on('error', (error) => setLoadError(error instanceof Error ? error.message : t('player.waveformFailed')))

    return () => {
      stopAtRef.current = null
      wavesurfer.destroy()
      wavesurferRef.current = null
    }
  }, [project.id, mediaUrl, layoutReady])

  useEffect(() => {
    wavesurferRef.current?.setPlaybackRate(playbackRate, true)
  }, [playbackRate])

  // 音轨高度变化后按新高度重绘波形（绘制前完成，避免高度滞后一帧）
  useLayoutEffect(() => {
    const wavesurfer = wavesurferRef.current
    if (!ready || !wavesurfer) return
    wavesurfer.setOptions({ height: audioHeight })
  }, [audioHeight, ready])

  const seekTo = (time: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    const total = durationRef.current || wavesurfer.getDuration()
    const next = clamp(time, 0, total)
    stopAtRef.current = null
    wavesurfer.setTime(next)
    setCurrentTime(next)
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

  return {
    ready,
    playing,
    currentTime,
    duration,
    loadError,
    wavesurferRef,
    durationRef,
    currentTimeRef,
    seekTo,
    toggle,
    restart,
    seekBy,
    playSpan,
  }
}
