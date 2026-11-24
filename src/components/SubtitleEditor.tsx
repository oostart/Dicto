import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ArrowLeft, Check, CheckCircle2, ChevronRight, Combine, Edit3, ListChecks, Loader2, Play, Scissors, Sparkles } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import WaveformPlayer, { type WaveformPlayerHandle } from './WaveformPlayer'
import type { Region, Segment } from '../types'
import { clamp, formatTime, parseTimeInput } from '../utils/format'

export default function SubtitleEditor() {
  const { currentProject: project, segments, region, setRegion, setView, goLibrary, refreshSegments, settings } = useAppStore()
  const playerRef = useRef<WaveformPlayerHandle>(null)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [playbackRate, setPlaybackRate] = useState(settings.playbackRate)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [activeId, setActiveId] = useState<number | null>(() => {
    if (!segments.length) return null
    if (!region) return segments[0].id
    return [...segments].filter((segment) => segment.start_time <= region.start + 0.02).at(-1)?.id ?? segments[0].id
  })

  // 进入校对页时，把练习区间对齐到「当前段落」的完整时间段：左右两边始终是同一份数据
  useEffect(() => {
    const segment = segments.find((item) => item.id === activeId) ?? segments[0]
    if (!segment) return
    if (segment.id !== activeId) setActiveId(segment.id)
    if (!region || Math.abs(region.start - segment.start_time) > 0.01 || Math.abs(region.end - segment.end_time) > 0.01) {
      setRegion({ start: segment.start_time, end: segment.end_time })
    }
    // 只在进入页面时对齐一次，后续由用户操作驱动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ctrl + Space 播放 / 暂停，与练习页保持一致
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isSpace = event.code === 'Space' || event.key === ' '
      if (!event.ctrlKey || !isSpace) return
      event.preventDefault()
      if (!event.repeat) playerRef.current?.toggle()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const selectedSegments = useMemo(() => segments.filter((segment) => selectedIds.includes(segment.id)).sort((a, b) => a.seq_index - b.seq_index), [segments, selectedIds])
  const editedCount = segments.filter((segment) => segment.is_edited).length
  if (!project) return null

  const selectionRange = selectedSegments.length
    ? { start: selectedSegments[0].start_time, end: selectedSegments[selectedSegments.length - 1].end_time }
    : null
  const range = region && region.end > region.start ? region : selectionRange
  const mediaDuration = project.duration > 0 ? project.duration : range?.end ?? 0
  // 当前练习区间实际覆盖到的句子（只统计有交集的部分，区间边界略有误差也算）
  const rangeSegments = range
    ? segments.filter((segment) => segment.end_time > range.start + 0.01 && segment.start_time < range.end - 0.01)
    : []

  const selectSegment = (segment: Segment, play = false) => {
    setActiveId(segment.id)
    setRegion({ start: segment.start_time, end: segment.end_time })
    playerRef.current?.focusRange(segment.start_time, segment.end_time)
    if (play) playerRef.current?.playRange(segment.start_time, segment.end_time)
  }

  // 区间确认变化后直接写回「当前段落」的开始/结束时间，左右两边保持同一份数据
  const commitRegion = (next: Region, persist = true) => {
    const start = Math.max(0, next.start)
    const end = Math.max(next.end, start + 0.05)
    setRegion({ start, end }, persist)
    if (!persist || !activeId) return
    void window.api.updateSegmentTimes(activeId, start, end).then(() => refreshSegments())
  }

  const toggleSelected = (segment: Segment) => {
    setSelectedIds((current) => {
      if (current.includes(segment.id)) {
        const remaining = current.filter((id) => id !== segment.id)
        const indexes = remaining.map((id) => segments.find((item) => item.id === id)?.seq_index ?? -1).sort((a, b) => a - b)
        const contiguous = indexes.every((value, index) => index === 0 || value === indexes[index - 1] + 1)
        return contiguous ? remaining : remaining.filter((id) => (segments.find((item) => item.id === id)?.seq_index ?? 0) < segment.seq_index)
      }
      if (!current.length) return [segment.id]
      const selected = segments.filter((item) => current.includes(item.id))
      const min = Math.min(...selected.map((item) => item.seq_index))
      const max = Math.max(...selected.map((item) => item.seq_index))
      if (segment.seq_index === min - 1 || segment.seq_index === max + 1) return [...current, segment.id]
      return [segment.id]
    })
  }

  const applySelection = () => {
    if (!selectedSegments.length) return
    setActiveId(selectedSegments[0].id)
    setRegion({ start: selectedSegments[0].start_time, end: selectedSegments[selectedSegments.length - 1].end_time })
  }

  const startPractice = async () => {
    const next = selectedSegments.length
      ? { start: selectedSegments[0].start_time, end: selectedSegments[selectedSegments.length - 1].end_time }
      : region
    if (selectedSegments.length) applySelection()
    // 进入练习前再落库一次，确保右侧时间框的最后一次调整一定被保存
    try {
      if (next) await window.api.saveRegion(project.id, next.start, next.end)
    } finally {
      setView('practice')
    }
  }

  const mutateSegments = async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await action()
      await refreshSegments()
      setSelectedIds([])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '字幕更新失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[72px] shrink-0 items-center justify-between border-b border-[#e5e8ef] bg-white px-7">
        <div className="flex min-w-0 items-center gap-4">
          <button className="icon-btn -ml-2" onClick={goLibrary}><ArrowLeft size={19} /></button>
          <div className="h-7 w-px bg-[#e6e8ee]" />
          <div className="min-w-0"><div className="flex items-center gap-2"><h1 className="truncate text-[15px] font-bold">{project.title}</h1><span className="rounded-md bg-[#eef8f3] px-2 py-0.5 text-[10px] font-medium text-[#3d8b6c]">字幕校对</span></div><p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted"><CheckCircle2 size={12} className="text-mint" />所有更改已保存在本地</p></div>
        </div>
        <button className="btn-accent" disabled={!segments.length || !region} onClick={startPractice}>确认并开始练习<ChevronRight size={17} /></button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1320px] p-6">
          <WaveformPlayer
            ref={playerRef}
            project={project}
            region={region}
            onRegionChange={(next) => commitRegion(next)}
            playbackRate={playbackRate}
            onPlaybackRateChange={setPlaybackRate}
            loop={false}
          />

          <div className="mt-5 grid min-h-[480px] grid-cols-[minmax(0,1fr)_264px] gap-5">
            <section className="panel min-w-0 overflow-hidden">
              <header className="flex h-14 items-center justify-between border-b border-[#eceef3] px-5">
                <div className="flex items-center gap-2"><ListChecks size={17} className="text-accent" /><h2 className="text-sm font-bold">逐句校对</h2><span className="text-[11px] font-normal text-muted">{segments.length} 句</span></div>
                <div className="flex items-center gap-1.5 text-[11px] text-muted"><Edit3 size={13} />点击文本直接修改</div>
              </header>
              {error && <div className="bg-red-50 px-5 py-2 text-xs text-red-600">{error}</div>}
              <div className="max-h-[560px] divide-y divide-[#f0f1f4] overflow-y-auto">
                {segments.map((segment) => (
                  <SubtitleRow
                    key={segment.id}
                    segment={segment}
                    active={activeId === segment.id}
                    selected={selectedIds.includes(segment.id)}
                    disabled={busy}
                    onSelect={() => selectSegment(segment)}
                    onPlay={() => selectSegment(segment, true)}
                    onToggle={() => toggleSelected(segment)}
                    onSave={async (text) => { await window.api.updateSegment(segment.id, text); await refreshSegments() }}
                    onSplit={async (cursor) => mutateSegments(() => window.api.splitSegment(segment.id, cursor))}
                    onMerge={async () => mutateSegments(() => window.api.mergeSegment(segment.id))}
                  />
                ))}
              </div>
            </section>

            <aside className="space-y-4">
              <section className="panel p-5">
                <div className="flex items-center justify-between"><h3 className="text-sm font-bold">练习区间</h3><span className="rounded-md bg-[#f0f2ff] px-2 py-1 text-[10px] font-bold text-accent">{range ? `${rangeSegments.length} 句` : '— 句'}</span></div>
                {range ? <>
                  <div className="mt-4 space-y-1 rounded-xl bg-[#f7f8fb] p-3">
                    <TimeField
                      label="开始时间"
                      value={range.start}
                      min={0}
                      max={Math.max(0, range.end - 0.1)}
                      onChange={(value, persist) => commitRegion({ start: value, end: range.end }, persist)}
                    />
                    <TimeField
                      label="结束时间"
                      value={range.end}
                      min={range.start + 0.1}
                      max={Math.max(range.end, mediaDuration)}
                      onChange={(value, persist) => commitRegion({ start: range.start, end: value }, persist)}
                    />
                  </div>
                  <p className="mt-2 text-[10px] leading-4 text-muted">按住时间左右拖动微调，双击可输入数字</p>
                  {selectedSegments.length > 0 && <button className="btn-secondary mt-3 w-full text-xs" onClick={applySelection}>设为当前练习区间</button>}
                </> : <div className="mt-4 rounded-xl border border-dashed border-[#dfe3eb] px-4 py-6 text-center"><ListChecks size={22} className="mx-auto text-[#b1b8c6]" /><p className="mt-3 text-xs font-medium text-[#616b7f]">勾选连续句子</p><p className="mt-1.5 text-[11px] leading-5 text-muted">自动合并为一段循环练习区间</p></div>}
                {range && <div className="mt-4 border-t border-[#eef0f4] pt-4 text-[11px] text-muted"><div className="flex justify-between"><span>当前区间</span><span className="font-mono text-ink">{formatTime(range.end - range.start)}</span></div></div>}
              </section>

              <section className="panel p-5">
                <div className="flex items-center gap-2"><Sparkles size={16} className="text-accent" /><h3 className="text-sm font-bold">校对概况</h3></div>
                <div className="mt-4 grid grid-cols-2 gap-3"><div className="rounded-xl bg-[#f7f8fb] p-3"><p className="text-lg font-bold">{segments.length}</p><p className="mt-1 text-[10px] text-muted">全部句子</p></div><div className="rounded-xl bg-[#f7f8fb] p-3"><p className="text-lg font-bold">{editedCount}</p><p className="mt-1 text-[10px] text-muted">手动修正</p></div></div>
                <div className="mt-4 text-[11px] leading-5 text-muted"><p>· 点击时间可单句循环试听</p><p className="mt-1">· 拆分与合并会自动重排时间轴</p><p className="mt-1">· 修改后点击其他位置即可保存</p></div>
              </section>
            </aside>
          </div>
        </div>
      </div>
    </div>
  )
}

interface RowProps {
  segment: Segment
  active: boolean
  selected: boolean
  disabled: boolean
  onSelect: () => void
  onPlay: () => void
  onToggle: () => void
  onSave: (text: string) => Promise<void>
  onSplit: (cursor?: number) => Promise<void>
  onMerge: () => Promise<void>
}

function SubtitleRow({ segment, active, selected, disabled, onSelect, onPlay, onToggle, onSave, onSplit, onMerge }: RowProps) {
  const [text, setText] = useState(segment.text)
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => setText(segment.text), [segment.text])
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`
    }
  }, [text])

  const save = async () => {
    const next = text.trim()
    if (!next || next === segment.text) { setText(segment.text); return }
    setSaving(true)
    try { await onSave(next) } finally { setSaving(false) }
  }

  return (
    <div onClick={onSelect} className={`group relative flex cursor-pointer gap-3 px-4 py-4 transition ${active ? 'bg-[#f6f7ff]' : selected ? 'bg-[#fafaff]' : 'hover:bg-[#fafbfc]'}`}>
      {active && <div className="absolute inset-y-0 left-0 w-0.5 bg-accent" />}
      <button onClick={(event) => { event.stopPropagation(); onToggle() }} className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${selected ? 'border-accent bg-accent text-white' : 'border-[#d6dbe5] bg-white hover:border-accent'}`}>{selected && <Check size={11} strokeWidth={3} />}</button>
      <button onClick={(event) => { event.stopPropagation(); onPlay() }} className="w-[78px] shrink-0 text-left" title="循环试听此句"><span className={`flex items-center gap-1 font-mono text-[10px] ${active ? 'font-bold text-accent' : 'text-muted group-hover:text-accent'}`}><Play size={10} fill={active ? 'currentColor' : 'none'} />{formatTime(segment.start_time, true)}</span><span className="mt-1 block font-mono text-[9px] text-[#b0b6c2]">{formatTime(segment.end_time, true)}</span></button>
      <div className="min-w-0 flex-1">
        <textarea ref={textareaRef} value={text} onChange={(event) => setText(event.target.value)} onBlur={() => void save()} rows={1} className="block w-full resize-none overflow-hidden rounded-md bg-transparent px-1 py-0.5 text-[13px] leading-6 text-[#303b52] focus:bg-white focus:ring-1 focus:ring-accent" />
        <div className="mt-1 flex h-5 items-center gap-2 px-1 text-[10px] text-muted">{saving ? <span className="flex items-center gap-1 text-accent"><Loader2 size={11} className="animate-spin" />保存中</span> : segment.is_edited ? <span className="text-[#4a9a79]">已校对</span> : <span className="opacity-0 transition group-hover:opacity-100">AI 识别原文</span>}</div>
      </div>
      <div className="flex shrink-0 items-start gap-0.5 opacity-0 transition group-hover:opacity-100">
        <button disabled={disabled} className="icon-btn h-7 w-7" title="在光标处拆分句子" onClick={(event) => { event.stopPropagation(); void onSplit(textareaRef.current?.selectionStart) }}><Scissors size={13} /></button>
        <button disabled={disabled} className="icon-btn h-7 w-7" title="与下一句合并" onClick={(event) => { event.stopPropagation(); void onMerge() }}><Combine size={14} /></button>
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

  // 统一取到 0.1 秒，避免拖动产生 3.8500000001 这类脏数据
  const normalize = (next: number) => Math.round(clamp(next, min, max) * 10) / 10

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
      // 1 像素约 0.05 秒，横向拖动即可精细微调
      drag.latest = normalize(drag.origin + delta * 0.05)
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
    setDraft(value.toFixed(1))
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
          className="w-[92px] rounded-md border border-accent bg-white px-2 py-1 text-right font-mono text-sm font-semibold text-ink outline-none"
          title="输入秒数（12.5）或 分:秒（01:12.5）"
        />
      ) : (
        <button
          type="button"
          onMouseDown={startDrag}
          onDoubleClick={openEditor}
          title="按住左右拖动微调，双击输入数字"
          className="-mr-1 cursor-ew-resize select-none rounded-md px-1.5 py-1 font-mono text-sm font-semibold text-ink transition hover:bg-white hover:text-accent hover:ring-1 hover:ring-[#d9ddea]"
        >
          {formatTime(value, true)}
        </button>
      )}
    </div>
  )
}
