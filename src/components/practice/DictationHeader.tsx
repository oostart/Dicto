import { ArrowLeft, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import type { Segment } from '../../types'
import { useT } from '../../i18n/useT'
import { formatTime } from '../../utils/format'
import { formatShortcut } from '../../utils/shortcuts'
import { useAppStore } from '../../stores/useAppStore'

interface Props {
  projectTitle: string
  activeSegment: Segment | null
  activeIndex: number
  total: number
  typedCount: number
  totalChars: number
  elapsed: number
  completionPercent: number
  canPrev: boolean
  canNext: boolean
  resetDisabled: boolean
  onExit: () => void
  onReset: () => void
  onPrev: () => void
  onNext: () => void
}

// 练习页顶部：标题、段落位置、核心指标与段落切换
export default function DictationHeader({
  projectTitle,
  activeSegment,
  activeIndex,
  total,
  typedCount,
  totalChars,
  elapsed,
  completionPercent,
  canPrev,
  canNext,
  resetDisabled,
  onExit,
  onReset,
  onPrev,
  onNext,
}: Props) {
  const t = useT()
  const exitShortcut = useAppStore((state) => state.settings.shortcuts.practiceExit)
  return (
    <div className="glass-bar relative z-10 mx-6 mt-5 flex shrink-0 items-center justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <button className="glass-btn" onClick={onExit} title={t('practice.exit', { keys: formatShortcut(exitShortcut) })}><ArrowLeft size={17} /></button>
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-bold">{projectTitle}</h1>
          <p className="mt-0.5 font-mono text-[10px] text-white/60">
            {activeSegment ? t('practice.headerPosition', { index: activeIndex + 1, start: formatTime(activeSegment.start_time), end: formatTime(activeSegment.end_time) }) : t('timeline.noSubtitles')} · {t('practice.headerTotal', { total })}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="glass-chip flex items-center gap-5 px-4 py-2">
          <Stat label={t('practice.correctChars')} value={`${typedCount} / ${totalChars}`} />
          <Stat label={t('practice.completion')} value={`${completionPercent}%`} />
          <Stat label={t('practice.elapsed')} value={formatTime(elapsed)} />
        </div>
        <button type="button" disabled={resetDisabled} onClick={(event) => { event.currentTarget.blur(); onReset() }} className="glass-btn h-8 w-8" title={t('practice.resetProgress')} aria-label={t('practice.resetProgress')}><RotateCcw size={16} /></button>
        <div className="glass-bar flex items-center overflow-hidden">
          <button type="button" disabled={!canPrev} onClick={(event) => { event.currentTarget.blur(); onPrev() }} className="glass-btn h-8 w-8" title={t('practice.prevSegment')}><ChevronLeft size={16} /></button>
          <span className="h-4 w-px bg-white/15" />
          <button type="button" disabled={!canNext} onClick={(event) => { event.currentTarget.blur(); onNext() }} className="glass-btn h-8 w-8" title={t('practice.nextSegment')}><ChevronRight size={16} /></button>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-right">
      <p className="text-[9px] uppercase tracking-wider text-white/50">{label}</p>
      <p className="mt-1 font-mono text-sm font-bold text-white">{value}</p>
    </div>
  )
}
