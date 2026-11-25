import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Headphones, Keyboard, Lightbulb, Loader2, RotateCcw, Target } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import WaveformPlayer, { type WaveformPlayerHandle } from './WaveformPlayer'
import { tokenize } from '../utils/textMatcher'
import { formatTime } from '../utils/format'
import type { Segment } from '../types'

interface SegmentProgress {
  typed: number
  errors: number
}

interface Slot {
  char: string
  index: number
}

function charsMatch(input: string, target: string, strictCase: boolean) {
  const normalize = (value: string) => value.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, '-')
  const left = normalize(input)
  const right = normalize(target)
  return strictCase ? left === right : left.toLowerCase() === right.toLowerCase()
}

// 把句子拆成"单词组 + 空格格"，便于换行时只在词与词之间折行
function buildSlotGroups(text: string): Slot[][] {
  const groups: Slot[][] = []
  let word: Slot[] = []
  text.split('').forEach((char, index) => {
    if (char === ' ') {
      if (word.length) {
        groups.push(word)
        word = []
      }
      groups.push([{ char, index }])
      return
    }
    word.push({ char, index })
  })
  if (word.length) groups.push(word)
  return groups
}

// 键音、错误音、完成提示音：用 Web Audio 合成，无需音频资源
let audioContext: AudioContext | null = null

function playNote(frequency: number, duration: number, type: OscillatorType, volume: number, delay = 0) {
  try {
    if (!audioContext) audioContext = new AudioContext()
    if (audioContext.state === 'suspended') void audioContext.resume()
    const start = audioContext.currentTime + delay
    const oscillator = audioContext.createOscillator()
    const gain = audioContext.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(frequency, start)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.006)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    oscillator.connect(gain)
    gain.connect(audioContext.destination)
    oscillator.start(start)
    oscillator.stop(start + duration + 0.02)
  } catch {
    // 音频不可用时静默降级，不影响输入
  }
}

const typingSound = {
  key: () => playNote(1800, 0.045, 'triangle', 0.035),
  error: () => {
    playNote(220, 0.09, 'sawtooth', 0.05)
    playNote(165, 0.12, 'sawtooth', 0.045, 0.09)
  },
  advance: () => {
    playNote(680, 0.09, 'sine', 0.055)
    playNote(1020, 0.16, 'sine', 0.05, 0.09)
  },
}

// 取区间起点所在的段落：落在两句交界时归属后一句，避免选段后索引被回退
function segmentIndexAt(segments: Segment[], time: number) {
  let index = -1
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].start_time <= time + 0.02) index = i
    else break
  }
  return index
}

export default function DictationArena() {
  const { currentProject: project, segments, region, setRegion, setView, settings } = useAppStore()
  const playerRef = useRef<WaveformPlayerHandle>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const startedAtRef = useRef(Date.now())
  const savedRef = useRef(false)
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [playbackRate, setPlaybackRate] = useState(settings.playbackRate)
  const [progress, setProgress] = useState<Record<number, SegmentProgress>>({})
  const [hintLevel, setHintLevel] = useState(0)
  const [focused, setFocused] = useState(false)
  const [flash, setFlash] = useState(false)
  const [flashCount, setFlashCount] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [completed, setCompleted] = useState(false)
  const [finishedEarly, setFinishedEarly] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const ordered = useMemo(() => [...segments].sort((a, b) => a.seq_index - b.seq_index), [segments])
  const [initialRegion] = useState(() => (region && region.end > region.start ? { ...region } : null))
  const [initialIndex] = useState(() => {
    if (!region) return 0
    const index = segmentIndexAt(ordered, region.start)
    return index >= 0 ? index : 0
  })
  const [activeIndex, setActiveIndex] = useState(initialIndex)
  const activeSegment = ordered[activeIndex]
  const targetText = useMemo(() => (activeSegment ? activeSegment.text.trim().replace(/\s+/g, ' ') : ''), [activeSegment])
  const slotGroups = useMemo(() => buildSlotGroups(targetText), [targetText])
  const targetTokens = useMemo(() => tokenize(targetText), [targetText])
  const totalChars = targetText.length

  const current = activeSegment ? progress[activeSegment.id] ?? { typed: 0, errors: 0 } : { typed: 0, errors: 0 }
  const typedCount = Math.min(current.typed, totalChars)
  const errorCount = current.errors
  const typedValue = targetText.slice(0, typedCount)
  const accuracy = typedCount + errorCount > 0 ? (typedCount / (typedCount + errorCount)) * 100 : 0
  const wpm = elapsed > 0 ? Math.round((typedCount / 5 / elapsed) * 60) : 0
  const wordIndex = Math.max(0, typedValue.split(' ').length - 1)
  const hintToken = targetTokens[Math.min(wordIndex, Math.max(0, targetTokens.length - 1))]

  // 已完成默写的句子：字幕解除模糊
  const revealedIds = useMemo(() => new Set(ordered.filter((segment) => {
    const length = segment.text.trim().replace(/\s+/g, ' ').length
    return length > 0 && (progress[segment.id]?.typed ?? 0) >= length
  }).map((segment) => segment.id)), [ordered, progress])

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current)
      advanceTimerRef.current = null
    }
  }, [])

  const exitPractice = useCallback(() => {
    window.api.setFullScreen(false)
    setView('editor')
  }, [setView])

  const persist = useCallback(async (correctChars: number, errors: number, early = false) => {
    if (!project || !activeSegment || savedRef.current) return
    savedRef.current = true
    setSaving(true)
    const seconds = Math.max(1, (Date.now() - startedAtRef.current) / 1000)
    const attempts = correctChars + errors
    // 保留用户在校对页微调过的区间；只有区间跑出当前句时才退回整句
    const startTime = Math.max(activeSegment.start_time, region?.start ?? activeSegment.start_time)
    const endTime = Math.min(activeSegment.end_time, region?.end ?? activeSegment.end_time)
    const inRange = endTime > startTime
    try {
      await window.api.recordPractice(project.id, {
        startTime: inRange ? startTime : activeSegment.start_time,
        endTime: inRange ? endTime : activeSegment.end_time,
        accuracy: attempts ? (correctChars / attempts) * 100 : 0,
        wpm: Math.round((correctChars / 5 / seconds) * 60),
      })
      setFinishedEarly(early)
    } catch (reason) {
      savedRef.current = false
      setError(reason instanceof Error ? reason.message : '成绩保存失败')
    } finally {
      setSaving(false)
    }
  }, [project?.id, activeSegment?.id, activeSegment?.start_time, activeSegment?.end_time, region?.start, region?.end])

  const finishSession = useCallback((correctChars: number, errors: number, early = false) => {
    playerRef.current?.pause()
    setCompleted(true)
    void persist(correctChars, errors, early)
  }, [persist])

  const finishEarly = useCallback(() => {
    finishSession(typedCount, errorCount, true)
  }, [finishSession, typedCount, errorCount])

  const showHint = useCallback(() => {
    if (completed || !activeSegment) return
    setHintLevel((level) => (level + 1) % 3)
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    hintTimerRef.current = setTimeout(() => setHintLevel(0), 3000)
  }, [completed, activeSegment])

  const goToSegment = useCallback((index: number, play = true) => {
    const segment = ordered[index]
    if (!segment) return
    clearAdvanceTimer()
    setActiveIndex(index)
    setHintLevel(0)
    setError('')
    setRegion({ start: segment.start_time, end: segment.end_time })
    if (play) playerRef.current?.playRange(segment.start_time, segment.end_time)
    setTimeout(() => {
      const element = inputRef.current
      if (!element) return
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
    }, 40)
  }, [ordered, setRegion, clearAdvanceTimer])

  const browseTo = useCallback((index: number) => {
    if (completed) {
      setCompleted(false)
      setFinishedEarly(false)
    }
    goToSegment(index)
  }, [completed, goToSegment])

  // 点击字幕块：按 id 找到段落序号，复用上一段/下一段的切换逻辑
  const selectSegmentById = useCallback((segmentId: number) => {
    const index = ordered.findIndex((segment) => segment.id === segmentId)
    if (index >= 0) browseTo(index)
  }, [ordered, browseTo])

  const reset = () => {
    clearAdvanceTimer()
    setProgress({})
    setCompleted(false)
    setFinishedEarly(false)
    setElapsed(0)
    setError('')
    setHintLevel(0)
    setActiveIndex(initialIndex)
    savedRef.current = false
    startedAtRef.current = Date.now()
    const segment = ordered[initialIndex]
    if (segment) {
      // 再练一次沿用进入练习时的区间（包括手动微调过的子区间）
      setRegion(initialRegion ?? { start: segment.start_time, end: segment.end_time })
    }
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const handleInputChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    if (!activeSegment) return
    const element = event.currentTarget
    clearAdvanceTimer()
    if (totalChars > 0 && typedCount >= totalChars) {
      element.value = targetText
      element.setSelectionRange(totalChars, totalChars)
      return
    }
    const raw = element.value
    let matched = 0
    while (matched < raw.length && matched < totalChars && charsMatch(raw[matched], targetText[matched], settings.strictCase)) matched += 1
    const rejected = raw.length > matched
    setHintLevel(0)
    setProgress((state) => {
      const existing = state[activeSegment.id] ?? { typed: 0, errors: 0 }
      return { ...state, [activeSegment.id]: { typed: matched, errors: existing.errors + (rejected ? 1 : 0) } }
    })
    if (rejected) {
      // 输错不进入缓冲：闪一下并保留已正确输入的部分
      typingSound.error()
      setFlash(true)
      setFlashCount((count) => count + 1)
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
      flashTimerRef.current = setTimeout(() => setFlash(false), 240)
      const accepted = targetText.slice(0, matched)
      element.value = accepted
      element.setSelectionRange(accepted.length, accepted.length)
    } else {
      if (flash) {
        setFlash(false)
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
      }
      if (matched >= totalChars && totalChars > 0) typingSound.advance()
      else if (matched !== typedCount) typingSound.key()
    }
    if (matched >= totalChars && totalChars > 0) {
      advanceTimerRef.current = setTimeout(() => {
        advanceTimerRef.current = null
        if (activeIndex < ordered.length - 1) goToSegment(activeIndex + 1)
        else finishSession(totalChars, errorCount + (rejected ? 1 : 0))
      }, 260)
    }
  }

  // 进入练习页即系统全屏；离开时恢复窗口
  useEffect(() => {
    window.api.setFullScreen(true)
    return () => { window.api.setFullScreen(false) }
  }, [])

  // 进入练习时不再改写用户设置好的区间；只有完全没有区间时才退回当前句范围
  useEffect(() => {
    if (!region) {
      const segment = ordered[activeIndex]
      if (segment) setRegion({ start: segment.start_time, end: segment.end_time })
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 120)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 区间变化时（例如上一段/下一段）练习文本跟随落点所在段落
  useEffect(() => {
    if (!region || !ordered.length) return
    const index = segmentIndexAt(ordered, region.start)
    if (index >= 0 && index !== activeIndex) setActiveIndex(index)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region?.start, region?.end])

  useEffect(() => {
    if (completed) return
    const timer = setInterval(() => setElapsed((Date.now() - startedAtRef.current) / 1000), 1000)
    return () => clearInterval(timer)
  }, [completed])

  useEffect(() => {
    setHintLevel(0)
    setFlash(false)
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
  }, [activeIndex])

  useEffect(() => () => clearAdvanceTimer(), [activeIndex, clearAdvanceTimer])

  useEffect(() => () => {
    clearAdvanceTimer()
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
  }, [clearAdvanceTimer])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 输入法/部分键盘下 Space 的 key 可能不是空格字符，统一用 code 判定
      const isSpace = event.code === 'Space' || event.key === ' '
      if (event.key === 'Escape') {
        event.preventDefault()
        exitPractice()
        return
      }
      if (event.ctrlKey && isSpace) {
        event.preventDefault()
        if (!event.repeat) playerRef.current?.toggle()
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        playerRef.current?.restart()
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
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [finishEarly, showHint, exitPractice])

  if (!project) return null

  const slot = { height: 'h-14', font: 'text-[28px]', char: 'w-[24px]', space: 'w-[16px]', caret: 'h-9 w-[3px]', dash: 'w-[14px]', spaceDash: 'w-[9px]', area: 'gap-y-4 px-14 py-12', idleDash: 'bg-white/25', caretIdle: 'bg-white/35' }

  return (
    <div className="fixed inset-0 z-50 flex h-full flex-col overflow-hidden bg-[#0b1020] text-white">
      <div className="glass-bar relative z-10 mx-6 mt-5 flex shrink-0 items-center justify-between gap-4 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button className="glass-btn" onClick={exitPractice} title="退出全屏练习 (Esc)"><ArrowLeft size={17} /></button>
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-bold">{project.title}</h1>
            <p className="mt-0.5 font-mono text-[10px] text-white/60">{activeSegment ? `第 ${activeIndex + 1} 段 · ${formatTime(activeSegment.start_time)} — ${formatTime(activeSegment.end_time)}` : '暂无字幕'} · 共 {ordered.length} 段</p>
          </div>
          {errorCount > 0 && <span className="rounded-md bg-red-400/20 px-2 py-1 text-[10px] font-medium text-red-200">错误 {errorCount}</span>}
        </div>
        <div className="flex items-center gap-3">
          <div className="glass-chip flex items-center gap-5 px-4 py-2">
            <Stat label="正确字符" value={`${typedCount} / ${totalChars}`} dark />
            <Stat label="正确率" value={`${Math.round(accuracy)}%`} accent dark />
            <Stat label="用时" value={formatTime(elapsed)} dark />
          </div>
          <div className="glass-bar flex items-center overflow-hidden">
            <button type="button" disabled={activeIndex <= 0} onClick={(event) => { event.currentTarget.blur(); browseTo(activeIndex - 1) }} className="glass-btn h-8 w-8" title="上一段"><ChevronLeft size={16} /></button>
            <span className="h-4 w-px bg-white/15" />
            <button type="button" disabled={activeIndex >= ordered.length - 1} onClick={(event) => { event.currentTarget.blur(); browseTo(activeIndex + 1) }} className="glass-btn h-8 w-8" title="下一段"><ChevronRight size={16} /></button>
          </div>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="mx-auto flex min-h-0 w-full max-w-none flex-1 flex-col gap-3 px-6 pb-3 pt-4">
          <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.55fr)_minmax(380px,0.9fr)] gap-4">
            <WaveformPlayer
              ref={playerRef}
              project={project}
              segments={ordered}
              region={region}
              activeSegmentId={activeSegment?.id ?? null}
              revealedIds={revealedIds}
              revealAll={completed}
              onSelectSegment={selectSegmentById}
              playbackRate={playbackRate}
              onPlaybackRateChange={setPlaybackRate}
            />

            <section className="glass-panel relative flex min-h-0 flex-col overflow-hidden" onClick={() => inputRef.current?.focus()}>
              <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-white/85"><Headphones size={15} className="text-accent" />听音，默写你听到的内容</div>
                <div className="flex items-center gap-2">
                  {ordered.length > 0 && <span className="text-[10px] text-white/50">第 {activeIndex + 1} / {ordered.length} 段</span>}
                </div>
              </div>
              <div className="h-0.5 bg-white/10"><div className="h-full bg-mint transition-all duration-300" style={{ width: `${totalChars ? (typedCount / totalChars) * 100 : 0}%` }} /></div>

              {activeSegment ? (
                <div className="relative flex flex-1 flex-col transition-colors">
                  <div className={`flex flex-1 flex-wrap content-center items-center justify-center ${slot.area}`}>
                    {slotGroups.map((group, groupIndex) => (
                      <span key={groupIndex} className="inline-flex items-center">
                        {group.map((item, slotIndex) => {
                          const width = item.char === ' ' ? slot.space : slot.char
                          if (item.index < typedCount) {
                            return <span key={slotIndex} className={`inline-flex ${slot.height} ${width} items-center justify-center font-mono ${slot.font} font-semibold text-mint`}>{item.char}</span>
                          }
                          if (item.index === typedCount) {
                            return (
                              <span key={`${slotIndex}-${flashCount}`} className={`inline-flex ${slot.height} ${width} items-center justify-center ${flash ? 'animate-shake' : ''}`}>
                                <span className={`${slot.caret} rounded-full ${focused ? 'animate-pulse bg-accent' : slot.caretIdle}`} />
                              </span>
                            )
                          }
                          return <span key={slotIndex} className={`inline-flex ${slot.height} ${width} items-center justify-center`}><span className={`block h-[2px] ${item.char === ' ' ? slot.spaceDash : slot.dash} rounded-full ${slot.idleDash}`} /></span>
                        })}
                      </span>
                    ))}
                  </div>

                  {!completed && hintLevel > 0 && hintToken && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center">
                      <div className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-[10px] text-white backdrop-blur"><Lightbulb size={11} /><span className="font-mono">{hintLevel === 1 ? `${hintToken.clean.charAt(0)}…` : hintToken.clean}</span></div>
                    </div>
                  )}

                  <textarea
                    ref={inputRef}
                    value={completed ? targetText : typedValue}
                    onChange={handleInputChange}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    onSelect={(event) => {
                      const element = event.currentTarget
                      const end = element.value.length
                      if (element.selectionStart !== end || element.selectionEnd !== end) element.setSelectionRange(end, end)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.preventDefault()
                      // 播放快捷键不能被当作文本输入写入
                      if (event.ctrlKey && (event.code === 'Space' || event.key === ' ')) event.preventDefault()
                    }}
                    readOnly={completed}
                    aria-label="听写输入"
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="absolute inset-0 z-10 h-full w-full cursor-text resize-none border-0 bg-transparent p-0 text-transparent caret-transparent opacity-0 outline-none"
                  />
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-10 text-center"><Target size={28} className="text-white/40" /><p className="mt-4 text-sm font-semibold">当前区间没有对应字幕</p><p className="mt-2 text-xs text-white/55">请返回校对页，重新选择包含字幕的练习区间</p><button className="mt-5 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/20" onClick={exitPractice}>返回选择句子</button></div>
              )}

              {completed && (
                <div className="glass-panel absolute inset-x-6 bottom-6 z-10 flex items-center justify-between p-5">
                  <div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-mint"><CheckCircle2 size={23} /></div><div><p className="text-sm font-bold">{finishedEarly ? '本次练习已记录' : '这一遍听写完成'}</p><p className="mt-1 text-xs text-white/60">正确率 <span className="font-bold text-mint">{Math.round(accuracy)}%</span><span className="mx-2">·</span>{wpm} WPM{saving && <span className="ml-2 inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" />保存中</span>}</p></div></div>
                  <div className="flex gap-2">
                    <button className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-medium text-white transition hover:bg-white/20" onClick={(event) => { event.stopPropagation(); reset() }}><RotateCcw size={14} />再练一次</button>
                    {activeIndex < ordered.length - 1 && <button className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#0b1020] transition hover:bg-white/85" onClick={(event) => { event.stopPropagation(); browseTo(activeIndex + 1) }}>下一段<ArrowRight size={14} /></button>}
                  </div>
                </div>
              )}
              {error && <div className="absolute inset-x-6 top-14 rounded-lg bg-red-400/20 px-3 py-2 text-center text-xs text-red-100">{error}</div>}
            </section>
          </div>

          <footer className="flex shrink-0 items-center justify-center gap-5 text-[10px] text-white/50">
            <span className="flex items-center gap-1.5"><Keyboard size={13} />键盘即可完成练习</span>
            <Shortcut keys="Tab" label="重播" dark />
            <Shortcut keys="Ctrl + Space" label="播放 / 暂停" dark />
            <Shortcut keys="Ctrl + ← / →" label="前后 3 秒" dark />
            <Shortcut keys="Alt + H" label="提示" dark />
            <Shortcut keys="Ctrl + Enter" label="记录并结束" dark />
            <Shortcut keys="Esc" label="退出练习" dark />
          </footer>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value, accent = false, dark = false }: { label: string; value: string; accent?: boolean; dark?: boolean }) {
  return <div className="text-right"><p className={`text-[9px] uppercase tracking-wider ${dark ? 'text-white/50' : 'text-muted'}`}>{label}</p><p className={`mt-1 font-mono text-sm font-bold ${accent ? 'text-mint' : dark ? 'text-white' : 'text-ink'}`}>{value}</p></div>
}

function Shortcut({ keys, label, dark = false }: { keys: string; label: string; dark?: boolean }) {
  return <span className="flex items-center gap-1.5"><kbd className={`rounded border px-1.5 py-1 font-sans text-[9px] shadow-sm ${dark ? 'border-white/20 bg-white/10 text-white/70' : 'border-[#dfe2e9] bg-white text-[#626c80]'}`}>{keys}</kbd>{label}</span>
}
