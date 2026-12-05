import type { RefObject } from 'react'
import { AlertTriangle, AudioLines, Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react'
import type { Project } from '../../types'
import { useT } from '../../i18n/useT'
import { useAppStore } from '../../stores/useAppStore'
import { formatTime } from '../../utils/format'
import { formatShortcut } from '../../utils/shortcuts'
import { PLAYBACK_RATES } from '../../utils/playback'

interface Props {
  project: Project
  videoRef: RefObject<HTMLVideoElement>
  mediaUrl: string | undefined
  canShowVideo: boolean
  isVisualMedia: boolean
  useOriginal: boolean
  mediaWarning: string
  captionText: string
  ready: boolean
  loadError: string
  playing: boolean
  currentTime: number
  totalDuration: number
  playbackRate: number
  onPlaybackRateChange: (rate: number) => void
  onMediaError: (videoMode: boolean) => void
  onRelocate: () => void
  onToggle: () => void
  onRestart: () => void
  onSeekBy: (delta: number) => void
}

// 校对页左侧的画面区：视频/音频预览、内嵌字幕与播放控制条
export default function TimelineVideoPane({
  project,
  videoRef,
  mediaUrl,
  canShowVideo,
  isVisualMedia,
  useOriginal,
  mediaWarning,
  captionText,
  ready,
  loadError,
  playing,
  currentTime,
  totalDuration,
  playbackRate,
  onPlaybackRateChange,
  onMediaError,
  onRelocate,
  onToggle,
  onRestart,
  onSeekBy,
}: Props) {
  const t = useT()
  const shortcuts = useAppStore((state) => state.settings.shortcuts)
  return (
    <section className="panel col-start-2 row-start-1 flex h-full min-h-0 flex-col overflow-hidden">
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[#111728]">
        {project.source_path && project.source_exists === false && (
          <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 bg-amber-50/95 px-4 py-2 text-xs text-amber-800">
            <span className="flex items-center gap-2"><AlertTriangle size={14} />{t('player.sourceMissing')}</span>
            <button className="font-semibold underline underline-offset-2" onClick={onRelocate}>{t('player.relocate')}</button>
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
            onError={() => onMediaError(true)}
          />
        ) : (
          <>
            <video
              ref={videoRef}
              src={mediaUrl}
              className="hidden"
              onError={() => { if (useOriginal) onMediaError(false) }}
            />
            <div className="flex flex-col items-center text-white/55">
              <AudioLines size={36} />
              <p className="mt-3 text-sm">{isVisualMedia ? t('player.videoUnavailable') : t('player.audioOnly')}</p>
              <p className="mt-1 text-[11px] text-white/35">{project.title}</p>
            </div>
          </>
        )}
        {!ready && !loadError && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0b1020]/50 text-xs text-white/70">
            <Loader2 size={17} className="mr-2 animate-spin" />{t('player.loadingMedia')}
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
          <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); onRestart() }} title={t('player.restart')}><RotateCcw size={16} /></button>
          <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); onSeekBy(-3) }} title={t('player.back3')}><SkipBack size={17} /></button>
          <button
            onClick={(event) => { event.currentTarget.blur(); onToggle() }}
            disabled={!ready}
            className="mx-1 flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white transition hover:bg-accent disabled:opacity-40"
            title={t('player.playPause', { keys: `${formatShortcut(shortcuts.editorPlayPause)} / ${formatShortcut(shortcuts.editorPlayPauseIdle)}` })}
          >
            {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} className="ml-0.5" fill="currentColor" />}
          </button>
          <button className="icon-btn" onClick={(event) => { event.currentTarget.blur(); onSeekBy(3) }} title={t('player.forward3')}><SkipForward size={17} /></button>
          <div className="ml-3 font-mono text-[11px] tabular-nums text-muted">
            <span className="text-ink">{formatTime(currentTime, true)}</span>
            <span className="mx-1.5 text-[#c5cad4]">/</span>
            {formatTime(totalDuration, true)}
          </div>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-[#f2f3f7] p-1">
          {PLAYBACK_RATES.map((rate) => (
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
  )
}
