import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, Headphones, Loader2, RotateCcw, Target } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import WaveformPlayer, { type WaveformPlayerHandle } from './WaveformPlayer'
import Modal from './Modal'
import type { ShortcutAction } from '../types'
import { isModifierOnlyShortcut, matchesShortcut } from '../utils/shortcuts'
import DictationHeader from './practice/DictationHeader'
import DictationSlots from './practice/DictationSlots'
import DictationFooter from './practice/DictationFooter'
import { useDictationSession } from '../hooks/useDictationSession'

const PRACTICE_ACTIONS = ['practiceExit', 'practicePlayPause', 'practiceReplay', 'practiceSeekBackward', 'practiceSeekForward', 'practiceHint', 'practiceFinish'] as const

export default function DictationArena() {
  const { currentProject: project, segments, region, setRegion, setView, settings } = useAppStore()
  const t = useT()
  const playerRef = useRef<WaveformPlayerHandle>(null)
  const pendingModifierRef = useRef<{ action: ShortcutAction; code: string; used: boolean } | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [playbackRate, setPlaybackRate] = useState(settings.playbackRate)
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)
  const [resetting, setResetting] = useState(false)

  const ordered = useMemo(() => [...segments].sort((a, b) => a.seq_index - b.seq_index), [segments])
  const session = useDictationSession({ project, ordered, region, setRegion, settings, playerRef, inputRef })

  const openResetConfirm = useCallback(() => {
    playerRef.current?.pause()
    inputRef.current?.blur()
    pendingModifierRef.current = null
    setResetConfirmOpen(true)
  }, [])

  const closeResetConfirm = useCallback(() => {
    if (!resetting) setResetConfirmOpen(false)
  }, [resetting])

  const confirmReset = async () => {
    setResetting(true)
    const succeeded = await session.reset()
    if (succeeded) setResetConfirmOpen(false)
    setResetting(false)
  }

  const exitPractice = useCallback(async () => {
    await session.savePosition()
    window.api.setFullScreen(false)
    setView('editor')
  }, [session.savePosition, setView])

  // 进入练习页即系统全屏；离开时恢复窗口
  useEffect(() => {
    window.api.setFullScreen(true)
    return () => { window.api.setFullScreen(false) }
  }, [])

  useEffect(() => {
    const shortcuts = settings.shortcuts
    const runShortcut = (action: ShortcutAction) => {
      if (action === 'practiceExit') void exitPractice()
      else if (action === 'practicePlayPause') playerRef.current?.toggle()
      else if (action === 'practiceReplay') playerRef.current?.restart()
      else if (action === 'practiceSeekBackward') playerRef.current?.seek(-3)
      else if (action === 'practiceSeekForward') playerRef.current?.seek(3)
      else if (action === 'practiceHint') session.showHint()
      else if (action === 'practiceFinish') session.finishEarly()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.('[data-shortcut-recorder]')) return
      if (resetConfirmOpen) {
        if (event.key === 'Escape' && !resetting) {
          event.preventDefault()
          setResetConfirmOpen(false)
        }
        return
      }
      const pending = pendingModifierRef.current
      if (pending) {
        if (pending.code === event.code) {
          event.preventDefault()
          return
        }
        pending.used = true
      }
      const action = PRACTICE_ACTIONS.find((item) => matchesShortcut(event, shortcuts[item]))
      if (!action) return
      event.preventDefault()
      if (isModifierOnlyShortcut(shortcuts[action])) {
        if (!event.repeat) pendingModifierRef.current = { action, code: event.code, used: false }
        return
      }
      if (action === 'practicePlayPause' && event.repeat) return
      runShortcut(action)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (resetConfirmOpen) {
        pendingModifierRef.current = null
        return
      }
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
  }, [settings.shortcuts, session.finishEarly, session.showHint, exitPractice, resetConfirmOpen, resetting])

  if (!project) return null

  return (
    <div className="fixed inset-0 z-50 flex h-full flex-col overflow-hidden bg-[#0b1020] text-white">
      <DictationHeader
        projectTitle={project.title}
        activeSegment={session.activeSegment ?? null}
        activeIndex={session.activeIndex}
        total={ordered.length}
        typedCount={session.typedCount}
        totalChars={session.totalChars}
        elapsed={session.elapsed}
        completionPercent={session.completionPercent}
        canPrev={session.activeIndex > 0}
        canNext={session.activeIndex < ordered.length - 1}
        resetDisabled={!session.ready || ordered.length === 0 || resetting}
        onExit={exitPractice}
        onReset={openResetConfirm}
        onPrev={() => session.browseTo(session.activeIndex - 1)}
        onNext={() => session.browseTo(session.activeIndex + 1)}
      />

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="mx-auto flex min-h-0 w-full max-w-none flex-1 flex-col gap-3 px-6 pb-3 pt-4">
          <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.55fr)_minmax(380px,0.9fr)] gap-4">
            <WaveformPlayer
              ref={playerRef}
              project={project}
              segments={ordered}
              region={region}
              activeSegmentId={session.activeSegment?.id ?? null}
              revealedIds={session.revealedIds}
              revealAll={session.completed}
              onSelectSegment={session.selectSegmentById}
              playbackRate={playbackRate}
              onPlaybackRateChange={setPlaybackRate}
            />

            <section className="glass-panel relative flex min-h-0 flex-col overflow-hidden" onClick={() => inputRef.current?.focus()}>
              <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-white/85"><Headphones size={15} className="text-accent" />{t('practice.listen')}</div>
                <div className="flex items-center gap-2">
                  {ordered.length > 0 && <span className="text-[10px] text-white/50">{t('practice.segmentProgress', { index: session.activeIndex + 1, total: ordered.length })}</span>}
                </div>
              </div>
              <div className="h-0.5 bg-white/10"><div className="h-full bg-mint transition-all duration-300" style={{ width: `${session.totalChars ? (session.typedCount / session.totalChars) * 100 : 0}%` }} /></div>

              {!session.ready ? (
                <div className="flex flex-1 items-center justify-center gap-2 text-xs text-white/60"><Loader2 size={16} className="animate-spin" />{t('practice.loadingProgress')}</div>
              ) : session.activeSegment ? (
                <DictationSlots
                  targetText={session.targetText}
                  typedValue={session.typedValue}
                  typedCount={session.typedCount}
                  completed={session.completed}
                  flash={session.flash}
                  flashCount={session.flashCount}
                  focused={session.focused}
                  hintLevel={session.hintLevel}
                  hintToken={session.hintToken}
                  inputRef={inputRef}
                  onFocus={() => session.setFocused(true)}
                  onBlur={() => session.setFocused(false)}
                  onChange={session.handleInputChange}
                />
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-10 text-center"><Target size={28} className="text-white/40" /><p className="mt-4 text-sm font-semibold">{t('practice.noSegmentTitle')}</p><p className="mt-2 text-xs text-white/55">{t('practice.noSegmentHint')}</p><button className="mt-5 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/20" onClick={exitPractice}>{t('practice.backToSelect')}</button></div>
              )}

              {session.completed && (
                <div className="glass-panel absolute inset-x-6 bottom-6 z-10 flex items-center justify-between p-5">
                  <div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-mint"><CheckCircle2 size={23} /></div><div><p className="text-sm font-bold">{session.finishedEarly ? t('practice.recorded') : t('practice.completed')}</p><p className="mt-1 text-xs text-white/60">{session.wpm} WPM{session.saving && <span className="ml-2 inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" />{t('practice.saving')}</span>}</p></div></div>
                  <div className="flex gap-2">
                    <button className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-medium text-white transition hover:bg-white/20" onClick={(event) => { event.stopPropagation(); session.reset() }}><RotateCcw size={14} />{t('practice.practiceAgain')}</button>
                    {session.activeIndex < ordered.length - 1 && <button className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#0b1020] transition hover:bg-white/85" onClick={(event) => { event.stopPropagation(); session.browseTo(session.activeIndex + 1) }}>{t('practice.nextSegment')}<ArrowRight size={14} /></button>}
                  </div>
                </div>
              )}
              {session.error && <div className="absolute inset-x-6 top-14 rounded-lg bg-red-400/20 px-3 py-2 text-center text-xs text-red-100">{session.error}</div>}
            </section>
          </div>

          <DictationFooter />
        </div>
      </div>

      {resetConfirmOpen && (
        <Modal title={t('practice.resetConfirmTitle')} description={t('practice.resetConfirmDesc')} onClose={closeResetConfirm} closeDisabled={resetting} width="max-w-md">
          {session.error && <div className="px-6 py-4 text-sm text-red-600">{session.error}</div>}
          <footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4">
            <button type="button" className="btn-secondary" autoFocus disabled={resetting} onClick={closeResetConfirm}>{t('common.cancel')}</button>
            <button type="button" className="btn-accent" disabled={resetting} onClick={() => void confirmReset()}>
              {resetting ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
              {resetting ? t('practice.resetting') : t('practice.resetConfirmAction')}
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
