import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { Region, Segment } from '../types'
import { clamp } from '../utils/format'

const MIN_SPAN = 0.1
const SNAP_PX = 8

export type BlockDragKind = 'block-move' | 'block-left' | 'block-right'
export type RegionDragKind = 'region-move' | 'region-left' | 'region-right'

interface DragBase {
  originX: number
  moved: boolean
  latestStart: number
  latestEnd: number
}

type DragState =
  | (DragBase & { kind: BlockDragKind; segmentId: number; originStart: number; originEnd: number })
  | (DragBase & { kind: RegionDragKind; originStart: number; originEnd: number })
  | (DragBase & { kind: 'region-new'; anchor: number })
  | (DragBase & { kind: 'scrub'; anchor: number })

export interface TimelineCallbacks {
  onActivate: (id: number, options?: { focus?: boolean }) => void
  onRegionChange: (region: Region, persist: boolean) => void
  onTimesChange: (id: number, start: number, end: number, persist: boolean) => void
}

interface Options {
  innerRef: { current: HTMLDivElement | null }
  pxPerSecRef: { current: number }
  durationRef: { current: number }
  currentTimeRef: { current: number }
  segmentsRef: { current: Segment[] }
  regionRef: { current: Region | null }
  snapEnabledRef: { current: boolean }
  callbacksRef: { current: TimelineCallbacks }
  seekTo: (time: number) => void
  /** 开始拖动字幕块时触发（用于暂停播放） */
  onBlockDragStart?: () => void
}

const round2 = (value: number) => Math.round(value * 100) / 100

// 校对页时间轴的拖动：擦洗播放头、Shift 框选练习区间、拖动字幕块与相邻边界吸附
export function useTimelineDrag({
  innerRef,
  pxPerSecRef,
  durationRef,
  currentTimeRef,
  segmentsRef,
  regionRef,
  snapEnabledRef,
  callbacksRef,
  seekTo,
  onBlockDragStart,
}: Options) {
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<DragState | null>(null)
  const lastDragAtRef = useRef(0)

  const timeAt = (clientX: number) => {
    const rect = innerRef.current?.getBoundingClientRect()
    if (!rect || pxPerSecRef.current <= 0) return 0
    return clamp((clientX - rect.left) / pxPerSecRef.current, 0, durationRef.current)
  }

  const snapTime = (value: number, candidates: number[], pps: number) => {
    const threshold = SNAP_PX / pps
    let result = value
    let best = threshold
    for (const candidate of candidates) {
      const distance = Math.abs(candidate - value)
      if (distance <= best) {
        best = distance
        result = candidate
      }
    }
    return result
  }

  // 拖动：窗口级监听，松手落库
  useEffect(() => {
    if (!dragging) return

    const handleMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const pps = pxPerSecRef.current
      const total = durationRef.current
      if (Math.abs(event.clientX - drag.originX) > 2) drag.moved = true
      const dx = (event.clientX - drag.originX) / pps
      const callbacks = callbacksRef.current

      if (drag.kind === 'scrub') {
        seekTo(drag.anchor + dx)
        return
      }

      if (drag.kind === 'region-new') {
        const edge = clamp(drag.anchor + dx, 0, total)
        let start = round2(Math.min(drag.anchor, edge))
        let end = round2(Math.max(drag.anchor, edge))
        if (end - start < MIN_SPAN) end = round2(Math.min(total, start + MIN_SPAN))
        drag.latestStart = start
        drag.latestEnd = end
        if (drag.moved) callbacks.onRegionChange({ start, end }, false)
        return
      }

      if (drag.kind === 'region-move' || drag.kind === 'region-left' || drag.kind === 'region-right') {
        const span = drag.originEnd - drag.originStart
        let start = drag.originStart
        let end = drag.originEnd
        if (drag.kind === 'region-move') {
          start = clamp(drag.originStart + dx, 0, Math.max(0, total - span))
          end = start + span
        } else if (drag.kind === 'region-left') {
          start = clamp(drag.originStart + dx, 0, drag.originEnd - MIN_SPAN)
        } else {
          end = clamp(drag.originEnd + dx, drag.originStart + MIN_SPAN, total)
        }
        start = round2(start)
        end = round2(end)
        drag.latestStart = start
        drag.latestEnd = end
        callbacks.onRegionChange({ start, end }, false)
        return
      }

      if (!('segmentId' in drag)) return
      const ordered = [...segmentsRef.current].sort((a, b) => a.seq_index - b.seq_index)
      const index = ordered.findIndex((item) => item.id === drag.segmentId)
      const prev = index > 0 ? ordered[index - 1] : undefined
      const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : undefined
      const minStart = prev ? prev.end_time : 0
      const maxEnd = Math.min(next ? next.start_time : total, total)
      const playhead = currentTimeRef.current
      const candidates = [playhead, 0, total, prev?.end_time, next?.start_time].filter((value): value is number => typeof value === 'number')
      // 吸附开关关闭时完全跟随鼠标，仍保留相邻句不重叠的硬约束
      const snap = (value: number) => (snapEnabledRef.current ? snapTime(value, candidates, pps) : value)

      let start = drag.originStart
      let end = drag.originEnd

      if (drag.kind === 'block-move') {
        const span = drag.originEnd - drag.originStart
        const lower = minStart
        const upper = maxEnd - span
        start = snap(drag.originStart + dx)
        start = upper >= lower ? clamp(start, lower, upper) : drag.originStart
        end = start + span
      } else if (drag.kind === 'block-left') {
        const upper = drag.originEnd - MIN_SPAN
        start = snap(drag.originStart + dx)
        start = upper >= minStart ? clamp(start, minStart, upper) : drag.originStart
        end = drag.originEnd
      } else {
        const lower = drag.originStart + MIN_SPAN
        end = snap(drag.originEnd + dx)
        end = maxEnd >= lower ? clamp(end, lower, maxEnd) : drag.originEnd
        start = drag.originStart
      }

      start = round2(start)
      end = round2(end)
      drag.latestStart = start
      drag.latestEnd = end
      callbacks.onTimesChange(drag.segmentId, start, end, false)
    }

    const handleUp = () => {
      const drag = dragRef.current
      dragRef.current = null
      setDragging(false)
      if (!drag) return
      if (drag.moved) lastDragAtRef.current = Date.now()
      const callbacks = callbacksRef.current
      if (drag.kind === 'scrub') return
      if (drag.kind === 'region-new') {
        if (drag.moved) callbacks.onRegionChange({ start: drag.latestStart, end: drag.latestEnd }, true)
        return
      }
      if (drag.kind === 'region-move' || drag.kind === 'region-left' || drag.kind === 'region-right') {
        if (drag.moved) callbacks.onRegionChange({ start: drag.latestStart, end: drag.latestEnd }, true)
        return
      }
      if ('segmentId' in drag) {
        callbacks.onTimesChange(drag.segmentId, drag.latestStart, drag.latestEnd, true)
      }
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleUp)
    }
  }, [dragging])

  const beginSeekDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const time = timeAt(event.clientX)
    if (event.shiftKey) {
      event.preventDefault()
      dragRef.current = {
        kind: 'region-new',
        originX: event.clientX,
        moved: false,
        latestStart: time,
        latestEnd: time,
        anchor: time,
      }
      setDragging(true)
      return
    }
    seekTo(time)
    dragRef.current = {
      kind: 'scrub',
      originX: event.clientX,
      moved: false,
      latestStart: time,
      latestEnd: time,
      anchor: time,
    }
    setDragging(true)
  }

  const beginBlockDrag = (event: ReactPointerEvent<HTMLDivElement>, segment: Segment, kind: BlockDragKind) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    // 拖动块只选中，不定位播放头也不滚动视口；同时暂停播放，避免边播边改
    callbacksRef.current.onActivate(segment.id, { focus: false })
    onBlockDragStart?.()
    dragRef.current = {
      kind,
      originX: event.clientX,
      moved: false,
      latestStart: segment.start_time,
      latestEnd: segment.end_time,
      segmentId: segment.id,
      originStart: segment.start_time,
      originEnd: segment.end_time,
    }
    setDragging(true)
  }

  const beginRegionDrag = (event: ReactPointerEvent<HTMLDivElement>, kind: RegionDragKind) => {
    const activeRegion = regionRef.current
    if (!activeRegion || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = {
      kind,
      originX: event.clientX,
      moved: false,
      latestStart: activeRegion.start,
      latestEnd: activeRegion.end,
      originStart: activeRegion.start,
      originEnd: activeRegion.end,
    }
    setDragging(true)
  }

  return { dragging, lastDragAtRef, beginSeekDrag, beginBlockDrag, beginRegionDrag }
}
