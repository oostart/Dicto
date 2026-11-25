import type { PointerEvent as ReactPointerEvent } from 'react'
import type { Segment } from '../../types'
import type { BlockDragKind } from '../../hooks/useTimelineDrag'
import { useT } from '../../i18n/useT'
import { formatTimePrecise } from '../../utils/format'

interface Props {
  segments: Segment[]
  pxPerSec: number
  activeId: number | null
  height: number
  lastDragAtRef: { current: number }
  onSeekPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  onBlockPointerDown: (event: ReactPointerEvent<HTMLDivElement>, segment: Segment, kind: BlockDragKind) => void
  onPlaySegment: (start: number, end: number) => void
}

// 字幕轨：按时间排布的字幕块，可整体拖动、拉伸边缘、双击试听
export default function TimelineSubtitleTrack({
  segments,
  pxPerSec,
  activeId,
  height,
  lastDragAtRef,
  onSeekPointerDown,
  onBlockPointerDown,
  onPlaySegment,
}: Props) {
  const t = useT()
  return (
    <div className="relative bg-[#fcfdff]" style={{ height }} onPointerDown={onSeekPointerDown}>
      {segments.map((segment) => {
        const left = segment.start_time * pxPerSec
        const width = Math.max(2, (segment.end_time - segment.start_time) * pxPerSec)
        const active = segment.id === activeId
        return (
          <div
            key={segment.id}
            className={`group absolute inset-y-1 cursor-grab rounded-md border transition ${active ? 'border-accent bg-[#eef1ff] shadow-sm' : 'border-[#dfe4f7] bg-[#f4f6ff] hover:border-[#b9c4ef]'}`}
            style={{ left, width, zIndex: active ? 20 : 10 }}
            title={`${segment.text}\n${formatTimePrecise(segment.start_time)} — ${formatTimePrecise(segment.end_time)}`}
            onPointerDown={(event) => onBlockPointerDown(event, segment, 'block-move')}
            onDoubleClick={(event) => {
              event.stopPropagation()
              if (Date.now() - lastDragAtRef.current > 200) onPlaySegment(segment.start_time, segment.end_time)
            }}
          >
            <div className="pointer-events-none flex h-full flex-col justify-center gap-0.5 overflow-hidden px-1.5">
              {width >= 60 && (
                <p className={`truncate text-[11px] leading-4 ${active ? 'font-medium text-[#3345a8]' : 'text-[#55607a]'}`}>{segment.text}</p>
              )}
              {width >= 84 && (
                <p className="truncate font-mono text-[9px] text-[#8d97ad]">{formatTimePrecise(segment.start_time)} → {formatTimePrecise(segment.end_time)}</p>
              )}
            </div>
            {segment.is_edited ? <span className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-mint" /> : null}
            <div className="absolute inset-y-0 -left-1 w-2 cursor-ew-resize opacity-0 transition group-hover:opacity-100" onPointerDown={(event) => onBlockPointerDown(event, segment, 'block-left')} />
            <div className="absolute inset-y-0 -right-1 w-2 cursor-ew-resize opacity-0 transition group-hover:opacity-100" onPointerDown={(event) => onBlockPointerDown(event, segment, 'block-right')} />
          </div>
        )
      })}
      {!segments.length && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] text-muted">{t('timeline.noSubtitles')}</div>}
    </div>
  )
}
