import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, Headphones, Keyboard, Lightbulb, Loader2, RotateCcw, Target, X } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import WaveformPlayer, { type WaveformPlayerHandle } from './WaveformPlayer'
import { acceptedSpellings, isWordPrefix, tokenize, wordsEquivalent, type WordToken } from '../utils/textMatcher'
import { formatTime } from '../utils/format'

type WordStatus = 'pending' | 'correct' | 'wrong'

export default function DictationArena() {
  const { currentProject: project, segments, region, setRegion, setView, settings } = useAppStore()
  const playerRef = useRef<WaveformPlayerHandle>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const composingRef = useRef(false)
  const startedAtRef = useRef(Date.now())
  const savedRef = useRef(false)
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [playbackRate, setPlaybackRate] = useState(settings.playbackRate)
  const [statuses, setStatuses] = useState<WordStatus[]>([])
  const [typedValues, setTypedValues] = useState<string[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [input, setInput] = useState('')
  const [pendingExpansion, setPendingExpansion] = useState('')
  const [hintLevel, setHintLevel] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [completed, setCompleted] = useState(false)
  const [finishedEarly, setFinishedEarly] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [imeWarning, setImeWarning] = useState(false)

  const targetSegments = useMemo(() => {
    if (!region) return []
    return segments.filter((segment) => segment.end_time > region.start + 0.001 && segment.start_time < region.end - 0.001)
  }, [segments, region?.start, region?.end])
  const targetText = useMemo(() => targetSegments.map((segment) => segment.text).join(' '), [targetSegments])
  const tokens = useMemo(() => tokenize(targetText), [targetText])
  const correctCount = statuses.filter((status) => status === 'correct').length
  const attemptedCount = statuses.filter((status) => status !== 'pending').length
  const accuracy = tokens.length ? (correctCount / tokens.length) * 100 : 0
  const wpm = elapsed > 0 ? Math.round((correctCount / elapsed) * 60) : 0

  const reset = useCallback(() => {
    setStatuses(new Array(tokens.length).fill('pending'))
    setTypedValues(new Array(tokens.length).fill(''))
    setCurrentIndex(0)
    setInput('')
    setPendingExpansion('')
    setHintLevel(0)
    setElapsed(0)
    setCompleted(false)
    setFinishedEarly(false)
    setError('')
    startedAtRef.current = Date.now()
    savedRef.current = false
    setTimeout(() => inputRef.current?.focus(), 50)
  }, [tokens.length, project?.id, region?.start, region?.end])

  useEffect(() => reset(), [reset])
  useEffect(() => {
    if (completed) return
    const timer = setInterval(() => setElapsed((Date.now() - startedAtRef.current) / 1000), 1000)
    return () => clearInterval(timer)
  }, [completed, region?.start, region?.end])

  const saveResult = useCallback(async (nextStatuses: WordStatus[], early = false) => {
    if (!project || !region || savedRef.current) return
    savedRef.current = true
    setSaving(true)
    const correct = nextStatuses.filter((status) => status === 'correct').length
    const seconds = Math.max(1, (Date.now() - startedAtRef.current) / 1000)
    try {
      await window.api.recordPractice(project.id, {
        startTime: region.start,
        endTime: region.end,
        accuracy: tokens.length ? (correct / tokens.length) * 100 : 0,
        wpm: Math.round((correct / seconds) * 60),
      })
      setFinishedEarly(early)
    } catch (reason) {
      savedRef.current = false
      setError(reason instanceof Error ? reason.message : '成绩保存失败')
    } finally {
      setSaving(false)
    }
  }, [project?.id, region?.start, region?.end, tokens.length])

  const finishEarly = useCallback(() => {
    playerRef.current?.pause()
    setCompleted(true)
    void saveResult(statuses, true)
  }, [statuses, saveResult])

  const showHint = useCallback(() => {
    if (completed || currentIndex >= tokens.length) return
    setHintLevel((level) => (level + 1) % 3)
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    hintTimerRef.current = setTimeout(() => setHintLevel(0), 3000)
  }, [completed, currentIndex, tokens.length])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        event.preventDefault()
        playerRef.current?.restart()
      } else if (event.ctrlKey && event.code === 'Space') {
        event.preventDefault()
        playerRef.current?.toggle()
      } else if (event.ctrlKey && event.key === 'ArrowLeft') {
        event.preventDefault()
        playerRef.current?.seek(-3)
      } else if (event.ctrlKey && event.key === 'ArrowRight') {
        event.preventDefault()
        playerRef.current?.seek(3)
      } else if (event.altKey && event.key.toLowerCase() === 'h') {
        event.preventDefault()
        showHint()
      } else if (event.ctrlKey && event.key === 'Enter') {
        event.preventDefault()
        finishEarly()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [finishEarly, showHint])

  if (!project || !region) return null

  const completeWith = (nextStatuses: WordStatus[]) => {
    setCompleted(true)
    playerRef.current?.pause()
    void saveResult(nextStatuses)
  }

  const commitWord = () => {
    const raw = input.trim()
    if (!raw || currentIndex >= tokens.length || completed || composingRef.current) return
    const target = tokens[currentIndex]
    const attempt = pendingExpansion ? `${pendingExpansion} ${raw}` : raw

    if (!pendingExpansion && !wordsEquivalent(attempt, target.clean, settings.strictCase)) {
      const expanded = acceptedSpellings(target.clean, settings.strictCase).find((spelling) => spelling.includes(' '))
      if (expanded && expanded.split(' ')[0] === attempt) {
        setPendingExpansion(attempt)
        setInput('')
        return
      }
      const next = tokens[currentIndex + 1]
      if (next && wordsEquivalent(attempt, `${target.clean} ${next.clean}`, settings.strictCase)) {
        const nextStatuses = [...statuses]
        const nextTyped = [...typedValues]
        nextStatuses[currentIndex] = 'correct'
        nextStatuses[currentIndex + 1] = 'correct'
        nextTyped[currentIndex] = attempt
        nextTyped[currentIndex + 1] = ''
        setStatuses(nextStatuses)
        setTypedValues(nextTyped)
        setInput('')
        setCurrentIndex(currentIndex + 2)
        if (currentIndex + 2 >= tokens.length) completeWith(nextStatuses)
        return
      }
    }

    const correct = wordsEquivalent(attempt, target.clean, settings.strictCase)
    const nextStatuses = [...statuses]
    const nextTyped = [...typedValues]
    nextStatuses[currentIndex] = correct ? 'correct' : 'wrong'
    nextTyped[currentIndex] = attempt
    setStatuses(nextStatuses)
    setTypedValues(nextTyped)
    setInput('')
    setPendingExpansion('')
    setHintLevel(0)
    setCurrentIndex(currentIndex + 1)
    if (currentIndex + 1 >= tokens.length) completeWith(nextStatuses)
  }

  const handleBackspace = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (input || completed) return
    event.preventDefault()
    if (pendingExpansion) {
      setInput(pendingExpansion)
      setPendingExpansion('')
      return
    }
    const previous = currentIndex - 1
    if (previous >= 0 && statuses[previous] === 'wrong') {
      const nextStatuses = [...statuses]
      const nextTyped = [...typedValues]
      nextStatuses[previous] = 'pending'
      setInput(nextTyped[previous])
      nextTyped[previous] = ''
      setStatuses(nextStatuses)
      setTypedValues(nextTyped)
      setCurrentIndex(previous)
    }
  }

  const nextSegment = segments.find((segment) => segment.start_time >= region.end - 0.05)
  const goNext = () => {
    if (!nextSegment) return
    setRegion({ start: nextSegment.start_time, end: nextSegment.end_time })
    setTimeout(() => playerRef.current?.restart(), 80)
  }

  const fullAttempt = pendingExpansion ? `${pendingExpansion} ${input}` : input
  const currentPrefixCorrect = currentIndex < tokens.length && isWordPrefix(fullAttempt, tokens[currentIndex].clean, settings.strictCase)

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[68px] shrink-0 items-center justify-between border-b border-[#e5e8ef] bg-white px-7">
        <div className="flex min-w-0 items-center gap-4"><button className="icon-btn -ml-2" onClick={() => setView('editor')}><ArrowLeft size={19} /></button><div className="h-7 w-px bg-[#e6e8ee]" /><div className="min-w-0"><div className="flex items-center gap-2"><h1 className="truncate text-[15px] font-bold">{project.title}</h1><span className="rounded-md bg-[#eef0ff] px-2 py-0.5 text-[10px] font-medium text-accent">专注听写</span></div><p className="mt-1 text-[11px] text-muted">{formatTime(region.start)} — {formatTime(region.end)} · {targetSegments.length} 句</p></div></div>
        <div className="flex items-center gap-6"><Stat label="正确词" value={`${correctCount} / ${tokens.length}`} /><Stat label="正确率" value={`${Math.round(accuracy)}%`} accent /><Stat label="用时" value={formatTime(elapsed)} /></div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1120px] px-6 py-5">
          <WaveformPlayer ref={playerRef} project={project} region={region} onRegionChange={setRegion} playbackRate={playbackRate} onPlaybackRateChange={setPlaybackRate} compact collapsibleVideo />

          <section className="panel relative mt-4 flex min-h-[400px] flex-col overflow-hidden" onClick={() => inputRef.current?.focus()}>
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#eef0f4] px-6">
              <div className="flex items-center gap-2 text-xs font-semibold"><Headphones size={15} className="text-accent" />听音，并敲出你听到的内容</div>
              <div className="flex items-center gap-2">{settings.blindMode && <span className="flex items-center gap-1 rounded-md bg-[#f0f2f7] px-2 py-1 text-[10px] text-muted"><Eye size={11} />盲听模式</span>}<span className="text-[10px] text-muted">{currentIndex} / {tokens.length} 词</span></div>
            </div>
            <div className="h-0.5 bg-[#f0f1f5]"><div className="h-full bg-mint transition-all duration-300" style={{ width: `${tokens.length ? (attemptedCount / tokens.length) * 100 : 0}%` }} /></div>

            {tokens.length ? (
              <div className="flex flex-1 flex-wrap content-center items-center justify-center gap-x-1.5 gap-y-5 px-10 py-10 text-center">
                {tokens.map((token, index) => (
                  <WordChip
                    key={`${index}-${token.original}`}
                    token={token}
                    index={index}
                    status={statuses[index] ?? 'pending'}
                    current={index === currentIndex && !completed}
                    typed={typedValues[index] ?? ''}
                    input={index === currentIndex ? input : ''}
                    pendingExpansion={index === currentIndex ? pendingExpansion : ''}
                    prefixCorrect={index === currentIndex ? currentPrefixCorrect : true}
                    blind={settings.blindMode}
                    hintLevel={index === currentIndex ? hintLevel : 0}
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-10 text-center"><Target size={28} className="text-[#b4bac7]" /><p className="mt-4 text-sm font-semibold">当前区间没有对应字幕</p><p className="mt-2 text-xs text-muted">请返回校对页，或拖动波形重新选择包含字幕的区间</p><button className="btn-secondary mt-5" onClick={() => setView('editor')}>返回选择句子</button></div>
            )}

            {completed && tokens.length > 0 && (
              <div className="absolute inset-x-5 bottom-5 z-10 flex items-center justify-between rounded-2xl border border-[#dce9e2] bg-white/95 p-4 shadow-soft backdrop-blur">
                <div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#e9f8f0] text-mint"><CheckCircle2 size={23} /></div><div><p className="text-sm font-bold">{finishedEarly ? '本次练习已记录' : '这一遍听写完成'}</p><p className="mt-1 text-xs text-muted">正确率 <span className="font-bold text-mint">{Math.round(accuracy)}%</span><span className="mx-2">·</span>{wpm} WPM{saving && <span className="ml-2 inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" />保存中</span>}</p></div></div>
                <div className="flex gap-2"><button className="btn-secondary px-3 py-2 text-xs" onClick={(event) => { event.stopPropagation(); reset() }}><RotateCcw size={14} />再练一次</button><button className="btn-accent px-3 py-2 text-xs" disabled={!nextSegment} onClick={(event) => { event.stopPropagation(); goNext() }}>{nextSegment ? '下一句' : '已到末尾'}<ArrowRight size={14} /></button></div>
              </div>
            )}

            {!completed && tokens.length > 0 && <div className="relative mx-6 mb-5 shrink-0"><input ref={inputRef} value={input} disabled={completed} onChange={(event) => { if (!composingRef.current) setInput(event.target.value.replace(/\s/g, '')) }} onKeyDown={(event) => { if (event.nativeEvent.isComposing) return; if (event.key === ' ') { event.preventDefault(); commitWord() } else if (event.key === 'Backspace') handleBackspace(event) }} onCompositionStart={() => { composingRef.current = true; setImeWarning(true) }} onCompositionEnd={() => { composingRef.current = false; setInput(''); setImeWarning(true) }} className={`dictation-input w-full rounded-xl border bg-[#fafbfc] px-4 py-3 text-center font-mono text-sm tracking-wide focus:bg-white ${!currentPrefixCorrect ? 'border-red-300 text-red-500 focus:border-red-400' : 'border-[#e0e4ec] focus:border-accent'}`} placeholder={pendingExpansion ? `继续输入 “${pendingExpansion} …” 的剩余部分` : '输入当前单词，按空格确认'} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} />{imeWarning && <button onClick={(event) => { event.stopPropagation(); setImeWarning(false) }} className="absolute -top-9 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-lg bg-amber-50 px-3 py-1.5 text-[10px] text-amber-700">检测到中文输入法，请切换为英文<X size={11} /></button>}</div>}
            {error && <div className="absolute inset-x-6 top-14 rounded-lg bg-red-50 px-3 py-2 text-center text-xs text-red-600">{error}</div>}
          </section>

          <footer className="mt-4 flex items-center justify-center gap-5 text-[10px] text-muted"><span className="flex items-center gap-1.5"><Keyboard size={13} />键盘即可完成练习</span><Shortcut keys="Tab" label="重播" /><Shortcut keys="Ctrl + Space" label="暂停" /><Shortcut keys="Ctrl + ← / →" label="前后 3 秒" /><Shortcut keys="Alt + H" label="提示" /><Shortcut keys="Ctrl + Enter" label="记录并结束" /></footer>
        </div>
      </div>
    </div>
  )
}

function WordChip({ token, index, status, current, typed, input, pendingExpansion, prefixCorrect, blind, hintLevel }: { token: WordToken; index: number; status: WordStatus; current: boolean; typed: string; input: string; pendingExpansion: string; prefixCorrect: boolean; blind: boolean; hintLevel: number }) {
  if (status === 'correct') return <span className="word-chip rounded-md bg-[#edf8f2] px-1.5 py-1 text-[18px] font-medium text-[#239468]">{token.original}</span>
  if (status === 'wrong') return <span className="word-chip rounded-md bg-red-50 px-1.5 py-1 text-[18px] font-medium text-red-500 line-through decoration-red-300">{typed}</span>
  if (current) return (
    <span className="relative inline-flex flex-col items-center">
      {hintLevel > 0 && <span className="absolute -top-7 flex items-center gap-1 whitespace-nowrap rounded-md bg-ink px-2 py-1 font-mono text-[10px] text-white"><Lightbulb size={10} />{hintLevel === 1 ? `${token.clean.charAt(0)}…` : token.clean}</span>}
      <span key={`${index}-${prefixCorrect}`} className={`word-chip min-w-10 rounded-md border-b-2 px-1.5 py-1 font-mono text-[18px] font-semibold ${prefixCorrect ? 'border-accent bg-[#f1f3ff] text-ink' : 'animate-shake border-red-400 bg-red-50 text-red-500'}`}>{pendingExpansion && <span className="mr-1 text-muted">{pendingExpansion}</span>}{input}<span className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-accent align-middle" /></span>
    </span>
  )
  const width = blind ? 26 : Math.min(94, Math.max(24, token.clean.length * 9))
  return <span className="word-chip inline-flex items-center justify-center rounded-md px-1 py-1" style={{ width }}><span className="block h-5 w-full border-b-2 border-[#d9dde6]" /></span>
}

function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return <div className="text-right"><p className="text-[9px] uppercase tracking-wider text-muted">{label}</p><p className={`mt-1 font-mono text-sm font-bold ${accent ? 'text-mint' : 'text-ink'}`}>{value}</p></div>
}

function Shortcut({ keys, label }: { keys: string; label: string }) {
  return <span className="flex items-center gap-1.5"><kbd className="rounded border border-[#dfe2e9] bg-white px-1.5 py-1 font-sans text-[9px] text-[#626c80] shadow-sm">{keys}</kbd>{label}</span>
}
