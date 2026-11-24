import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { AlertTriangle, AudioLines, ChevronDown, ChevronUp, Film, Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward, ZoomIn, ZoomOut } from 'lucide-react'
import type { Project, Region } from '../types'
import { clamp, formatTime } from '../utils/format'
import { useAppStore } from '../stores/useAppStore'

export interface WaveformPlayerHandle {
  toggle: () => void
  restart: () => void
  seek: (offset: number) => void
  playRange: (start: number, end: number) => void
  /** 只把视图平滑滚动到指定区间，不播放 */
  focusRange: (start: number, end: number) => void
  pause: () => void
}

interface Props {
  project: Project
  region: Region | null
  onRegionChange: (region: Region) => void
  playbackRate: number
  onPlaybackRateChange: (rate: number) => void
  compact?: boolean
  collapsibleVideo?: boolean
  /** 播放到区间末尾后是否自动回播，练习页关闭该行为 */
  loop?: boolean
  /** 沉浸模式：清晰视频主画面，播放器改为玻璃卡片 */
  immersive?: boolean
}

const PREVIEW_REGION_ID = 'preview'
const ZOOM_STEPS = [20, 30, 40, 60, 80, 120]
const DEFAULT_ZOOM = 40

const WaveformPlayer = forwardRef<WaveformPlayerHandle, Props>(function WaveformPlayer({ project, region, onRegionChange, playbackRate, onPlaybackRateChange, compact = false, collapsibleVideo = false, loop = true, immersive = false }, ref) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mediaRef = useRef<HTMLVideoElement>(null)
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<RegionsPlugin | null>(null)
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const regionRef = useRef(region)
  const programmaticRegion = useRef(false)
  const looping = useRef(false)
  const onRegionChangeRef = useRef(onRegionChange)
  const settings = useAppStore((state) => state.settings)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const loopRef = useRef(loop)
  loopRef.current = loop
  const setCurrentProject = useAppStore((state) => state.setCurrentProject)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(project.duration)
  const [videoVisible, setVideoVisible] = useState(true)
  const [useOriginal, setUseOriginal] = useState(Boolean(project.source_url))
  const [mediaWarning, setMediaWarning] = useState('')
  const [loadError, setLoadError] = useState('')
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_ZOOM)
  const pxPerSecRef = useRef(pxPerSec)
  pxPerSecRef.current = pxPerSec

  regionRef.current = region
  onRegionChangeRef.current = onRegionChange
  const isVisualMedia = /\.(mp4|mkv|mov)$/i.test(project.source_path)
  const canShowVideo = isVisualMedia && useOriginal && Boolean(project.source_url)
  // 有视频时直接由视频提供画面与声音，避免双媒体元素被 Chromium 省电策略暂停
  const mediaUrl = canShowVideo && project.source_url ? project.source_url : project.audio_url

  useEffect(() => {
    if (!containerRef.current || !mediaRef.current || !mediaUrl) return
    setReady(false)
    setLoadError('')
    const regions = RegionsPlugin.create()
    regionsRef.current = regions
    const wavesurfer = WaveSurfer.create({
      container: containerRef.current,
      media: mediaRef.current,
      url: mediaUrl,
      height: compact ? 72 : 104,
      waveColor: '#d9deeb',
      progressColor: '#7183ef',
      cursorColor: '#344dcc',
      cursorWidth: 1.5,
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      normalize: true,
      dragToSeek: true,
      minPxPerSec: pxPerSecRef.current,
      plugins: [regions],
    })
    wavesurferRef.current = wavesurfer

    wavesurfer.on('ready', () => {
      setReady(true)
      setDuration(wavesurfer.getDuration())
      wavesurfer.setPlaybackRate(playbackRate, true)
    })
    wavesurfer.on('play', () => setPlaying(true))
    wavesurfer.on('pause', () => setPlaying(false))
    wavesurfer.on('timeupdate', (time) => {
      setCurrentTime(time)
      const activeRegion = regionRef.current
      if (!activeRegion || looping.current || time < activeRegion.end - 0.025) return
      // 练习页不需要自动回播：读完区间直接停下，下次播放从区间起点重新开始
      if (!loopRef.current) {
        if (wavesurfer.isPlaying()) wavesurfer.pause()
        return
      }
      looping.current = true
      wavesurfer.pause()
      if (loopTimerRef.current) clearTimeout(loopTimerRef.current)
      loopTimerRef.current = setTimeout(() => {
        loopTimerRef.current = null
        wavesurfer.setTime(activeRegion.start)
        looping.current = false
        void wavesurfer.play()
      }, settingsRef.current.loopPause * 1000)
    })
    wavesurfer.on('error', (error) => setLoadError(error instanceof Error ? error.message : '音频波形加载失败'))
    regions.on('region-updated', (updated) => {
      if (programmaticRegion.current || updated.id !== PREVIEW_REGION_ID) return
      onRegionChangeRef.current({ start: updated.start, end: updated.end })
    })

    return () => {
      if (loopTimerRef.current) clearTimeout(loopTimerRef.current)
      looping.current = false
      wavesurfer.destroy()
      wavesurferRef.current = null
      regionsRef.current = null
    }
  }, [project.id, mediaUrl, useOriginal])

  // 练习区间实框：可直接拖动整体、拖左右边缘调整起止
  useEffect(() => {
    const regions = regionsRef.current
    if (!regions) return
    programmaticRegion.current = true
    const preview = regions.getRegions().find((item) => item.id === PREVIEW_REGION_ID)
    if (region && region.end > region.start) {
      if (preview) {
        preview.setOptions({ start: region.start, end: region.end, drag: true, resize: true })
      } else if (ready) {
        regions.addRegion({ id: PREVIEW_REGION_ID, start: region.start, end: region.end, color: 'rgba(81, 103, 246, 0.14)', drag: true, resize: true })
      }
    } else if (preview) {
      preview.remove()
    }
    queueMicrotask(() => { programmaticRegion.current = false })
  }, [region?.start, region?.end, ready])

  useEffect(() => {
    wavesurferRef.current?.setPlaybackRate(playbackRate, true)
  }, [playbackRate])

  // 把指定区间滚到视口中间：区间已经完整可见时不动，避免点一下就把原来的位置滑走
  const scrollToRange = (start: number, end: number, smooth = true) => {
    const wavesurfer = wavesurferRef.current
    const container = wavesurfer?.getWrapper()?.parentElement
    if (!wavesurfer || !container) return
    const total = wavesurfer.getDuration()
    const width = container.clientWidth
    if (!total || !width) return
    const pxPerSec = container.scrollWidth / total
    const left = start * pxPerSec
    const right = end * pxPerSec
    const padding = 24
    const viewLeft = container.scrollLeft
    const viewRight = viewLeft + width
    if (left >= viewLeft + padding && right <= viewRight - padding) return
    const rangeWidth = Math.max(0, right - left)
    const target = rangeWidth > width - padding * 2
      ? left - padding
      : left - (width - rangeWidth) / 2
    container.scrollTo({
      left: Math.max(0, Math.min(container.scrollWidth - width, target)),
      behavior: smooth ? 'smooth' : 'auto',
    })
  }

  // 首次载入后把视图滚动到当前练习区间，避免选区在可视区域外
  useEffect(() => {
    if (!ready) return
    const activeRegion = regionRef.current
    if (activeRegion) scrollToRange(activeRegion.start, activeRegion.end, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  const applyZoom = (next: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !ready) return
    const value = clamp(next, ZOOM_STEPS[0], ZOOM_STEPS[ZOOM_STEPS.length - 1])
    setPxPerSec(value)
    wavesurfer.zoom(value)
    const activeRegion = regionRef.current
    if (activeRegion) requestAnimationFrame(() => scrollToRange(activeRegion.start, activeRegion.end))
  }

  const toggle = () => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !ready) return
    if (wavesurfer.isPlaying()) {
      wavesurfer.pause()
      return
    }
    const activeRegion = regionRef.current
    // 区间读完进入循环等待时再次播放，必须从区间起点开始，避免先读到末尾再重播
    const pendingLoop = loopTimerRef.current !== null
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current)
      loopTimerRef.current = null
    }
    looping.current = false
    const time = wavesurfer.getCurrentTime()
    if (activeRegion && (pendingLoop || time < activeRegion.start || time >= activeRegion.end - 0.05)) wavesurfer.setTime(activeRegion.start)
    void wavesurfer.play()
  }

  const restart = () => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !ready) return
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current)
      loopTimerRef.current = null
    }
    looping.current = false
    wavesurfer.setTime(regionRef.current?.start ?? 0)
    void wavesurfer.play()
  }

  const seek = (offset: number) => {
    const wavesurfer = wavesurferRef.current
    if (!wavesurfer || !ready) return
    const activeRegion = regionRef.current
    const min = activeRegion?.start ?? 0
    const max = activeRegion?.end ?? wavesurfer.getDuration()
    wavesurfer.setTime(clamp(wavesurfer.getCurrentTime() + offset, min, Math.max(min, max - 0.03)))
  }

  useImperativeHandle(ref, () => ({
    toggle,
    restart,
    seek,
    pause: () => wavesurferRef.current?.pause(),
    focusRange: (start, end) => scrollToRange(start, end),
    playRange: (start, end) => {
      const wavesurfer = wavesurferRef.current
      if (!wavesurfer || !ready) return
      if (loopTimerRef.current) {
        clearTimeout(loopTimerRef.current)
        loopTimerRef.current = null
      }
      looping.current = false
      // 立即同步区间，避免切换段落后 timeupdate 仍按旧区间判断导致跳回上一段
      regionRef.current = { start, end }
      wavesurfer.setTime(start)
      scrollToRange(start, end)
      void wavesurfer.play()
    },
  }), [ready])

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

  const zoomIndex = Math.max(0, ZOOM_STEPS.indexOf(pxPerSec))
  const zoomLabel = `${Math.round((pxPerSec / DEFAULT_ZOOM) * 100)}%`
  const zoomButtonClass = immersive
    ? 'flex h-6 w-6 items-center justify-center rounded-md text-white/60 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-30'
    : 'flex h-6 w-6 items-center justify-center rounded-md text-muted transition hover:bg-white hover:text-ink disabled:cursor-not-allowed disabled:opacity-30'

  return (
    <section className={immersive ? 'flex min-h-0 flex-1 flex-col gap-3' : 'overflow-hidden rounded-2xl border border-[#e5e8ef] bg-white'}>
      <div className={immersive ? 'hidden' : `flex items-center justify-between border-b border-[#eef0f4] ${compact ? 'px-4 py-2' : 'px-5 py-3'}`}>
        <div className={`flex items-center gap-2 text-xs font-semibold ${immersive ? 'text-white/80' : 'text-[#5e687e]'}`}>{canShowVideo ? <Film size={15} /> : <AudioLines size={15} />}<span>{canShowVideo ? '视频与波形' : '音频波形'}</span>{region && <span className={`ml-2 rounded-md px-2 py-1 font-mono text-[10px] font-medium ${immersive ? 'bg-white/10 text-white/85' : 'bg-[#f0f2ff] text-accent'}`}>{formatTime(region.start, true)} — {formatTime(region.end, true)}</span>}</div>
        {!immersive && <div className="flex items-center gap-3 text-[10px] text-muted"><span className="hidden sm:inline">拖动波形上的选区可调整练习区间</span>{collapsibleVideo && canShowVideo && <button className="flex items-center gap-1 hover:text-ink" onClick={() => setVideoVisible(!videoVisible)}>{videoVisible ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{videoVisible ? '收起视频' : '展开视频'}</button>}</div>}
      </div>

      {project.source_path && project.source_exists === false && <div className={`flex items-center justify-between gap-3 px-5 py-2.5 text-xs ${immersive ? 'text-white/70' : 'bg-amber-50 text-amber-800'}`}><span className="flex items-center gap-2"><AlertTriangle size={14} />原始文件缺失，已切换为本地缓存音频</span><button className="font-semibold underline underline-offset-2" onClick={() => void relocate()}>重新定位</button></div>}
      {mediaWarning && <div className={`px-5 py-2 text-xs ${immersive ? 'text-amber-200/80' : 'bg-amber-50 text-amber-800'}`}>{mediaWarning}</div>}

      {/* 单一媒体元素：视频项目直接播放原视频的声画，音频项目使用抽离后的 wav */}
      {canShowVideo ? (
        <div className={immersive
          ? 'relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/60'
          : `flex items-center justify-center bg-[#111728] ${videoVisible ? '' : 'hidden'} ${compact ? 'max-h-48' : 'max-h-60'}`}>
          <video
            ref={mediaRef}
            src={mediaUrl}
            playsInline
            preload="auto"
            className={immersive
              ? 'h-full w-full object-contain'
              : `w-auto max-w-full object-contain ${compact ? 'h-44' : 'h-56'}`}
            onError={() => { setUseOriginal(false); setMediaWarning('视频无法解码，已自动使用抽离后的音频继续练习') }}
          />
        </div>
      ) : (
        <video ref={mediaRef} src={mediaUrl} className="hidden" onError={() => { if (useOriginal) { setUseOriginal(false); setMediaWarning('原媒体无法播放，已自动使用缓存音频') } }} />
      )}
      {immersive && !canShowVideo && (
        <div className="glass-panel relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(60%_50%_at_20%_10%,rgba(81,103,246,0.28),transparent_70%),radial-gradient(50%_45%_at_85%_85%,rgba(36,180,126,0.22),transparent_70%)]" />
          <div className="relative flex flex-col items-center text-white/60"><AudioLines size={38} /><p className="mt-3 text-sm">音频练习 · 跟随音轨听写</p></div>
        </div>
      )}

      <div className={immersive ? 'glass-panel relative shrink-0 overflow-hidden' : ''}>
        <div className={`relative wave-container ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
          <div ref={containerRef} className="w-full" />
          {!ready && !loadError && <div className={`absolute inset-0 flex items-center justify-center text-xs ${immersive ? 'bg-[#0b1020]/70 text-white/70' : 'bg-white/75 text-muted'}`}><Loader2 size={17} className="mr-2 animate-spin text-accent" />正在绘制音频波形…</div>}
          {loadError && <div className={`absolute inset-0 flex items-center justify-center px-6 text-center text-xs ${immersive ? 'bg-[#0b1020]/85 text-red-300' : 'bg-white/90 text-red-600'}`}>{loadError}</div>}
        </div>

        <div className={`flex items-center justify-between ${immersive ? 'border-t border-white/10 px-3 py-2' : `border-t border-[#eef0f4] ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}`}>
          <div className="flex items-center gap-1">
            <button className={immersive ? 'glass-btn' : 'icon-btn'} onClick={(event) => { event.currentTarget.blur(); restart() }} title="从区间起点重播 (Tab)"><RotateCcw size={16} /></button>
            <button className={immersive ? 'glass-btn' : 'icon-btn'} onClick={(event) => { event.currentTarget.blur(); seek(-3) }} title="快退 3 秒 (Ctrl + ←)"><SkipBack size={17} /></button>
            <button onClick={(event) => { event.currentTarget.blur(); toggle() }} disabled={!ready} className={`mx-1 flex h-9 w-9 items-center justify-center rounded-full transition disabled:opacity-40 ${immersive ? 'bg-white text-[#0b1020] hover:bg-white/80' : 'bg-ink text-white hover:bg-accent'}`} title="播放 / 暂停 (Ctrl + Space)">{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} className="ml-0.5" fill="currentColor" />}</button>
            <button className={immersive ? 'glass-btn' : 'icon-btn'} onClick={(event) => { event.currentTarget.blur(); seek(3) }} title="快进 3 秒 (Ctrl + →)"><SkipForward size={17} /></button>
            <div className={`ml-3 font-mono text-[11px] tabular-nums ${immersive ? 'text-white/50' : 'text-muted'}`}><span className={immersive ? 'text-white' : 'text-ink'}>{formatTime(currentTime, true)}</span><span className="mx-1.5 text-[#c5cad4]">/</span>{formatTime(duration, true)}</div>
          </div>
          <div className="flex items-center gap-2">
            <div className={`flex items-center rounded-lg p-1 ${immersive ? 'bg-white/10' : 'bg-[#f2f3f7]'}`}>
              <button type="button" className={zoomButtonClass} disabled={!ready || zoomIndex <= 0} onClick={() => applyZoom(ZOOM_STEPS[Math.max(0, zoomIndex - 1)])} title="缩小波形"><ZoomOut size={13} /></button>
              <span className={`w-9 text-center font-mono text-[10px] font-semibold tabular-nums ${immersive ? 'text-white/70' : 'text-muted'}`}>{zoomLabel}</span>
              <button type="button" className={zoomButtonClass} disabled={!ready || zoomIndex >= ZOOM_STEPS.length - 1} onClick={() => applyZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)])} title="放大波形"><ZoomIn size={13} /></button>
            </div>
            <div className={`flex items-center rounded-lg p-1 ${immersive ? 'bg-white/10' : 'bg-[#f2f3f7]'}`}>
              {[0.5, 0.75, 1, 1.25].map((rate) => <button key={rate} onClick={(event) => { event.currentTarget.blur(); onPlaybackRateChange(rate) }} className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition ${playbackRate === rate ? (immersive ? 'bg-white text-[#0b1020] shadow-sm' : 'bg-white text-accent shadow-sm') : (immersive ? 'text-white/60 hover:text-white' : 'text-muted hover:text-ink')}`}>{rate}x</button>)}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
})

export default WaveformPlayer
