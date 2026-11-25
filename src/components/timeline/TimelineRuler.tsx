import type { PointerEvent as ReactPointerEvent } from 'react'
import type { Region } from '../../types'
import type { RegionDragKind } from '../../hooks/useTimelineDrag'
import { formatTime, formatTimePrecise } from '../../utils/format'

interface Props {
  ticks: { step: number; list: number[] }
  pxPerSec: number
  height: number
  region: Region | null
  onSeekPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  onRegionPointerDown: (event: ReactPointerEvent<HTMLDivElement>, kind: RegionDragKind) => void
}

// 时间轴标尺：刻度 + 可拖动/可拉伸的练习区间
export default function TimelineRuler({ ticks, pxPerSec, height, region, onSeekPointerDown, onRegionPointerDown }: Props) {
  return (
    <div className="relative border-b border-[#eef0f4] bg-[#fbfcfe]" style={{ height }} onPointerDown={onSeekPointerDown}>
      {ticks.list.map((time) => (
        <div key={time} className="absolute top-0 h-full" style={{ left: time * pxPerSec }}>
          <div className="h-2 w-px bg-[#d9deeb]" />
          <span className="absolute left-1 top-1 whitespace-nowrap font-mono text-[9px] text-[#9aa3b5]">
            {ticks.step < 1 ? formatTimePrecise(time) : formatTime(time)}
          </span>
        </div>
      ))}
      {region && (
        <>
          <div
            className="absolute bottom-0 h-2 cursor-grab rounded-sm bg-accent/25 transition hover:bg-accent/40"
            style={{ left: region.start * pxPerSec, width: Math.max(2, (region.end - region.start) * pxPerSec) }}
            onPointerDown={(event) => onRegionPointerDown(event, 'region-move')}
          />
          <div className="absolute top-0 h-full w-2 -translate-x-1/2 cursor-ew-resize rounded-full bg-accent/70 transition hover:bg-accent" style={{ left: region.start * pxPerSec }} onPointerDown={(event) => onRegionPointerDown(event, 'region-left')} />
          <div className="absolute top-0 h-full w-2 -translate-x-1/2 cursor-ew-resize rounded-full bg-accent/70 transition hover:bg-accent" style={{ left: region.end * pxPerSec }} onPointerDown={(event) => onRegionPointerDown(event, 'region-right')} />
        </>
      )}
    </div>
  )
}
