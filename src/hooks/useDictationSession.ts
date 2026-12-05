import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type RefObject } from 'react'
import type { AppSettings, PracticeProgress, Project, Region, Segment } from '../types'
import { useT } from '../i18n/useT'
import type { WaveformPlayerHandle } from '../components/WaveformPlayer'
import { normalizeChars, tokenize } from '../utils/textMatcher'

interface SegmentProgress {
  typed: number
}

interface Options {
  project: Project | null
  ordered: Segment[]
  region: Region | null
  setRegion: (region: Region, persist?: boolean) => void
  settings: AppSettings
  playerRef: RefObject<WaveformPlayerHandle>
  inputRef: RefObject<HTMLTextAreaElement>
}

function charsMatch(input: string, target: string, strictCase: boolean) {
  const left = normalizeChars(input)
  const right = normalizeChars(target)
  return strictCase ? left === right : left.toLowerCase() === right.toLowerCase()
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
  key: () => playNote(1800, 0.045, 'triangle', 0.070),
  error: () => {
    playNote(220, 0.09, 'sawtooth', 0.05)
    playNote(165, 0.12, 'sawtooth', 0.045, 0.09)
  },
  advance: () => {
    playNote(680, 0.09, 'sine', 0.055)
    playNote(1020, 0.16, 'sine', 0.05, 0.09)
  },
}

// 默写会话核心：逐字符输入匹配、段落推进、提示与成绩保存
export function useDictationSession({ project, ordered, region, setRegion, settings, playerRef, inputRef }: Options) {
  const t = useT()
  const startedAtRef = useRef(Date.now())
  const savedRef = useRef(false)
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const completionInFlightRef = useRef(new Set<number>())
  const activeSegmentIdRef = useRef<number | null>(null)

  const [initialIndex] = useState(() => {
    if (!region) return 0
    const index = segmentIndexAt(ordered, region.start)
    return index >= 0 ? index : 0
  })
  const [activeIndex, setActiveIndex] = useState(initialIndex)
  const [progress, setProgress] = useState<Record<number, SegmentProgress>>({})
  const [completedSegmentIds, setCompletedSegmentIds] = useState<number[]>([])
  const [completedRounds, setCompletedRounds] = useState(0)
  const [roundCompleted, setRoundCompleted] = useState(false)
  const [ready, setReady] = useState(false)
  const [hintLevel, setHintLevel] = useState(0)
  const [focused, setFocused] = useState(false)
  const [flash, setFlash] = useState(false)
  const [flashCount, setFlashCount] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [completed, setCompleted] = useState(false)
  const [finishedEarly, setFinishedEarly] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const activeSegment = ordered[activeIndex]
  activeSegmentIdRef.current = activeSegment?.id ?? null
  const completedIdSet = useMemo(() => new Set(completedSegmentIds), [completedSegmentIds])
  const completedCount = ordered.reduce((count, segment) => count + (completedIdSet.has(segment.id) ? 1 : 0), 0)
  const completionPercent = ordered.length ? Math.round((completedCount / ordered.length) * 100) : 0
  const targetText = useMemo(() => (activeSegment ? activeSegment.text.trim().replace(/\s+/g, ' ') : ''), [activeSegment])
  const targetTokens = useMemo(() => tokenize(targetText), [targetText])
  const totalChars = targetText.length

  const current = activeSegment ? progress[activeSegment.id] ?? { typed: 0 } : { typed: 0 }
  const typedCount = Math.min(current.typed, totalChars)
  const typedValue = targetText.slice(0, typedCount)
  const wpm = elapsed > 0 ? Math.round((typedCount / 5 / elapsed) * 60) : 0
  const wordIndex = Math.max(0, typedValue.split(' ').length - 1)
  const hintToken = targetTokens[Math.min(wordIndex, Math.max(0, targetTokens.length - 1))]

  // 已完成默写的句子：字幕解除模糊
  const revealedIds = useMemo(() => new Set(ordered.filter((segment) => {
    if (completedIdSet.has(segment.id)) return true
    const length = segment.text.trim().replace(/\s+/g, ' ').length
    return length > 0 && (progress[segment.id]?.typed ?? 0) >= length
  }).map((segment) => segment.id)), [ordered, progress, completedIdSet])

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current)
      advanceTimerRef.current = null
    }
  }, [])

  const persistPosition = useCallback(async (segment: Segment) => {
    if (!project) return
    try {
      await window.api.savePracticePosition(project.id, segment.id)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('practice.saveFailed'))
    }
  }, [project?.id, t])

  const savePosition = useCallback(async () => {
    if (ready && activeSegment) await persistPosition(activeSegment)
  }, [ready, activeSegment, persistPosition])

  const completeSegment = useCallback(async (segmentId: number, nextSegmentId: number | null): Promise<PracticeProgress | null> => {
    if (!project || completionInFlightRef.current.has(segmentId)) return null
    completionInFlightRef.current.add(segmentId)
    try {
      const saved = await window.api.completePracticeSegment(project.id, segmentId, nextSegmentId)
      setCompletedSegmentIds(saved.completedSegmentIds)
      setCompletedRounds(saved.completedRounds)
      setRoundCompleted(saved.roundCompleted)
      return saved
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('practice.saveFailed'))
      return null
    } finally {
      completionInFlightRef.current.delete(segmentId)
    }
  }, [project?.id, t])

  const persist = useCallback(async (correctChars: number, early = false) => {
    if (!project || !activeSegment || savedRef.current) return
    savedRef.current = true
    setSaving(true)
    const seconds = Math.max(1, (Date.now() - startedAtRef.current) / 1000)
    // 保留用户在校对页微调过的区间；只有区间跑出当前句时才退回整句
    const startTime = Math.max(activeSegment.start_time, region?.start ?? activeSegment.start_time)
    const endTime = Math.min(activeSegment.end_time, region?.end ?? activeSegment.end_time)
    const inRange = endTime > startTime
    try {
      await window.api.recordPractice(project.id, {
        startTime: inRange ? startTime : activeSegment.start_time,
        endTime: inRange ? endTime : activeSegment.end_time,
        // 正确率统计已移除，仅保留字段兼容数据库
        accuracy: 0,
        wpm: Math.round((correctChars / 5 / seconds) * 60),
      })
      setFinishedEarly(early)
    } catch (reason) {
      savedRef.current = false
      setError(reason instanceof Error ? reason.message : t('practice.saveFailed'))
    } finally {
      setSaving(false)
    }
  }, [project?.id, activeSegment?.id, activeSegment?.start_time, activeSegment?.end_time, region?.start, region?.end])

  const finishSession = useCallback((correctChars: number, early = false) => {
    playerRef.current?.pause()
    setCompleted(true)
    void persist(correctChars, early)
  }, [persist])

  const finishEarly = useCallback(() => {
    void savePosition()
    finishSession(typedCount, true)
  }, [finishSession, typedCount, savePosition])

  const showHint = useCallback(() => {
    if (completed || !activeSegment) return
    setHintLevel((level) => (level + 1) % 3)
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    hintTimerRef.current = setTimeout(() => setHintLevel(0), 3000)
  }, [completed, activeSegment])

  const goToSegment = useCallback((index: number, play = true) => {
    const segment = ordered[index]
    if (!segment || !ready) return
    clearAdvanceTimer()
    setActiveIndex(index)
    setHintLevel(0)
    setError('')
    setRegion({ start: segment.start_time, end: segment.end_time })
    void persistPosition(segment)
    if (play) playerRef.current?.playRange(segment.start_time, segment.end_time)
    setTimeout(() => {
      const element = inputRef.current
      if (!element) return
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
    }, 40)
  }, [ordered, ready, setRegion, persistPosition, clearAdvanceTimer, playerRef, inputRef])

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

  const reset = async (): Promise<boolean> => {
    const segment = ordered[0]
    playerRef.current?.pause()
    if (!project || !segment) return false
    clearAdvanceTimer()
    try {
      await window.api.resetPracticeProgress(project.id, segment.id)
      setProgress({})
      setCompletedSegmentIds([])
      setRoundCompleted(false)
      setCompleted(false)
      setFinishedEarly(false)
      setElapsed(0)
      setError('')
      setHintLevel(0)
      setActiveIndex(0)
      savedRef.current = false
      startedAtRef.current = Date.now()
      setRegion({ start: segment.start_time, end: segment.end_time })
      playerRef.current?.playRange(segment.start_time, segment.end_time, false)
      setTimeout(() => inputRef.current?.focus(), 50)
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('practice.saveFailed'))
      return false
    }
  }

  const handleInputChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    if (!activeSegment || !ready) return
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
    setProgress((state) => ({ ...state, [activeSegment.id]: { typed: matched } }))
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
      const segmentId = activeSegment.id
      const segmentIndex = activeIndex
      const nextSegmentId = ordered[segmentIndex + 1]?.id ?? null
      void completeSegment(segmentId, nextSegmentId).then((saved) => {
        if (!saved || activeSegmentIdRef.current !== segmentId) return
        if (saved.roundCompleted) {
          finishSession(totalChars)
          return
        }
        advanceTimerRef.current = setTimeout(() => {
          advanceTimerRef.current = null
          if (segmentIndex < ordered.length - 1) goToSegment(segmentIndex + 1)
          else finishSession(totalChars, true)
        }, 260)
      })
    }
  }

  // 先恢复句子级进度，再开放输入；句内未完成的字符按约定不保留
  useEffect(() => {
    let cancelled = false
    let focusTimer: ReturnType<typeof setTimeout> | null = null
    const load = async () => {
      if (!project) {
        if (!cancelled) setReady(true)
        return
      }
      try {
        const saved = await window.api.getPracticeProgress(project.id)
        if (cancelled) return
        const validIds = new Set(ordered.map((segment) => segment.id))
        setCompletedSegmentIds(saved.completedSegmentIds.filter((id) => validIds.has(id)))
        setCompletedRounds(saved.completedRounds)
        setRoundCompleted(saved.roundCompleted)
        setCompleted(saved.roundCompleted)
        setFinishedEarly(false)
        const savedIndex = ordered.findIndex((segment) => segment.id === saved.currentSegmentId)
        const nextIndex = savedIndex >= 0 ? savedIndex : initialIndex
        setActiveIndex(nextIndex)
        const segment = ordered[nextIndex]
        if (segment && (savedIndex >= 0 || !region)) {
          setRegion({ start: segment.start_time, end: segment.end_time })
        }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : t('practice.saveFailed'))
      } finally {
        if (!cancelled) {
          setReady(true)
          focusTimer = setTimeout(() => inputRef.current?.focus(), 120)
        }
      }
    }
    void load()
    return () => {
      cancelled = true
      if (focusTimer) clearTimeout(focusTimer)
    }
  }, [])

  // 区间变化时（例如上一段/下一段）练习文本跟随落点所在段落
  useEffect(() => {
    if (!ready || !region || !ordered.length) return
    const index = segmentIndexAt(ordered, region.start)
    if (index >= 0 && index !== activeIndex) setActiveIndex(index)
  }, [ready, region?.start, region?.end])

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

  return {
    activeIndex,
    activeSegment,
    targetText,
    totalChars,
    typedCount,
    typedValue,
    wpm,
    elapsed,
    completionPercent,
    completedRounds,
    roundCompleted,
    ready,
    completed,
    finishedEarly,
    saving,
    error,
    hintLevel,
    hintToken,
    focused,
    flash,
    flashCount,
    revealedIds,
    setFocused,
    handleInputChange,
    savePosition,
    reset,
    browseTo,
    selectSegmentById,
    finishEarly,
    showHint,
  }
}
