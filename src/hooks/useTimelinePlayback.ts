import { useEffect, useRef, useState, type RefObject } from 'react'
import WaveSurfer from 'wavesurfer.js'
import type { Project, Region } from '../types'
import { useT } from '../i18n/useT'
import { clamp } from '../utils/format'

interface Options {
  project: Project
  mediaUrl: string | undefined
  layoutReady: boolean
  playbackRate: number
  videoRef: RefObject<HTMLVideoElement>
  waveRef: RefObject<HTMLDivElement>
  regionRef: RefObject<Region | null>
  /** 把时间点滚入视口：由容器提供，内部只依赖 ref，可安全闭包 */
  scrollTimeIntoView: (time: number) => void
}

// 校对页时间轴的播放核心：WaveSurfer 实例、播放状态与区间播放
export function useTimelinePlayback({ project, mediaUrl, layoutReady, playbackRate, videoRef, waveRef, regionRef, scrollTimeIntoView }: Options) {
  const t = useT()
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const stopAtRef = useRef<number | null>(null)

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

  // 创建 WaveSurfer：只负责解码与播放，波形由 useTimelineWaveform 单独绘制，
  // 因此给一个 1px 不可见容器，避免它为整段长素材生成超宽 canvas。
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
    const wavesurfer = WaveSurfer.create({
      container,
      media,
      url: mediaUrl,
      height: 1,
      waveColor: '#c3cce4',
      progressColor: '#7183ef',
      cursorWidth: 0,
      interact: false,
      dragToSeek: false,
      autoScroll: false,
      hideScrollbar: true,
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

  const pause = () => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer) return
    stopAtRef.current = null
    if (wavesurfer.isPlaying()) wavesurfer.pause()
  }

  const getAudioBuffer = () => wavesurferRef.current?.getDecodedData() ?? null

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
    durationRef,
    currentTimeRef,
    seekTo,
    toggle,
    restart,
    seekBy,
    playSpan,
    pause,
    getAudioBuffer,
  }
}
