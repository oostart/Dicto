import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Loader2, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import type { Project, Region } from '../types'
import { useT } from '../i18n/useT'
import { clamp } from '../utils/format'
import { sentenceWave } from '../utils/sentenceWave'
import { useMediaSource } from './useMediaSource'

export interface WaveformPlayerHandle {
  toggle: () => void
  restart: () => void
  seek: (offset: number) => void
  playRange: (start: number, end: number, play?: boolean) => void
  pause: () => void
}


interface Props {
  project: Project
  region: Region
  loop: boolean
  hideVideo: boolean
  playbackRate: number
  previous?: () => void
  next?: () => void
  children: ReactNode
}

const WaveformPlayer = forwardRef<WaveformPlayerHandle, Props>(function WaveformPlayer(
  { project, region, loop, playbackRate, hideVideo, previous, next, children }, ref,
) {
  const t = useT()
  const mediaRef = useRef<HTMLVideoElement>(null)
  const active = useRef(region)
  const { setUseOriginal, mediaWarning, setMediaWarning, canShowVideo, mediaUrl, relocate } = useMediaSource(project)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(region.start)
  const [bars, setBars] = useState<number[]>([])
  const timer = useRef<number>()
  active.current = region

  useEffect(() => {
    const controller = new AbortController()
    setBars([])
    if (project.audio_url) {
      void sentenceWave(project.audio_url, region, controller.signal).then(values => {
        if (!controller.signal.aborted) setBars(values)
      }).catch(() => { /* Keep a plain seek bar when waveform data is unavailable. */ })
    }
    return () => controller.abort()
  }, [project.audio_url, region.start, region.end])

  const pause = () => {
    window.clearTimeout(timer.current)
    mediaRef.current?.pause()
  }
  const play = () => {
    const media = mediaRef.current
    if (!media || document.querySelector('dialog[open]')) return
    window.clearTimeout(timer.current)
    void media.play().catch(error => {
      if (error.name !== 'AbortError') setMediaWarning(error.message)
    })
  }
  const seekTo = (position: number) => {
    window.clearTimeout(timer.current)
    const { start, end } = active.current
    const next = clamp(position, start, Math.max(start, end - 0.02))
    if (mediaRef.current) mediaRef.current.currentTime = next
    setTime(next)
  }
  const restart = () => { seekTo(active.current.start); play() }
  const toggle = () => {
    const media = mediaRef.current
    if (!media) return
    if (!media.paused) pause()
    else if (media.currentTime >= active.current.end - 0.05 || media.currentTime < active.current.start) restart()
    else play()
  }
  useImperativeHandle(ref, () => ({
    toggle, restart, pause,
    seek: delta => seekTo((mediaRef.current?.currentTime ?? region.start) + delta),
    playRange(start, end, autoplay = true) {
      active.current = { start, end }
      seekTo(start)
      if (autoplay) play()
    },
  }))

  useEffect(() => {
    const media = mediaRef.current!
    return () => { window.clearTimeout(timer.current); media.pause() }
  }, [mediaUrl])
  useEffect(() => {
    if (mediaRef.current) mediaRef.current.playbackRate = playbackRate
  }, [playbackRate, ready])
  useEffect(() => {
    if (!loop) window.clearTimeout(timer.current)
  }, [loop])
  useEffect(() => {
    const media = mediaRef.current!
    let frame = 0
    const finish = () => {
      media.pause()
      setTime(active.current.end)
      window.clearTimeout(timer.current)
      if (loop) timer.current = window.setTimeout(restart, 850)
    }
    const tick = () => {
      if (media.paused) return
      if (media.currentTime >= active.current.end - 0.018) finish()
      else {
        setTime(media.currentTime)
        frame = requestAnimationFrame(tick)
      }
    }
    media.addEventListener('ended', finish)
    if (playing) frame = requestAnimationFrame(tick)
    return () => {
      media.removeEventListener('ended', finish)
      cancelAnimationFrame(frame)
    }
  }, [playing, loop])

  const scrub = (event: PointerEvent<HTMLDivElement>) => {
    const r = event.currentTarget.getBoundingClientRect()
    seekTo(region.start + (region.end - region.start) * (event.clientX - r.left) / r.width)
  }
  const progress = clamp((time - region.start) / Math.max(0.01, region.end - region.start), 0, 1)
  return <>
    {project.source_path && project.source_exists === false && <p className="text-center text-xs text-danger">
      {t('player.sourceMissing')} <button className="underline" onClick={() => void relocate().catch(e => setMediaWarning(String(e)))}>{t('player.relocate')}</button>
    </p>}
    {mediaWarning && <p role="alert" className="text-center text-xs text-danger">{mediaWarning}</p>}
    <video ref={mediaRef} src={mediaUrl} preload="auto" playsInline className={canShowVideo && !hideVideo ? 'practice-video' : 'hidden'}
      onLoadedMetadata={() => { setReady(true); mediaRef.current!.playbackRate = playbackRate; restart() }}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onError={() => {
        setReady(false)
        if (canShowVideo) { setUseOriginal(false); setMediaWarning(t('player.videoFallbackPractice')) }
        else setMediaWarning(t('player.waveformFailed'))
      }} />
    {children}
    <div className="transport" onMouseDown={e => e.preventDefault()}>
      <div className="sentence-wave" onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId)
        scrub(e)
      }} onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        scrub(e)
      }}>
        {bars.length ? bars.map((height, i) =>
          <i key={i} style={{ height: height + '%', background: i < progress * bars.length ? 'var(--accent)' : 'var(--bar)' }} />) :
          <div className="h-1 w-full bg-line"><div className="h-full bg-accent" style={{ width: progress * 100 + '%' }} /></div>}
      </div>
      <div className="flex items-center gap-6">
        <button className="icon-btn" disabled={!previous} title={t('editor.prevSegment')} onClick={previous}><SkipBack size={20} /></button>
        <button className="listen" disabled={!ready} aria-label={playing ? t('studio.pause') : t('studio.play')} onClick={toggle}>
          {!ready ? <Loader2 className="animate-spin" /> : playing ? <Pause fill="currentColor" /> : <Play className="ml-1" fill="currentColor" />}
        </button>
        <button className="icon-btn" disabled={!next} title={t('editor.nextSegment')} onClick={next}><SkipForward size={20} /></button>
      </div>
    </div>
  </>
})

export default WaveformPlayer
