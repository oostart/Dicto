import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight, Combine, ListChecks, Loader2, Play, Scissors, Target } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import SubtitleTimeline, { type SubtitleTimelineHandle } from './SubtitleTimeline'
import type { Segment } from '../types'
import { clamp, formatTime, formatTimePrecise, parseTimeInput } from '../utils/format'

const MIN_SPAN = 0.1
const ROW1_MIN = 300
const ROW1_MAX = 420

export default function SubtitleEditor() {
  const { currentProject: project, segments, region, setRegion, setView, goLibrary, refreshSegments, settings, setSettings } = useAppStore()
  const timelineRef = useRef<SubtitleTimelineHandle>(null)
  const persistedTimesRef = useRef<Map<number, { start: number; end: number }>>(new Map())
  const [localSegments, setLocalSegments] = useState<Segment[]>(segments)
  const [activeId, setActiveId] = useState<number | null>(() => {
    if (!segments.length) return null
    if (!region || region.end <= region.start) return segments[0].id
    return segments.filter((segment) => segment.start_time <= region.start + 0.02).at(-1)?.id ?? segments[0].id
  })
  const [playbackRate, setPlaybackRate] = useState(settings.playbackRate)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setLocalSegments(segments)
    const map = new Map<number, { start: number; end: number }>()
    segments.forEach((segment) => map.set(segment.id, { start: segment.start_time, end: segment.end_time }))
    persistedTimesRef.current = map
  }, [segments])

  // 进入页面时：保留已保存的练习区间，没有区间才退回当前句
  useEffect(() => {
    if (!segments.length) return
    const current = segments.find((segment) => segment.id === activeId) ?? segments[0]
    if (current.id !== activeId) setActiveId(current.id)
    if (!region || region.end <= region.start) {
      setRegion({ start: current.start_time, end: current.end_time }, false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 拆分/合并后原句可能消失，自动落到第一句
  useEffect(() => {
    if (!localSegments.length) {
      setActiveId(null)
      return
    }
    if (activeId == null || !localSegments.some((segment) => segment.id === activeId)) {
      setActiveId(localSegments[0].id)
    }
  }, [localSegments, activeId])

  // Ctrl + Space 播放 / 暂停；空格与方向键在非输入状态下生效
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = Boolean(target?.closest('input, textarea, [contenteditable="true"]'))
      const isSpace = event.code === 'Space' || event.key === ' '
      if (event.ctrlKey && isSpace) {
        event.preventDefault()
        if (!event.repeat) timelineRef.current?.toggle()
        return
      }
      if (typing) return
      if (isSpace) {
        event.preventDefault()
        if (!event.repeat) timelineRef.current?.toggle()
        return
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        const step = event.shiftKey ? 0.1 : 1
        timelineRef.current?.seekBy(event.key === 'ArrowLeft' ? -step : step)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const ordered = useMemo(() => [...localSegments].sort((a, b) => a.seq_index - b.seq_index), [localSegments])
  const activeSegment = localSegments.find((segment) => segment.id === activeId) ?? null
  const activeIndex = activeSegment ? ordered.findIndex((segment) => segment.id === activeSegment.id) : -1
  const prevSegment = activeIndex > 0 ? ordered[activeIndex - 1] : null
  const nextSegment = activeIndex >= 0 && activeIndex < ordered.length - 1 ? ordered[activeIndex + 1] : null
  const mediaDuration = project && project.duration > 0 ? project.duration : 0
  const editedCount = localSegments.filter((segment) => segment.is_edited).length
  const snapEnabled = settings.snapEnabled !== false
  const progress = localSegments.length ? Math.round((editedCount / localSegments.length) * 100) : 0

  const changeSnap = (next: boolean) => {
    const merged = { ...settings, snapEnabled: next }
    setSettings(merged)
    void window.api.saveSettings(merged)
  }

  // 时间轴与检查器共用的时间提交：先按相邻句约束 clamp，再决定是否落库
  const commitTimes = (id: number, start: number, end: number, persist: boolean) => {
    const target = localSegments.find((segment) => segment.id === id)
    if (!target) return
    const index = ordered.findIndex((segment) => segment.id === id)
    const prev = index > 0 ? ordered[index - 1] : null
    const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : null
    const lower = prev ? prev.end_time : 0
    const upper = next ? next.start_time : mediaDuration || Number.POSITIVE_INFINITY
    if (upper - lower < MIN_SPAN) return

    const startChanged = Math.abs(start - target.start_time) > 0.0001
    const endChanged = Math.abs(end - target.end_time) > 0.0001
    const round = (value: number) => Math.round(value * 100) / 100
    let nextStart = target.start_time
    let nextEnd = target.end_time

    if (startChanged && !endChanged) {
      // 只拖左边缘：结束时间保持不动，起点不能越过终点
      nextEnd = target.end_time
      const maxStart = Math.min(nextEnd, upper) - MIN_SPAN
      if (maxStart < lower) return
      nextStart = clamp(round(start), lower, maxStart)
    } else if (!startChanged && endChanged) {
      // 只拖右边缘：开始时间保持不动
      nextStart = target.start_time
      const minEnd = Math.max(nextStart, lower) + MIN_SPAN
      if (minEnd > upper) return
      nextEnd = clamp(round(end), minEnd, upper)
    } else {
      nextStart = clamp(round(start), lower, upper - MIN_SPAN)
      nextEnd = clamp(round(end), nextStart + MIN_SPAN, upper)
      if (nextEnd - nextStart < MIN_SPAN) nextEnd = Math.min(upper, nextStart + MIN_SPAN)
      if (nextEnd - nextStart < MIN_SPAN) nextStart = Math.max(lower, nextEnd - MIN_SPAN)
    }
    if (!Number.isFinite(nextStart) || !Number.isFinite(nextEnd) || nextEnd - nextStart < MIN_SPAN - 0.0001) return

    setLocalSegments((list) => list.map((segment) => (
      segment.id === id ? { ...segment, start_time: nextStart, end_time: nextEnd } : segment
    )))

    if (region && Math.abs(region.start - target.start_time) < 0.015 && Math.abs(region.end - target.end_time) < 0.015) {
      setRegion({ start: nextStart, end: nextEnd }, persist)
    }

    if (!persist) return
    const persisted = persistedTimesRef.current.get(id)
    if (persisted && Math.abs(persisted.start - nextStart) < 0.0001 && Math.abs(persisted.end - nextEnd) < 0.0001) return
    persistedTimesRef.current.set(id, { start: nextStart, end: nextEnd })
    void window.api.updateSegmentTimes(id, nextStart, nextEnd)
      .then(() => refreshSegments())
      .catch((reason) => {
        persistedTimesRef.current.delete(id)
        setError(reason instanceof Error ? reason.message : '句子时间保存失败')
      })
  }

  const selectSegment = (id: number) => {
    const segment = localSegments.find((item) => item.id === id)
    if (!segment) return
    // 时间轴拖动会 preventDefault 阻止焦点转移，先手动失焦把检查器里的文本落库
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.closest('textarea, input')) focused.blur()
    setActiveId(id)
    setRegion({ start: segment.start_time, end: segment.end_time })
    timelineRef.current?.focusTime(segment.start_time)
  }

  const saveText = async (text: string) => {
    if (!activeSegment) return
    setError('')
    setLocalSegments((list) => list.map((segment) => (
      segment.id === activeSegment.id ? { ...segment, text, is_edited: 1 } : segment
    )))
    try {
      await window.api.updateSegment(activeSegment.id, text)
      await refreshSegments()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '字幕文本保存失败')
      await refreshSegments()
    }
  }

  const splitActive = async (cursor?: number) => {
    if (!activeSegment || busy) return
    setBusy(true)
    setError('')
    try {
      const source = activeSegment
      await window.api.splitSegment(source.id, cursor)
      await refreshSegments()
      const fresh = useAppStore.getState().segments
      const right = fresh.find((segment) => segment.seq_index === source.seq_index + 1)
      const target = right ?? fresh.find((segment) => segment.id === source.id)
      if (target) {
        setActiveId(target.id)
        setRegion({ start: target.start_time, end: target.end_time })
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '拆分句子失败')
    } finally {
      setBusy(false)
    }
  }

  const mergeActive = async () => {
    if (!activeSegment || busy) return
    setBusy(true)
    setError('')
    try {
      const source = activeSegment
      await window.api.mergeSegment(source.id)
      await refreshSegments()
      const merged = useAppStore.getState().segments.find((segment) => segment.id === source.id)
      if (merged) {
        setActiveId(merged.id)
        setRegion({ start: merged.start_time, end: merged.end_time })
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '合并句子失败')
    } finally {
      setBusy(false)
    }
  }

  const startPractice = async () => {
    if (!project) return
    const target = region && region.end > region.start
      ? region
      : activeSegment
        ? { start: activeSegment.start_time, end: activeSegment.end_time }
        : null
    if (!target) return
    try {
      await window.api.saveRegion(project.id, target.start, target.end)
    } finally {
      setView('practice')
    }
  }

  if (!project) return null

  return (
    <div className="h-full overflow-hidden p-5">
      <div
        className="mx-auto grid h-full min-h-0 max-w-[1480px] gap-4"
        style={{
          gridTemplateColumns: 'clamp(200px, 17vw, 236px) minmax(0, 1fr) 336px',
          // 小窗口下压缩顶部预览/属性区，保证时间轴的最小可用高度（含应用标题栏 40px）
          gridTemplateRows: `clamp(${ROW1_MIN}px, 44vh, ${ROW1_MAX}px) minmax(0, 1fr)`,
        }}
      >
        <aside className="panel col-start-1 row-start-1 flex min-h-0 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center gap-1.5 border-b border-[#eceef3] px-2.5 py-2">
            <button className="icon-btn -ml-1 h-8 w-8" onClick={goLibrary} title="返回练习库"><ArrowLeft size={17} /></button>
            <span className="text-[10px] font-medium text-muted">返回练习库</span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
            <span className="rounded-md bg-[#eef8f3] px-2 py-0.5 text-[10px] font-medium text-[#3d8b6c]">字幕校对</span>
            <h1 className="mt-2 break-words text-[15px] font-bold leading-6">{project.title}</h1>
            <p className="mt-1 text-[10px] text-muted">时长 {formatTime(mediaDuration, true)} · {localSegments.length} 句</p>

            <div className="mt-4">
              <div className="flex items-center justify-between text-[10px] text-muted">
                <span className="flex items-center gap-1"><CheckCircle2 size={11} className="text-mint" />已校对</span>
                <span className="font-mono">{editedCount} / {localSegments.length}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#eef0f5]">
                <div className="h-full rounded-full bg-mint transition-all" style={{ width: `${progress}%` }} />
              </div>
              <p className="mt-1.5 text-[10px] text-muted">所有更改已保存在本地</p>
            </div>

            <div className="mt-4 rounded-lg bg-[#f7f8fb] p-2.5">
              <p className="text-[10px] font-semibold text-muted">快捷键</p>
              <ul className="mt-1.5 space-y-1 text-[10px] leading-4 text-[#5a6478]">
                <li>Space 播放 / 暂停</li>
                <li>← → 前后 1 秒，加 Shift 0.1 秒</li>
                <li>Shift + 拖动标尺 框选练习区间</li>
                <li>Ctrl + 滚轮 缩放时间轴</li>
                <li>双击字幕块 试听此句</li>
              </ul>
            </div>
          </div>

          <div className="shrink-0 border-t border-[#eceef3] p-3">
            <button className="btn-accent w-full" disabled={!segments.length || !region} onClick={() => void startPractice()}>
              确认并开始练习<ChevronRight size={17} />
            </button>
          </div>
        </aside>

        <SubtitleTimeline
          ref={timelineRef}
          project={project}
          segments={localSegments}
          activeId={activeId}
          region={region}
          playbackRate={playbackRate}
          onPlaybackRateChange={setPlaybackRate}
          snapEnabled={snapEnabled}
          onSnapEnabledChange={changeSnap}
          onActivate={selectSegment}
          onRegionChange={(next, persist) => setRegion(next, persist)}
          onTimesChange={commitTimes}
        />

        <aside className="panel col-start-3 row-start-1 flex min-h-0 flex-col overflow-hidden">
          <SegmentInspector
            segment={activeSegment}
            index={activeIndex}
            total={ordered.length}
            duration={mediaDuration}
            gapPrev={activeSegment && prevSegment ? activeSegment.start_time - prevSegment.end_time : null}
            gapNext={activeSegment && nextSegment ? nextSegment.start_time - activeSegment.end_time : null}
            busy={busy}
            error={error}
            onSaveText={saveText}
            onTimesChange={(start, end, persist) => {
              if (activeSegment) commitTimes(activeSegment.id, start, end, persist)
            }}
            onPlay={() => {
              if (activeSegment) timelineRef.current?.playSpan(activeSegment.start_time, activeSegment.end_time)
            }}
            onSplit={(cursor) => void splitActive(cursor)}
            onMerge={() => void mergeActive()}
            onUseRegion={() => {
              if (activeSegment) setRegion({ start: activeSegment.start_time, end: activeSegment.end_time })
            }}
            onPrev={() => { if (prevSegment) selectSegment(prevSegment.id) }}
            onNext={() => { if (nextSegment) selectSegment(nextSegment.id) }}
          />
        </aside>
      </div>
    </div>
  )
}

interface InspectorProps {
  segment: Segment | null
  index: number
  total: number
  duration: number
  gapPrev: number | null
  gapNext: number | null
  busy: boolean
  error: string
  onSaveText: (text: string) => Promise<void>
  onTimesChange: (start: number, end: number, persist: boolean) => void
  onPlay: () => void
  onSplit: (cursor?: number) => void
  onMerge: () => void
  onUseRegion: () => void
  onPrev: () => void
  onNext: () => void
}

function SegmentInspector({
  segment, index, total, duration, gapPrev, gapNext, busy, error,
  onSaveText, onTimesChange, onPlay, onSplit, onMerge, onUseRegion, onPrev, onNext,
}: InspectorProps) {
  const [text, setText] = useState(segment?.text ?? '')
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setText(segment?.text ?? '')
  }, [segment?.id, segment?.text])

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [text])

  const save = async () => {
    if (!segment) return
    const next = text.trim()
    if (!next || next === segment.text) {
      setText(segment.text)
      return
    }
    setSaving(true)
    try {
      await onSaveText(next)
    } finally {
      setSaving(false)
    }
  }

  if (!segment) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <ListChecks size={24} className="text-[#b4bac7]" />
        <p className="mt-3 text-xs font-medium text-[#616b7f]">点击上方字幕块开始校对</p>
        <p className="mt-1.5 text-[11px] leading-5 text-muted">拖动块边缘调整音频范围，双击块试听</p>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-[#eceef3] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ListChecks size={16} className="text-accent" />
            <h2 className="truncate text-sm font-bold">第 {index + 1} <span className="text-[11px] font-normal text-muted">/ {total} 句</span></h2>
          </div>
          <div className="flex items-center overflow-hidden rounded-lg border border-[#e2e5ed] bg-white">
            <button type="button" disabled={index <= 0} onClick={(event) => { event.currentTarget.blur(); onPrev() }} className="flex h-6 w-6 items-center justify-center text-muted transition hover:bg-[#f2f4f9] hover:text-ink disabled:cursor-not-allowed disabled:opacity-30" title="上一句"><ChevronLeft size={14} /></button>
            <span className="h-3 w-px bg-[#e9ebf1]" />
            <button type="button" disabled={index >= total - 1} onClick={(event) => { event.currentTarget.blur(); onNext() }} className="flex h-6 w-6 items-center justify-center text-muted transition hover:bg-[#f2f4f9] hover:text-ink disabled:cursor-not-allowed disabled:opacity-30" title="下一句"><ChevronRight size={14} /></button>
          </div>
        </div>
        <p className="mt-1 font-mono text-[10px] text-muted">{formatTimePrecise(segment.start_time)} — {formatTimePrecise(segment.end_time)}</p>
      </header>

      {error && <div className="bg-red-50 px-4 py-2 text-[11px] text-red-600">{error}</div>}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="rounded-xl border border-[#e7eaf2] bg-[#fbfcff] p-1">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onBlur={() => void save()}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault()
                void save()
              }
            }}
            rows={3}
            className="block w-full resize-none overflow-hidden rounded-lg bg-transparent px-2 py-1.5 text-[13px] leading-6 text-[#303b52] outline-none focus:bg-white focus:ring-1 focus:ring-accent"
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-muted">
          <span>
            {saving
              ? <span className="flex items-center gap-1 text-accent"><Loader2 size={11} className="animate-spin" />保存中</span>
              : segment.is_edited ? <span className="text-[#4a9a79]">已校对</span> : 'AI 识别原文'}
          </span>
          <span>Ctrl + Enter 保存</span>
        </div>

        <div className="mt-4 rounded-xl bg-[#f7f8fb] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold text-muted">时间范围</span>
            <span className="font-mono text-[10px] text-[#5a6478]">时长 {(segment.end_time - segment.start_time).toFixed(2)}s</span>
          </div>
          <div className="mt-2 space-y-1">
            <TimeField
              label="开始时间"
              value={segment.start_time}
              min={0}
              max={Math.max(0, segment.end_time - MIN_SPAN)}
              onChange={(value, persist) => onTimesChange(value, segment.end_time, persist)}
            />
            <TimeField
              label="结束时间"
              value={segment.end_time}
              min={segment.start_time + MIN_SPAN}
              max={Math.max(segment.start_time + MIN_SPAN, duration || segment.end_time)}
              onChange={(value, persist) => onTimesChange(segment.start_time, value, persist)}
            />
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-muted">
            <span>上一句间隔 {gapPrev === null ? '—' : `${gapPrev.toFixed(2)}s`}</span>
            <span>下一句间隔 {gapNext === null ? '—' : `${gapNext.toFixed(2)}s`}</span>
          </div>
          <p className="mt-2 text-[10px] leading-4 text-muted">按住时间左右拖动微调，双击输入数字</p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" className="btn-secondary px-2 py-2 text-xs" onClick={(event) => { event.currentTarget.blur(); onPlay() }}><Play size={13} />试听此句</button>
          <button type="button" className="btn-secondary px-2 py-2 text-xs" onClick={(event) => { event.currentTarget.blur(); onUseRegion() }}><Target size={13} />设为练习区间</button>
          <button type="button" className="btn-secondary px-2 py-2 text-xs" disabled={busy} onClick={(event) => { event.currentTarget.blur(); onSplit(textareaRef.current?.selectionStart) }}><Scissors size={13} />光标处拆分</button>
          <button type="button" className="btn-secondary px-2 py-2 text-xs" disabled={busy || index >= total - 1} onClick={(event) => { event.currentTarget.blur(); onMerge() }}><Combine size={13} />合并下一句</button>
        </div>
      </div>
    </div>
  )
}

interface TimeFieldProps {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number, persist: boolean) => void
}

function TimeField({ label, value, min, max, onChange }: TimeFieldProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const dragRef = useRef<{ clientX: number; origin: number; latest: number; moved: boolean } | null>(null)
  const justDraggedAt = useRef(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  const normalize = (next: number) => Math.round(clamp(next, min, max) * 100) / 100

  const startDrag = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (editing || event.button !== 0) return
    event.preventDefault()
    document.body.style.userSelect = 'none'
    dragRef.current = { clientX: event.clientX, origin: value, latest: value, moved: false }

    const onMove = (moveEvent: MouseEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const delta = moveEvent.clientX - drag.clientX
      if (Math.abs(delta) > 1) drag.moved = true
      if (!drag.moved) return
      // 1 像素约 0.02 秒，便于逐帧微调
      drag.latest = normalize(drag.origin + delta * 0.02)
      onChange(drag.latest, false)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.userSelect = ''
      const drag = dragRef.current
      dragRef.current = null
      if (drag?.moved) {
        justDraggedAt.current = Date.now()
        onChange(drag.latest, true)
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const openEditor = () => {
    if (Date.now() - justDraggedAt.current < 300) return
    setDraft(value.toFixed(2))
    setEditing(true)
  }

  const commit = () => {
    const parsed = parseTimeInput(draft)
    if (parsed !== null) onChange(normalize(parsed), true)
    setEditing(false)
  }

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[10px] text-muted">{label}</span>
      {editing ? (
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
            else if (event.key === 'Escape') setEditing(false)
          }}
          className="w-[104px] rounded-md border border-accent bg-white px-2 py-1 text-right font-mono text-sm font-semibold text-ink outline-none"
          title="输入秒数（12.34）或 分:秒（01:12.34）"
        />
      ) : (
        <button
          type="button"
          onMouseDown={startDrag}
          onDoubleClick={openEditor}
          title="按住左右拖动微调，双击输入数字"
          className="-mr-1 cursor-ew-resize select-none rounded-md px-1.5 py-1 font-mono text-sm font-semibold text-ink transition hover:bg-white hover:text-accent hover:ring-1 hover:ring-[#d9ddea]"
        >
          {formatTimePrecise(value)}
        </button>
      )}
    </div>
  )
}
