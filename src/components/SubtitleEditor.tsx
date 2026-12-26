import { useImperativeHandle, type Ref, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { Undo2, ChevronLeft, ChevronRight, Combine, Keyboard, ListChecks, Scissors, Search } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import SubtitleTimeline, { type SubtitleTimelineHandle } from './SubtitleTimeline'
import type { Segment, ShortcutAction } from '../types'
import { clamp, formatTime, formatTimePrecise, parseTimeInput } from '../utils/format'
import { formatShortcut, isModifierOnlyShortcut, matchesShortcut } from '../utils/shortcuts'

const MIN_SPAN = 0.1
const EDITOR_ACTIONS = ['editorPlayPause', 'editorReplay', 'editorSeekBackward', 'editorSeekForward', 'editorSeekBackwardFine', 'editorSeekForwardFine', 'editorUndo'] as const

export default function SubtitleEditor({ startRef }: { startRef: Ref<() => void> }) {
  const { currentProject: project, segments, region, setRegion, setView, refreshSegments, settings, setSettings } = useAppStore()
  const t = useT()
  const timelineRef = useRef<SubtitleTimelineHandle>(null)
  const undoLastRef = useRef<() => Promise<void>>(async () => {})
  const pendingModifierRef = useRef<{ action: ShortcutAction; code: string; used: boolean } | null>(null)
  // 键盘 Tab 重播时需要读取当前选中句，避免把监听器绑到会频繁变化的状态上
  const activeSegmentRef = useRef<Segment | null>(null)
  const persistedTimesRef = useRef<Map<number, { start: number; end: number }>>(new Map())
  const [localSegments, setLocalSegments] = useState<Segment[]>(segments)
  const [activeId, setActiveId] = useState<number | null>(() => {
    if (!segments.length) return null
    if (!region || region.end <= region.start) return segments[0].id
    return segments.filter((segment) => segment.start_time <= region.start + 0.02).at(-1)?.id ?? segments[0].id
  })
  const [playbackRate, setPlaybackRate] = useState(settings.playbackRate)
  useEffect(() => setPlaybackRate(settings.playbackRate), [settings.playbackRate])
  const [find, setFind] = useState('')
  const [help, setHelp] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)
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

  // 播放等快捷键只在非输入状态下生效；撤回在文本框内外统一走应用历史
  useEffect(() => {
    const shortcuts = settings.shortcuts
    const runShortcut = (action: ShortcutAction) => {
      if (action === 'editorPlayPause') timelineRef.current?.toggle()
      else if (action === 'editorReplay') {
        const segment = activeSegmentRef.current
        if (segment) timelineRef.current?.playSpan(segment.start_time, segment.end_time)
      } else if (action === 'editorSeekBackward') timelineRef.current?.seekBy(-1)
      else if (action === 'editorSeekForward') timelineRef.current?.seekBy(1)
      else if (action === 'editorSeekBackwardFine') timelineRef.current?.seekBy(-0.1)
      else if (action === 'editorSeekForwardFine') timelineRef.current?.seekBy(0.1)
      else if (action === 'editorUndo') void undoLastRef.current()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyF' &&
          !EDITOR_ACTIONS.some(item => matchesShortcut(event, shortcuts[item]))) {
        event.preventDefault()
        setHelp(false)
        requestAnimationFrame(() => searchRef.current?.select())
        return
      }
      if (event.target === searchRef.current) return
      const pending = pendingModifierRef.current
      if (pending) {
        if (pending.code === event.code) {
          event.preventDefault()
          return
        }
        pending.used = true
      }
      const target = event.target as HTMLElement | null
      const typing = Boolean(target?.closest('input, textarea, [contenteditable="true"]'))
      const action = EDITOR_ACTIONS.find((item) => matchesShortcut(event, shortcuts[item]))
      if (!action || (typing && action !== 'editorUndo')) return
      event.preventDefault()
      if (isModifierOnlyShortcut(shortcuts[action])) {
        if (!event.repeat) pendingModifierRef.current = { action, code: event.code, used: false }
        return
      }
      if ((action === 'editorPlayPause' || action === 'editorUndo') && event.repeat) return
      runShortcut(action)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) { pendingModifierRef.current = null; return }
      const pending = pendingModifierRef.current
      if (!pending || pending.code !== event.code) return
      pendingModifierRef.current = null
      event.preventDefault()
      if (!pending.used) runShortcut(pending.action)
    }
    const clearPending = () => { pendingModifierRef.current = null }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', clearPending)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', clearPending)
      clearPending()
    }
  }, [settings.shortcuts])

  const ordered = useMemo(() => [...localSegments].sort((a, b) => a.seq_index - b.seq_index), [localSegments])
  const matches = useMemo(() => {
    const needle = find.trim().toLowerCase()
    return needle ? ordered.filter(item => item.text.toLowerCase().includes(needle)) : ordered
  }, [find, ordered])
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeId, help, find])

  const activeSegment = localSegments.find((segment) => segment.id === activeId) ?? null
  activeSegmentRef.current = activeSegment
  const activeIndex = activeSegment ? ordered.findIndex((segment) => segment.id === activeSegment.id) : -1
  const prevSegment = activeIndex > 0 ? ordered[activeIndex - 1] : null
  const nextSegment = activeIndex >= 0 && activeIndex < ordered.length - 1 ? ordered[activeIndex + 1] : null
  const mediaDuration = project && project.duration > 0 ? project.duration : 0
  const snapEnabled = settings.snapEnabled !== false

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

    // 调整字幕块时间时自动暂停播放
    timelineRef.current?.pause()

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
        setError(reason instanceof Error ? reason.message : t('editor.timeSaveFailed'))
      })
  }

  const selectSegment = (id: number, options?: { focus?: boolean }) => {
    const segment = localSegments.find((item) => item.id === id)
    if (!segment) return
    // 时间轴拖动会 preventDefault 阻止焦点转移，先手动失焦把检查器里的文本落库
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.closest('textarea, input')) focused.blur()
    setActiveId(id)
    setRegion({ start: segment.start_time, end: segment.end_time })
    // 拖动字幕块时只选中，不移动播放头、不滚动视口
    if (options?.focus !== false) timelineRef.current?.focusTime(segment.start_time)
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
      setError(reason instanceof Error ? reason.message : t('editor.textSaveFailed'))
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
      setError(reason instanceof Error ? reason.message : t('editor.splitFailed'))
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
      setError(reason instanceof Error ? reason.message : t('editor.mergeFailed'))
    } finally {
      setBusy(false)
    }
  }

  const undoLast = async () => {
    if (!project || busy) return
    setBusy(true)
    setError('')
    try {
      const restoredId = await window.api.undoLastEdit(project.id)
      if (restoredId === null) return
      await refreshSegments()
      const restored = useAppStore.getState().segments.find((segment) => segment.id === restoredId)
      if (restored) {
        setActiveId(restored.id)
        setRegion({ start: restored.start_time, end: restored.end_time })
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('editor.undoFailed'))
    } finally {
      setBusy(false)
    }
  }
  undoLastRef.current = undoLast

  const startPractice = async () => {
    if (!project || busy) return
    const target = region && region.end > region.start
      ? region
      : activeSegment
        ? { start: activeSegment.start_time, end: activeSegment.end_time }
        : null
    if (!target) return
    try {
      await window.api.saveRegion(project.id, target.start, target.end)
      if (useAppStore.getState().view === 'editor') setView('practice')
    } catch (reason) {
      setError(String(reason))
    }
  }
  useImperativeHandle(startRef, () => startPractice)

  if (!project) return null

  return (
    <div className="flex h-full flex-col">
      <div className="rail border-b border-line px-6">
        <h1 title={project.title}>{project.title}</h1>
        <span className="whitespace-nowrap font-mono text-xs text-muted">{formatTime(mediaDuration)}</span>
        <div className="flex-1" />
        <button className="icon-btn" disabled={busy} title={t('editor.shortcutUndo', { keys: formatShortcut(settings.shortcuts.editorUndo) })} onClick={() => void undoLast()}><Undo2 size={17} /></button>
        <button aria-pressed={help} title={t('editor.shortcuts')} className="icon-btn" onClick={() => setHelp(!help)}><Keyboard size={18} /></button>
        <button className="btn-accent" disabled={busy || !segments.length || !region} onClick={() => void startPractice()}>
          {t('studio.start')}<ChevronRight size={16} />
        </button>
      </div>
      <div className="editor-layout">
        <aside className="transcript flex min-h-0 flex-col overflow-hidden border-r border-line bg-sheet py-3">
          {help ? <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
              <p className="text-xs font-semibold text-muted">{t('editor.shortcuts')}</p>
              <ul className="mt-1.5 space-y-1 text-xs leading-4 text-muted">
                <li>{t('editor.shortcutPlayPause', { keys: formatShortcut(settings.shortcuts.editorPlayPause) })}</li>
                <li>{t('editor.shortcutReplay', { keys: formatShortcut(settings.shortcuts.editorReplay) })}</li>
                <li>{t('editor.shortcutSeek', { backward: formatShortcut(settings.shortcuts.editorSeekBackward), forward: formatShortcut(settings.shortcuts.editorSeekForward) })}</li>
                <li>{t('editor.shortcutSeekFine', { backward: formatShortcut(settings.shortcuts.editorSeekBackwardFine), forward: formatShortcut(settings.shortcuts.editorSeekForwardFine) })}</li>
                <li>{t('editor.shortcutUndo', { keys: formatShortcut(settings.shortcuts.editorUndo) })}</li>
                <li>{t('editor.shortcutShiftDrag')}</li>
                <li>{t('editor.shortcutCtrlWheel')}</li>
                <li>{t('editor.shortcutDoubleClick')}</li>
              </ul>
          </div> : <>
            <div className="relative mx-3 mb-2 mt-1 flex items-center">
              <Search size={13} className="absolute left-2 text-muted" />
              <input ref={searchRef} type="search" className="field min-w-0 flex-1 bg-canvas pl-7" placeholder={t('studio.find')} aria-label={t('studio.find')} value={find} onChange={event => setFind(event.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Escape') { setFind(''); e.currentTarget.blur() }
                  if (e.key === 'Enter' && matches.length) {
                    const index = matches.findIndex(item => item.id === activeId)
                    selectSegment(matches[(index + 1) % matches.length].id)
                  }
                }} />
              {find && <span className="ml-2 text-xs text-muted">{t('studio.matches', { count: matches.length })}</span>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2">
              {!matches.length && <p className="p-3 text-center text-xs text-muted">{t('studio.none')}</p>}
              {matches.map(item => (
                <button key={item.id} ref={item.id === activeId ? selectedRef : null} aria-current={item.id === activeId}
                  className="flex w-full items-baseline gap-2 rounded-lg px-3 py-3 text-left text-[13px] hover:bg-canvas aria-[current=true]:bg-soft aria-[current=true]:text-accent"
                  onClick={() => selectSegment(item.id)} title={item.text}>
                  <span className="shrink-0 font-mono text-xs opacity-70">{formatTime(item.start_time)}</span>
                  <span className="line-clamp-2 break-words">{item.text}</span>
                </button>
              ))}
            </div>
          </>}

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

        <aside className="inspector">
          <SegmentInspector
            segment={activeSegment}
            index={activeIndex}
            total={ordered.length}
            duration={mediaDuration}
            busy={busy}
            error={error}
            onSaveText={saveText}
            onTimesChange={(start, end, persist) => {
              if (activeSegment) commitTimes(activeSegment.id, start, end, persist)
            }}
            onSplit={(cursor) => void splitActive(cursor)}
            onMerge={() => void mergeActive()}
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
  busy: boolean
  error: string
  onSaveText: (text: string) => Promise<void>
  onTimesChange: (start: number, end: number, persist: boolean) => void
  onSplit: (cursor?: number) => void
  onMerge: () => void
  onPrev: () => void
  onNext: () => void
}

function SegmentInspector({
  segment, index, total, duration, busy, error,
  onSaveText, onTimesChange, onSplit, onMerge, onPrev, onNext,
}: InspectorProps) {
  const [text, setText] = useState(segment?.text ?? '')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const t = useT()

  useEffect(() => {
    setText(segment?.text ?? '')
  }, [segment?.id, segment?.text])

  const save = async () => {
    if (!segment) return
    const next = text.trim()
    if (!next || next === segment.text) {
      setText(segment.text)
      return
    }
    await onSaveText(next)
  }

  if (!segment) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <ListChecks size={24} className="text-muted" />
        <p className="mt-3 text-xs font-medium text-muted">{t('editor.emptyTitle')}</p>
        <p className="mt-1.5 text-[11px] leading-5 text-muted">{t('editor.emptyHint')}</p>
      </div>
    )
  }

  return (
    <div className="editor-fields">
      <header className="flex items-center gap-2">
        <h2 className="mr-auto text-sm font-medium text-muted">{t('editor.segmentOf', { index: index + 1, total })}</h2>
        <button type="button" disabled={index <= 0} onClick={onPrev} className="icon-btn" title={t('editor.prevSegment')}><ChevronLeft size={17} /></button>
        <button type="button" disabled={index >= total - 1} onClick={onNext} className="icon-btn" title={t('editor.nextSegment')}><ChevronRight size={17} /></button>
      </header>
      {error && <div role="alert" className="text-xs text-danger">{error}</div>}
      <textarea aria-label={t('ui.current')}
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
        className="field block w-full resize-none px-4 py-3 text-base leading-7"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary px-2 py-2 text-xs" disabled={busy} onClick={(event) => { event.currentTarget.blur(); onSplit(textareaRef.current?.selectionStart) }}><Scissors size={13} />{t('editor.splitHere')}</button>
        <button type="button" className="btn-secondary px-2 py-2 text-xs" disabled={busy || index >= total - 1} onClick={(event) => { event.currentTarget.blur(); onMerge() }}><Combine size={13} />{t('editor.mergeNext')}</button>
      </div>

      <div className="times">
        <TimeField
          label={t('editor.startTime')}
          value={segment.start_time}
          min={0}
          max={Math.max(0, segment.end_time - MIN_SPAN)}
          onChange={(value, persist) => onTimesChange(value, segment.end_time, persist)}
        />
        <TimeField
          label={t('editor.endTime')}
          value={segment.end_time}
          min={segment.start_time + MIN_SPAN}
          max={Math.max(segment.start_time + MIN_SPAN, duration || segment.end_time)}
          onChange={(value, persist) => onTimesChange(segment.start_time, value, persist)}
        />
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
  const t = useT()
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
      <span className="text-xs text-muted">{label}</span>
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
          className="w-[104px] rounded-md border border-accent bg-sheet px-2 py-1 text-right font-mono text-sm font-semibold text-ink outline-none"
          title={t('editor.timeInputHint')}
        />
      ) : (
        <button
          type="button"
          onMouseDown={startDrag}
          onDoubleClick={openEditor}
          title={t('editor.timeDragHint')}
          className="-mr-1 cursor-ew-resize select-none rounded-md px-1.5 py-1 font-mono text-sm font-semibold text-ink transition hover:bg-sheet hover:text-accent hover:ring-1 hover:ring-line"
        >
          {formatTimePrecise(value)}
        </button>
      )}
    </div>
  )
}
