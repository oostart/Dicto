import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Captions, Magnet, Maximize2, ZoomIn, ZoomOut } from 'lucide-react'
import type { Project, Region, Segment } from '../types'
import { useT } from '../i18n/useT'
import { formatTimePrecise } from '../utils/format'
import { useMediaSource } from './useMediaSource'
import TimelineVideoPane from './timeline/TimelineVideoPane'
import TimelineRuler from './timeline/TimelineRuler'
import TimelineSubtitleTrack from './timeline/TimelineSubtitleTrack'
import { useTimelinePlayback } from '../hooks/useTimelinePlayback'
import { useTimelineZoom, DEFAULT_ZOOM, ZOOM_MIN, ZOOM_MAX } from '../hooks/useTimelineZoom'
import { useTimelineDrag } from '../hooks/useTimelineDrag'
import { useTimelineWaveform } from '../hooks/useTimelineWaveform'

export interface SubtitleTimelineHandle {
  toggle: () => void
  pause: () => void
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
  onActivate: (id: number, options?: { focus?: boolean }) => void
  onRegionChange: (region: Region, persist: boolean) => void
  onTimesChange: (id: number, start: number, end: number, persist: boolean) => void
}

const RULER_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]
const RULER_HEIGHT = 28
const MIN_AUDIO_HEIGHT = 75
const SUBTITLE_HEIGHT = 60

const SubtitleTimeline = forwardRef<SubtitleTimelineHandle, Props>(function SubtitleTimeline(
  { project, segments, activeId, region, playbackRate, onPlaybackRateChange, snapEnabled, onSnapEnabledChange, onActivate, onRegionChange, onTimesChange },
  ref,
) {
  const t = useT()
  const videoRef = useRef<HTMLVideoElement>(null)
  const waveRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const tracksRef = useRef<HTMLDivElement>(null)

  const [audioHeight, setAudioHeight] = useState(MIN_AUDIO_HEIGHT)
  const [layoutReady, setLayoutReady] = useState(false)

  // 拖动与播放回调统一放在 ref 中，避免高频事件绑定到频繁变化的状态上
  const segmentsRef = useRef(segments)
  const regionRef = useRef(region)
  const snapEnabledRef = useRef(snapEnabled)
  const callbacksRef = useRef({ onActivate, onRegionChange, onTimesChange })
  segmentsRef.current = segments
  regionRef.current = region
  snapEnabledRef.current = snapEnabled
  callbacksRef.current = { onActivate, onRegionChange, onTimesChange }

  const media = useMediaSource(project)
  const scrollToRef = useRef<(time: number) => void>(() => {})

  const playback = useTimelinePlayback({
    project,
    mediaUrl: media.mediaUrl,
    layoutReady,
    playbackRate,
    videoRef,
    waveRef,
    regionRef,
    scrollTimeIntoView: (time) => scrollToRef.current(time),
  })
  const totalDuration = playback.duration > 0 ? playback.duration : project.duration

  const zoom = useTimelineZoom({
    scrollRef,
    projectDuration: project.duration,
    totalDuration,
    durationRef: playback.durationRef,
    currentTimeRef: playback.currentTimeRef,
    ready: playback.ready,
  })

  const scrollTimeIntoView = (time: number, smooth = true, margin = 24) => {
    const viewport = scrollRef.current
    if (!viewport) return
    const x = time * zoom.pxPerSecRef.current
    const start = viewport.scrollLeft
    const width = viewport.clientWidth
    const rightMargin = Math.max(8, margin)
    if (x >= start + margin && x <= start + width - rightMargin) return
    const target = Math.max(0, x - width * 0.3)
    viewport.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'auto' })
  }
  scrollToRef.current = scrollTimeIntoView

  useEffect(() => {
    if (!playback.ready || !regionRef.current) return
    playback.seekTo(regionRef.current.start)
    scrollTimeIntoView(regionRef.current.start, false)
  }, [playback.ready])

  const drag = useTimelineDrag({
    innerRef,
    pxPerSecRef: zoom.pxPerSecRef,
    durationRef: playback.durationRef,
    currentTimeRef: playback.currentTimeRef,
    segmentsRef,
    regionRef,
    snapEnabledRef,
    callbacksRef,
    seekTo: playback.seekTo,
    onBlockDragStart: playback.pause,
  })

  // 虚拟化波形：只绘制当前可见窗口，长素材缩放/滚动不再全量重绘
  const waveform = useTimelineWaveform({
    ready: playback.ready,
    getAudioBuffer: playback.getAudioBuffer,
    projectId: project.id,
    scrollRef,
    pxPerSec: zoom.pxPerSec,
    audioHeight,
    currentTime: playback.currentTime,
  })

  useLayoutEffect(() => {
    setLayoutReady(true)
  }, [])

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

  // 播放时不自动跟随播放头（与剪映一致）：用户滚动/拖滚动条后视口保持不动

  const activeSegment = segments.find((segment) => segment.id === activeId) ?? null
  const innerWidth = Math.max(1, totalDuration * zoom.pxPerSec)

  // 视频画面上的字幕：跟随播放头所在句，落在句间空白时不显示
  const orderedSegments = useMemo(
    () => [...segments].sort((a, b) => a.seq_index - b.seq_index),
    [segments],
  )
  const captionText = media.canShowVideo
    ? orderedSegments.find((segment) => playback.currentTime >= segment.start_time && playback.currentTime < segment.end_time)?.text ?? ''
    : ''

  const ticks = useMemo(() => {
    let step = RULER_STEPS.find((value) => value * zoom.pxPerSec >= 72) ?? RULER_STEPS[RULER_STEPS.length - 1]
    // 极长项目在高倍率下限制刻度数量，避免一次渲染上万个节点
    while (totalDuration / step > 1200) step *= 2
    const list: number[] = []
    for (let time = 0; time <= totalDuration + 0.001; time += step) list.push(Math.round(time * 1000) / 1000)
    return { step, list }
  }, [zoom.pxPerSec, totalDuration])

  useImperativeHandle(ref, () => ({
    toggle: playback.toggle,
    pause: playback.pause,
    seekBy: playback.seekBy,
    restart: playback.restart,
    playSpan: playback.playSpan,
    focusTime: (time) => {
      playback.seekTo(time)
      // 点击已可见的字幕块时不要滚动视口，避免拖动起点被带走
      scrollTimeIntoView(time, true, 0)
    },
  }), [playback.ready])

  const handleMediaError = (videoMode: boolean) => {
    media.setUseOriginal(false)
    media.setMediaWarning(videoMode ? t('timeline.videoFallback') : t('timeline.mediaFallback'))
  }

  return (
    <>
      <TimelineVideoPane
        project={project}
        videoRef={videoRef}
        mediaUrl={media.mediaUrl}
        canShowVideo={media.canShowVideo}

        useOriginal={media.useOriginal}
        mediaWarning={media.mediaWarning}
        captionText={captionText}
        ready={playback.ready}
        loadError={playback.loadError}
        playing={playback.playing}
        currentTime={playback.currentTime}
        totalDuration={totalDuration}
        playbackRate={playbackRate}
        onPlaybackRateChange={onPlaybackRateChange}
        onMediaError={handleMediaError}
        onRelocate={() => void media.relocate()}
        onToggle={playback.toggle}
        onRestart={playback.restart}
        onSeekBy={playback.seekBy}
      />

      <section className="timeline bg-sheet border-t border-line flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-muted">
            <Captions size={15} className="text-accent" />
            <span>{t('timeline.title')}</span>
            <span className="text-xs font-normal text-muted">{t('common.segmentCount', { count: segments.length })}</span>
            {region && (
              <span className="ml-1 rounded-md bg-soft px-2 py-1 font-mono text-xs font-medium text-accent">
                {formatTimePrecise(region.start)} — {formatTimePrecise(region.end)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={snapEnabled}
              onClick={(event) => { event.currentTarget.blur(); onSnapEnabledChange(!snapEnabled) }}
              title={t('timeline.snapHint')}
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition ${
                snapEnabled ? 'border-accent bg-soft text-accent' : 'border-line bg-sheet text-muted hover:text-ink'
              }`}
            >
              <Magnet size={12} />
              {t('timeline.snap')}
              <span className={`relative h-3.5 w-6 rounded-full transition ${snapEnabled ? 'bg-accent' : 'bg-line'}`}>
                <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-sheet shadow-sm transition ${snapEnabled ? 'left-3' : 'left-0.5'}`} />
              </span>
            </button>
            <button className="icon-btn h-7 w-7" title={t('timeline.fit')} onClick={zoom.fitToViewport} disabled={!playback.ready}><Maximize2 size={13} /></button>
            <div className="flex items-center rounded-lg bg-canvas p-0.5">
              <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition hover:bg-sheet hover:text-ink disabled:opacity-30" disabled={!playback.ready || zoom.pxPerSec <= ZOOM_MIN + 0.01} onClick={() => zoom.zoomByPlayhead(0.8)} title={t('timeline.zoomOut')}><ZoomOut size={13} /></button>
              <span className="w-10 text-center font-mono text-xs font-semibold tabular-nums text-muted">{Math.round((zoom.pxPerSec / DEFAULT_ZOOM) * 100)}%</span>
              <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition hover:bg-sheet hover:text-ink disabled:opacity-30" disabled={!playback.ready || zoom.pxPerSec >= ZOOM_MAX - 0.01} onClick={() => zoom.zoomByPlayhead(1.25)} title={t('timeline.zoomIn')}><ZoomIn size={13} /></button>
            </div>
          </div>
        </div>

        <div ref={tracksRef} className="flex min-h-0 flex-1">
          <div className="w-14 shrink-0 overflow-hidden border-r border-line bg-canvas text-xs text-muted">
            <div className="flex items-center justify-center" style={{ height: RULER_HEIGHT }}>{t('timeline.ruler')}</div>
            <div className="flex flex-col items-center justify-center gap-1 border-t border-line" style={{ height: audioHeight }}><AudioLines size={13} /><span>{t('timeline.audioTrack')}</span></div>
            <div className="flex flex-col items-center justify-center gap-1 border-t border-line" style={{ height: SUBTITLE_HEIGHT }}><Captions size={13} /><span>{t('timeline.subtitleTrack')}</span></div>
          </div>

          <div className="relative min-w-0 flex-1">
            <div ref={scrollRef} className="relative z-10 h-full overflow-x-scroll overflow-y-hidden" style={{ cursor: drag.dragging ? 'grabbing' : undefined }}>
              <div ref={innerRef} className="relative select-none" style={{ width: innerWidth, height: RULER_HEIGHT + audioHeight + SUBTITLE_HEIGHT }}>
                <TimelineRuler
                  ticks={ticks}
                  pxPerSec={zoom.pxPerSec}
                  height={RULER_HEIGHT}
                  region={region}
                  onSeekPointerDown={drag.beginSeekDrag}
                  onRegionPointerDown={drag.beginRegionDrag}
                />

                {/* 音轨：波形由视口固定的 canvas 绘制，这里只保留透明轨道与交互层 */}
                <div className="relative overflow-hidden border-b border-line" style={{ height: audioHeight }} onPointerDown={drag.beginSeekDrag}>
                  <div className="pointer-events-none absolute inset-x-0 top-1/2 z-0 h-px bg-canvas" />
                  {activeSegment && (
                    <div
                      className="pointer-events-none absolute inset-y-0 z-20 region-tint"
                      style={{ left: activeSegment.start_time * zoom.pxPerSec, width: Math.max(1, (activeSegment.end_time - activeSegment.start_time) * zoom.pxPerSec) }}
                    />
                  )}
                  {!playback.ready && !playback.loadError && <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-sheet text-xs text-muted">{t('timeline.drawingWaveform')}</div>}
                </div>

                <TimelineSubtitleTrack
                  segments={segments}
                  pxPerSec={zoom.pxPerSec}
                  activeId={activeId}
                  height={SUBTITLE_HEIGHT}
                  lastDragAtRef={drag.lastDragAtRef}
                  onSeekPointerDown={drag.beginSeekDrag}
                  onBlockPointerDown={drag.beginBlockDrag}
                  onPlaySegment={playback.playSpan}
                />

                {/* 练习区间带（覆盖轨道，不拦截操作） */}
                {region && (
                  <div
                    className="pointer-events-none absolute z-20 border-x border-accent region-tint"
                    style={{ top: RULER_HEIGHT, bottom: 0, left: region.start * zoom.pxPerSec, width: Math.max(1, (region.end - region.start) * zoom.pxPerSec) }}
                  />
                )}

                {/* 播放头 */}
                <div className="pointer-events-none absolute bottom-0 top-0 z-30 w-px bg-accent" style={{ left: playback.currentTime * zoom.pxPerSec }}>
                  <div className="absolute -left-[5px] top-0 h-2.5 w-[11px] rounded-b-sm bg-accent" />
                </div>
              </div>
            </div>
            <canvas
              ref={waveform.canvasRef}
              className="pointer-events-none absolute left-0 right-0 z-0 w-full"
              style={{ top: RULER_HEIGHT, height: audioHeight }}
            />
            {/* WaveSurfer 只用于解码/播放，1px 容器不参与视觉呈现 */}
            <div ref={waveRef} className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0" aria-hidden />
          </div>
        </div>
      </section>
    </>
  )
})

export default SubtitleTimeline
