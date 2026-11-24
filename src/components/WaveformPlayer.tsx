import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { AlertTriangle, AudioLines, ChevronDown, ChevronUp, Film, Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react'
import type { Project, Region } from '../types'
import { clamp, formatTime } from '../utils/format'
import { useAppStore } from '../stores/useAppStore'

export interface WaveformPlayerHandle {
  toggle: () => void
  restart: () => void
  seek: (offset: number) => void
  playRange: (start: number, end: number) => void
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
}

const WaveformPlayer = forwardRef<WaveformPlayerHandle, Props>(function WaveformPlayer({ project, region, onRegionChange, playbackRate, onPlaybackRateChange, compact = false, collapsibleVideo = false, loop = true }, ref) {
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
  const [videoVisible, setVideoVisible] = useState(!collapsibleVideo)
  const [useOriginal, setUseOriginal] = useState(Boolean(project.source_url))
  const [mediaWarning, setMediaWarning] = useState('')
  const [loadError, setLoadError] = useState('')

  regionRef.current = region
  onRegionChangeRef.current = onRegionChange
  const isVisualMedia = /\.(mp4|mkv|mov)$/i.test(project.source_path)

  useEffect(() => {
    if (!containerRef.current || !mediaRef.current || !project.audio_url) return
    setReady(false)
    setLoadError('')
    const regions = RegionsPlugin.create()
    regionsRef.current = regions
    const wavesurfer = WaveSurfer.create({
      container: containerRef.current,
      media: mediaRef.current,
      url: project.audio_url,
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
      minPxPerSec: 40,
      plugins: [regions],
    })
    wavesurferRef.current = wavesurfer
    regions.enableDragSelection({ color: 'rgba(81, 103, 246, 0.14)' })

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
    regions.on('region-created', (created) => {
      regions.getRegions().forEach((item) => { if (item.id !== created.id) item.remove() })
      if (!programmaticRegion.current) onRegionChangeRef.current({ start: created.start, end: created.end })
    })
    regions.on('region-updated', (updated) => {
      if (!programmaticRegion.current) onRegionChangeRef.current({ start: updated.start, end: updated.end })
    })

    return () => {
      if (loopTimerRef.current) clearTimeout(loopTimerRef.current)
      looping.current = false
      wavesurfer.destroy()
      wavesurferRef.current = null
      regionsRef.current = null
    }
  }, [project.id, project.audio_url, useOriginal])

  useEffect(() => {
    const regions = regionsRef.current
    if (!regions || !ready) return
    programmaticRegion.current = true
    const [existing] = regions.getRegions()
    if (region && region.end > region.start) {
      // 右侧面板拖动微调时会高频更新区间，就地修改避免反复销毁重建造成闪烁
      if (existing) existing.setOptions({ start: region.start, end: region.end })
      else regions.addRegion({ start: region.start, end: region.end, color: 'rgba(81, 103, 246, 0.14)', drag: true, resize: true })
    } else if (existing) {
      existing.remove()
    }
    queueMicrotask(() => { programmaticRegion.current = false })
  }, [region?.start, region?.end, ready])

  useEffect(() => {
    wavesurferRef.current?.setPlaybackRate(playbackRate, true)
  }, [playbackRate])

  // 首次载入后把视图滚动到当前练习区间，避免选区在可视区域外
  useEffect(() => {
    if (!ready) return
    const activeRegion = regionRef.current
    if (activeRegion) wavesurferRef.current?.setScrollTime(activeRegion.start)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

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
      onRegionChangeRef.current({ start, end })
      wavesurfer.setTime(start)
      wavesurfer.setScrollTime(start)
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

  return (
    <section className="overflow-hidden rounded-2xl border border-[#e5e8ef] bg-white">
      <div className={`flex items-center justify-between border-b border-[#eef0f4] ${compact ? 'px-4 py-2' : 'px-5 py-3'}`}>
        <div className="flex items-center gap-2 text-xs font-semibold text-[#5e687e]">{isVisualMedia && useOriginal ? <Film size={15} /> : <AudioLines size={15} />}<span>{isVisualMedia && useOriginal ? '视频与波形' : '音频波形'}</span>{region && <span className="ml-2 rounded-md bg-[#f0f2ff] px-2 py-1 font-mono text-[10px] font-medium text-accent">{formatTime(region.start, true)} — {formatTime(region.end, true)}</span>}</div>
        <div className="flex items-center gap-3 text-[10px] text-muted"><span className="hidden sm:inline">在波形上拖拽可重选练习区间</span>{collapsibleVideo && isVisualMedia && useOriginal && <button className="flex items-center gap-1 hover:text-ink" onClick={() => setVideoVisible(!videoVisible)}>{videoVisible ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{videoVisible ? '收起视频' : '展开视频'}</button>}</div>
      </div>

      {project.source_exists === false && <div className="flex items-center justify-between gap-3 bg-amber-50 px-5 py-2.5 text-xs text-amber-800"><span className="flex items-center gap-2"><AlertTriangle size={14} />原始文件缺失，已切换为本地缓存音频</span><button className="font-semibold underline underline-offset-2" onClick={() => void relocate()}>重新定位</button></div>}
      {mediaWarning && <div className="bg-amber-50 px-5 py-2 text-xs text-amber-800">{mediaWarning}</div>}

      {isVisualMedia && useOriginal && videoVisible ? (
        <div className={`flex items-center justify-center bg-[#111728] ${compact ? 'max-h-48' : 'max-h-60'}`}>
          <video ref={mediaRef} src={project.source_url} className={`w-auto max-w-full object-contain ${compact ? 'h-44' : 'h-56'}`} onError={() => { setUseOriginal(false); setMediaWarning('视频无法解码，已自动使用抽离后的音频继续练习') }} />
        </div>
      ) : (
        <video ref={mediaRef} src={useOriginal ? project.source_url : project.audio_url} className="hidden" onError={() => { if (useOriginal) { setUseOriginal(false); setMediaWarning('原媒体无法播放，已自动使用缓存音频') } }} />
      )}

      <div className={`relative wave-container ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
        <div ref={containerRef} className="w-full" />
        {!ready && !loadError && <div className="absolute inset-0 flex items-center justify-center bg-white/75 text-xs text-muted"><Loader2 size={17} className="mr-2 animate-spin text-accent" />正在绘制音频波形…</div>}
        {loadError && <div className="absolute inset-0 flex items-center justify-center bg-white/90 px-6 text-center text-xs text-red-600">{loadError}</div>}
      </div>

      <div className={`flex items-center justify-between border-t border-[#eef0f4] ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
        <div className="flex items-center gap-1">
          <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); restart() }} title="从区间起点重播 (Tab)"><RotateCcw size={16} /></button>
          <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); seek(-3) }} title="快退 3 秒 (Ctrl + ←)"><SkipBack size={17} /></button>
          <button onClick={(event) => { event.currentTarget.blur(); toggle() }} disabled={!ready} className="mx-1 flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white transition hover:bg-accent disabled:opacity-40" title="播放 / 暂停 (Ctrl + Space)">{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} className="ml-0.5" fill="currentColor" />}</button>
          <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); seek(3) }} title="快进 3 秒 (Ctrl + →)"><SkipForward size={17} /></button>
          <div className="ml-3 font-mono text-[11px] tabular-nums text-muted"><span className="text-ink">{formatTime(currentTime, true)}</span><span className="mx-1.5 text-[#c5cad4]">/</span>{formatTime(duration, true)}</div>
        </div>
        <div className="flex items-center rounded-lg bg-[#f2f3f7] p-1">
          {[0.5, 0.75, 1, 1.25].map((rate) => <button key={rate} onClick={(event) => { event.currentTarget.blur(); onPlaybackRateChange(rate) }} className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition ${playbackRate === rate ? 'bg-white text-accent shadow-sm' : 'text-muted hover:text-ink'}`}>{rate}x</button>)}
        </div>
      </div>
    </section>
  )
})

export default WaveformPlayer
