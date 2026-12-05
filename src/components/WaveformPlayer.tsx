import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { AlertTriangle, AudioLines, Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward, ZoomIn, ZoomOut } from 'lucide-react'
import type { Project, Region, Segment } from '../types'
import { useT } from '../i18n/useT'
import { useAppStore } from '../stores/useAppStore'
import { clamp, formatTime } from '../utils/format'
import { formatShortcut } from '../utils/shortcuts'
import { PLAYBACK_RATES } from '../utils/playback'
import { computeWaveformPeak, renderWaveformEnvelope } from '../utils/waveform'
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
  segments: Segment[]
  region: Region | null
  activeSegmentId: number | null
  /** 默写完成的句子，解除字幕模糊 */
  revealedIds: Set<number>
  /** 整轮练习完成，全部解除模糊 */
  revealAll: boolean
  onSelectSegment: (segmentId: number) => void
  playbackRate: number
  onPlaybackRateChange: (rate: number) => void
}

const WAVE_HEIGHT = 88
const SUBTITLE_HEIGHT = 56
const ZOOM_STEPS = [20, 30, 40, 60, 80, 120]
const DEFAULT_ZOOM = 40

const WaveformPlayer = forwardRef<WaveformPlayerHandle, Props>(function WaveformPlayer(
  { project, segments, region, activeSegmentId, revealedIds, revealAll, onSelectSegment, playbackRate, onPlaybackRateChange },
  ref,
) {
  const t = useT()
  const shortcuts = useAppStore((state) => state.settings.shortcuts)
  const scrollRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const waveHostRef = useRef<HTMLDivElement>(null)
  const mediaRef = useRef<HTMLVideoElement>(null)
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const peakRef = useRef(0)
  const regionRef = useRef(region)
  // 缩放锚点：缩放后让该时间点落在视口左侧固定偏移处
  const zoomAnchorRef = useRef<{ time: number; offset: number } | null>(null)
  const { useOriginal, setUseOriginal, mediaWarning, setMediaWarning, canShowVideo, mediaUrl, relocate } = useMediaSource(project)

  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(project.duration)
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_ZOOM)
  const [loadError, setLoadError] = useState('')

  const readyRef = useRef(ready)
  const pxPerSecRef = useRef(pxPerSec)
  readyRef.current = ready
  pxPerSecRef.current = pxPerSec
  regionRef.current = region

  const totalDuration = duration > 0 ? duration : project.duration

  const scrollToRange = (start: number, end: number, smooth = true) => {
    const viewport = scrollRef.current
    if (!viewport) return
    const width = viewport.clientWidth
    if (!width) return
    const pps = pxPerSecRef.current
    const left = start * pps
    const right = end * pps
    const padding = 32
    const viewLeft = viewport.scrollLeft
    const viewRight = viewLeft + width
    if (left >= viewLeft + padding && right <= viewRight - padding) return
    const rangeWidth = Math.max(0, right - left)
    const target = rangeWidth > width - padding * 2
      ? left - padding
      : left - (width - rangeWidth) / 2
    viewport.scrollTo({
      left: clamp(target, 0, Math.max(0, viewport.scrollWidth - width)),
      behavior: smooth ? 'smooth' : 'auto',
    })
  }

  useEffect(() => {
    if (!waveHostRef.current || !mediaRef.current || !mediaUrl) return
    setReady(false)
    setLoadError('')
    setCurrentTime(0)
    setPlaying(false)
    peakRef.current = 0
    const wavesurfer = WaveSurfer.create({
      container: waveHostRef.current,
      media: mediaRef.current,
      url: mediaUrl,
      height: WAVE_HEIGHT,
      waveColor: 'rgba(255,255,255,0.42)',
      progressColor: '#9aa7ff',
      cursorWidth: 0,
      interact: false,
      dragToSeek: false,
      autoScroll: false,
      hideScrollbar: true,
      fillParent: true,
      renderFunction: (data, ctx) => renderWaveformEnvelope(data, ctx, peakRef.current),
    })
    wavesurferRef.current = wavesurfer

    wavesurfer.on('ready', () => {
      setReady(true)
      setDuration(wavesurfer.getDuration())
      wavesurfer.setPlaybackRate(playbackRate, true)
      // 整段音频的全局峰值：保证波形振幅不随缩放跳变
      const buffer = wavesurfer.getDecodedData()
      if (buffer) {
        const channels: Float32Array[] = []
        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
          channels.push(buffer.getChannelData(channel))
        }
        peakRef.current = computeWaveformPeak(channels) || 1
      }
    })
    wavesurfer.on('play', () => setPlaying(true))
    wavesurfer.on('pause', () => setPlaying(false))
    wavesurfer.on('timeupdate', (time) => {
      setCurrentTime(time)
      const active = regionRef.current
      // 练习页不循环：读到区间末尾立即停下
      if (active && wavesurfer.isPlaying() && time >= active.end - 0.025) wavesurfer.pause()
    })
    wavesurfer.on('error', (error) => setLoadError(error instanceof Error ? error.message : t('player.waveformFailed')))

    return () => {
      wavesurfer.destroy()
      wavesurferRef.current = null
    }
  }, [project.id, mediaUrl])

  useEffect(() => {
    wavesurferRef.current?.setPlaybackRate(playbackRate, true)
  }, [playbackRate])

  // 缩放：先按新宽度重绘波形，再修正滚动位置，避免闪一帧
  useLayoutEffect(() => {
    const wavesurfer = wavesurferRef.current
    if (ready && wavesurfer && wavesurfer.getDecodedData()) wavesurfer.zoom(0)
    const viewport = scrollRef.current
    const anchor = zoomAnchorRef.current
    if (viewport && anchor) {
      const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
      viewport.scrollLeft = clamp(anchor.time * pxPerSec - anchor.offset, 0, maxScroll)
      zoomAnchorRef.current = null
    }
  }, [pxPerSec, ready])

  // 首次载入后把视图滚动到当前练习区间
  useEffect(() => {
    if (!ready) return
    const frame = requestAnimationFrame(() => {
      const active = regionRef.current
      if (active) scrollToRange(active.start, active.end, false)
    })
    return () => cancelAnimationFrame(frame)
  }, [ready])

  const seekTo = (time: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    const total = wavesurfer.getDuration() || totalDuration
    const next = clamp(time, 0, total)
    wavesurfer.setTime(next)
    setCurrentTime(next)
  }

  const toggle = () => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    if (wavesurfer.isPlaying()) {
      wavesurfer.pause()
      return
    }
    const active = regionRef.current
    const time = wavesurfer.getCurrentTime()
    if (active && (time < active.start || time >= active.end - 0.05)) wavesurfer.setTime(active.start)
    void wavesurfer.play()
  }

  const restart = () => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    wavesurfer.setTime(regionRef.current?.start ?? 0)
    void wavesurfer.play()
  }

  const seek = (offset: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !readyRef.current) return
    const active = regionRef.current
    const min = active?.start ?? 0
    const max = active?.end ?? wavesurfer.getDuration()
    seekTo(clamp(wavesurfer.getCurrentTime() + offset, min, Math.max(min, max - 0.03)))
  }

  useImperativeHandle(ref, () => ({
    toggle,
    restart,
    seek,
    pause: () => wavesurferRef.current?.pause(),
    playRange: (start, end, play = true) => {
      const wavesurfer = wavesurferRef.current
      if (!wavesurfer || !readyRef.current) return
      // 立即同步区间，避免切换段落后 timeupdate 仍按旧区间判断导致立刻暂停
      regionRef.current = { start, end }
      wavesurfer.setTime(start)
      setCurrentTime(start)
      scrollToRange(start, end)
      if (play) void wavesurfer.play()
    },
  }), [ready])

  const applyZoom = (next: number) => {
    const value = clamp(next, ZOOM_STEPS[0], ZOOM_STEPS[ZOOM_STEPS.length - 1])
    if (value === pxPerSecRef.current) return
    const anchor = regionRef.current
    zoomAnchorRef.current = anchor ? { time: anchor.start, offset: 32 } : null
    setPxPerSec(value)
  }

  const timeAt = (clientX: number) => {
    const rect = innerRef.current?.getBoundingClientRect()
    if (!rect || pxPerSecRef.current <= 0) return 0
    return clamp((clientX - rect.left) / pxPerSecRef.current, 0, totalDuration)
  }

  // 点击/拖动波形擦洗播放头；preventDefault 避免抢走默写输入框的焦点
  const beginSeekDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const originX = event.clientX
    seekTo(timeAt(originX))
    const onMove = (moveEvent: PointerEvent) => {
      if (Math.abs(moveEvent.clientX - originX) < 2) return
      seekTo(timeAt(moveEvent.clientX))
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const zoomIndex = Math.max(0, ZOOM_STEPS.indexOf(pxPerSec))
  const zoomLabel = `${Math.round((pxPerSec / DEFAULT_ZOOM) * 100)}%`
  const innerWidth = Math.max(1, totalDuration * pxPerSec)

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      {project.source_path && project.source_exists === false && (
        <div className="flex shrink-0 items-center justify-between gap-3 rounded-xl bg-amber-400/10 px-4 py-2 text-xs text-amber-200/90">
          <span className="flex items-center gap-2"><AlertTriangle size={14} />{t('player.sourceMissing')}</span>
          <button className="font-semibold underline underline-offset-2" onClick={() => void relocate()}>{t('player.relocate')}</button>
        </div>
      )}
      {mediaWarning && <div className="shrink-0 rounded-xl bg-amber-400/10 px-4 py-2 text-xs text-amber-200/90">{mediaWarning}</div>}

      {/* 单一媒体元素：视频项目直接播放原视频的声画，音频项目使用抽离后的 wav */}
      {canShowVideo ? (
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/60">
          <video
            ref={mediaRef}
            src={mediaUrl}
            playsInline
            preload="auto"
            className="h-full w-full object-contain"
            onError={() => { setUseOriginal(false); setMediaWarning(t('player.videoFallbackPractice')) }}
          />
        </div>
      ) : (
        <>
          <video
            ref={mediaRef}
            src={mediaUrl}
            className="hidden"
            onError={() => { if (useOriginal) { setUseOriginal(false); setMediaWarning(t('timeline.mediaFallback')) } }}
          />
          <div className="glass-panel relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(60%_50%_at_20%_10%,rgba(81,103,246,0.28),transparent_70%),radial-gradient(50%_45%_at_85%_85%,rgba(36,180,126,0.22),transparent_70%)]" />
            <div className="relative flex flex-col items-center text-white/60"><AudioLines size={38} /><p className="mt-3 text-sm">{t('practice.audioOnlyStage')}</p></div>
          </div>
        </>
      )}

      <div className="glass-panel relative shrink-0 overflow-hidden">
        <div ref={scrollRef} className="relative overflow-x-scroll overflow-y-hidden">
          <div
            ref={innerRef}
            className="relative select-none"
            style={{ width: innerWidth, height: WAVE_HEIGHT + SUBTITLE_HEIGHT }}
            onPointerDown={beginSeekDrag}
          >
            {/* 波形轨 */}
            <div className="relative" style={{ height: WAVE_HEIGHT }}>
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/10" />
              <div ref={waveHostRef} className="relative z-10 h-full w-full" />
              {!ready && !loadError && (
                <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0b1020]/70 text-xs text-white/70">
                  <Loader2 size={17} className="mr-2 animate-spin" />{t('player.drawingWaveform')}
                </div>
              )}
              {loadError && <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0b1020]/85 px-6 text-center text-xs text-red-300">{loadError}</div>}
            </div>

            {/* 字幕轨：全部句子；未默写完成保持模糊，已完成的句子清晰并显示绿色 */}
            <div className="relative border-t border-white/10 bg-white/[0.03]" style={{ height: SUBTITLE_HEIGHT }}>
              {segments.map((segment) => {
                const active = segment.id === activeSegmentId
                const done = revealedIds.has(segment.id)
                const blurred = !revealAll && !done
                return (
                  <button
                    key={segment.id}
                    type="button"
                    title={`${segment.text}\n${formatTime(segment.start_time, true)} — ${formatTime(segment.end_time, true)}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation()
                      event.currentTarget.blur()
                      onSelectSegment(segment.id)
                    }}
                    className={`absolute inset-y-1 overflow-hidden rounded-md border px-1.5 py-1 text-left transition ${
                      done
                        ? 'border-mint/40 bg-mint/[0.12] hover:bg-mint/[0.2]'
                        : 'border-white/10 bg-white/[0.07] hover:border-white/25 hover:bg-white/[0.12]'
                    } ${active ? 'ring-1 ring-white/30' : ''}`}
                    style={{
                      left: segment.start_time * pxPerSec,
                      width: Math.max(2, (segment.end_time - segment.start_time) * pxPerSec),
                    }}
                  >
                    <p className={`line-clamp-2 text-[11px] leading-4 transition ${
                      blurred ? 'select-none text-white/80 blur-[4px]' : done ? 'text-mint/90' : 'text-white/90'
                    }`}>
                      {segment.text}
                    </p>
                  </button>
                )
              })}
              {!segments.length && (
                <div className="absolute inset-0 flex items-center justify-center text-[10px] text-white/35">{t('timeline.noSubtitles')}</div>
              )}
            </div>

            {/* 练习区间带：只展示，不可拖动 */}
            {region && (
              <div
                className="pointer-events-none absolute inset-y-0 z-20 border-x border-white/25 bg-white/[0.05]"
                style={{ left: region.start * pxPerSec, width: Math.max(1, (region.end - region.start) * pxPerSec) }}
              />
            )}

            {/* 播放头 */}
            <div className="pointer-events-none absolute inset-y-0 z-30 w-px bg-white/85" style={{ left: currentTime * pxPerSec }}>
              <div className="absolute -left-[5px] top-0 h-2.5 w-[11px] rounded-b-sm bg-white/85" />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/10 px-3 py-2">
          <div className="flex items-center gap-1">
            <button className="glass-btn" onClick={(event) => { event.currentTarget.blur(); restart() }} title={t('player.replayShortcut', { keys: formatShortcut(shortcuts.practiceReplay) })}><RotateCcw size={16} /></button>
            <button className="glass-btn" onClick={(event) => { event.currentTarget.blur(); seek(-3) }} title={t('player.back3Shortcut', { keys: formatShortcut(shortcuts.practiceSeekBackward) })}><SkipBack size={17} /></button>
            <button
              onClick={(event) => { event.currentTarget.blur(); toggle() }}
              disabled={!ready}
              className="mx-1 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0b1020] transition hover:bg-white/80 disabled:opacity-40"
              title={t('player.playPauseShortcut', { keys: formatShortcut(shortcuts.practicePlayPause) })}
            >
              {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} className="ml-0.5" fill="currentColor" />}
            </button>
            <button className="glass-btn" onClick={(event) => { event.currentTarget.blur(); seek(3) }} title={t('player.forward3Shortcut', { keys: formatShortcut(shortcuts.practiceSeekForward) })}><SkipForward size={17} /></button>
            <div className="ml-3 font-mono text-[11px] tabular-nums text-white/50">
              <span className="text-white">{formatTime(currentTime, true)}</span>
              <span className="mx-1.5 text-white/25">/</span>
              {formatTime(totalDuration, true)}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg bg-white/10 p-1">
              <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md text-white/60 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-30" disabled={!ready || zoomIndex <= 0} onClick={() => applyZoom(ZOOM_STEPS[Math.max(0, zoomIndex - 1)])} title={t('player.zoomOutWave')}><ZoomOut size={13} /></button>
              <span className="w-9 text-center font-mono text-[10px] font-semibold tabular-nums text-white/70">{zoomLabel}</span>
              <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md text-white/60 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-30" disabled={!ready || zoomIndex >= ZOOM_STEPS.length - 1} onClick={() => applyZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)])} title={t('player.zoomInWave')}><ZoomIn size={13} /></button>
            </div>
            <div className="flex items-center rounded-lg bg-white/10 p-1">
              {PLAYBACK_RATES.map((rate) => (
                <button
                  key={rate}
                  onClick={(event) => { event.currentTarget.blur(); onPlaybackRateChange(rate) }}
                  className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition ${playbackRate === rate ? 'bg-white text-[#0b1020] shadow-sm' : 'text-white/60 hover:text-white'}`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
})

export default WaveformPlayer
