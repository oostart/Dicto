import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, BookOpenCheck, CheckCircle2, Flag, Keyboard, Lightbulb, Loader2, Maximize, Minimize, Repeat1, RotateCcw, History, Video, VideoOff } from 'lucide-react'
import { PLAYBACK_RATES, isVisualSource } from '../utils/playback'
import { formatTime } from '../utils/format'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import WaveformPlayer, { type WaveformPlayerHandle } from './WaveformPlayer'
import Modal from './Modal'
import type { ShortcutAction } from '../types'
import { isModifierOnlyShortcut, matchesShortcut } from '../utils/shortcuts'
import DictationSlots from './practice/DictationSlots'
import DictationFooter from './practice/DictationFooter'
import { useDictationSession } from '../hooks/useDictationSession'

const PRACTICE_ACTIONS = ['practiceExit', 'practicePlayPause', 'practiceReplay', 'practiceSeekBackward', 'practiceSeekForward', 'practiceHint', 'practiceFinish'] as const

export default function DictationArena() {
  const [sessionId, setSessionId] = useState(0)
  return <Arena key={sessionId} resume={() => setSessionId(id => id + 1)} />
}

function Arena({ resume }: { resume: () => void }) {
  const { view, fromLibrary, goLibrary, openProject, currentProject: project, segments, region, setRegion, setView, settings } = useAppStore()
  const t = useT()
  const playerRef = useRef<WaveformPlayerHandle>(null)
  const pendingModifierRef = useRef<{ action: ShortcutAction; code: string; used: boolean } | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [playbackRate, setPlaybackRate] = useState(settings.playbackRate)
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)
  const [resetting, setResetting] = useState(false)

  const review = view === 'review'
  const [loop, setLoop] = useState(false)
  const [hideVideo, setHideVideo] = useState(false)
  const [full, setFull] = useState(false)
  const [help, setHelp] = useState(false)
  useEffect(() => setPlaybackRate(settings.playbackRate), [settings.playbackRate])
  const [launchError, setLaunchError] = useState('')
  const ordered = useMemo(() => [...segments].sort((a, b) => a.seq_index - b.seq_index), [segments])
  const session = useDictationSession({ resumeSaved: fromLibrary, review, project, ordered, region, setRegion, settings, playerRef, inputRef })

  const openResetConfirm = useCallback(() => {
    playerRef.current?.pause()
    inputRef.current?.blur()
    pendingModifierRef.current = null
    setResetConfirmOpen(true)
  }, [])

  const closeResetConfirm = useCallback(() => {
    if (!resetting) {
      setResetConfirmOpen(false)
      inputRef.current?.focus()
    }
  }, [resetting])

  const confirmReset = async () => {
    setResetting(true)
    const succeeded = await session.reset()
    if (succeeded) setResetConfirmOpen(false)
    setResetting(false)
  }

  const exitPractice = useCallback(async () => {
    await session.savePosition()
    if (fromLibrary) goLibrary()
    else setView('editor')
  }, [session.savePosition, fromLibrary, goLibrary, setView])

  useEffect(() => {
    if (!full) return
    window.api.setFullScreen(true)
    return () => { window.api.setFullScreen(false) }
  }, [full])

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
      if (document.querySelector('dialog[open]')) return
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
      if (document.querySelector('dialog[open]')) {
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

  const active = session.ready && session.activeSegment && !session.completed
  const position = (n: number) => String(n).padStart(2, '0')
  return (
    <div className="practice-room" onMouseDown={event => {
      if ((event.target as HTMLElement).closest('button') && !resetConfirmOpen) {
        event.preventDefault()
        inputRef.current?.focus()
      }
    }}>
      <div className="rail">
        <h1>{review && t('studio.review') + ' · '}{project.title}</h1>
        {active && <span className="whitespace-nowrap font-mono text-[13px] text-muted">{position(session.activeIndex + 1)} / {position(ordered.length)}</span>}
        <div className="flex-1" />
        {active && <>
          {project.source_url && isVisualSource(project.source_path) &&
            <button className="icon-btn" title={hideVideo ? t('ui.show') : t('ui.hide')} onClick={() => setHideVideo(!hideVideo)}>
              {hideVideo ? <Video size={17} /> : <VideoOff size={17} />}
            </button>}
          <button className="icon-btn" title={t('settings.shortcuts')} aria-expanded={help} onClick={() => setHelp(!help)}><Keyboard size={19} /></button>
        </>}
        <button className="icon-btn" title={full ? t('ui.restore') : t('ui.full')} onClick={() => setFull(!full)}>
          {full ? <Minimize size={17} /> : <Maximize size={17} />}
        </button>
      </div>
      {active && help && <DictationFooter />}
      {session.error && <div role="alert" className="text-center text-sm text-danger">{session.error}</div>}
      {!session.ready ? <p className="m-auto text-sm text-muted">{t('practice.loadingProgress')}</p> :
        session.completed ? (
          <section className="m-auto flex w-full max-w-xl flex-col items-center gap-6 text-center">
            <CheckCircle2 size={40} className="text-accent" />
            <h2 className="text-2xl font-semibold">{session.finishedEarly ? t('practice.recorded') : t('practice.completed')}</h2>
            {!session.stats.chars && session.roundCompleted ?
              <p className="text-sm text-muted">{t('studio.progress', { done: ordered.length, total: ordered.length })} · {t('library.practiceRounds', { count: session.completedRounds })}</p> :
              <div className="grid w-full grid-cols-3 gap-y-6 border-y border-line py-6">
                {([[t('practice.correctChars'), session.stats.chars], ['WPM', session.stats.wpm], [t('practice.elapsed'), formatTime(session.elapsed)],
                  [t('studio.finishCount'), session.stats.done], [t('studio.cleanMetric'), session.stats.clean], [t('studio.reviewMetric'), session.stats.review]] as const)
                  .map(([label, n]) => <div key={label}><p className="text-2xl font-medium tabular-nums">{n}</p><span className="text-xs text-muted">{label}</span></div>)}
              </div>}
            <div className="flex flex-wrap justify-center gap-2">
              {session.finishedEarly && !review && <button className="btn-secondary" disabled={session.saving} onClick={resume}>{t('studio.continue')}</button>}
              <button className="btn-secondary" disabled={session.saving || resetting} onClick={() => session.roundCompleted || review ? confirmReset() : openResetConfirm()}>
                <RotateCcw size={14} />{review ? t('studio.again') : t('practice.practiceAgain')}
              </button>
              {!review && session.stats.review > 0 &&
                <button className="btn-secondary" disabled={session.saving} onClick={() => openProject(project.id, 'review').catch(e => setLaunchError(String(e)))}><BookOpenCheck size={14} />{t('studio.review')}</button>}
              <button className="btn-accent" onClick={goLibrary}>{t('studio.exit')}<ArrowRight size={14} /></button>
            </div>
            {launchError && <p className="text-sm text-danger">{launchError}</p>}
          </section>
        ) : session.activeSegment && region ? <>
          <WaveformPlayer ref={playerRef} project={project} region={region} hideVideo={hideVideo} loop={loop && !resetConfirmOpen}
            previous={session.activeIndex ? () => session.browseTo(session.activeIndex - 1) : undefined}
            next={session.activeIndex < ordered.length - 1 ? () => session.browseTo(session.activeIndex + 1) : undefined}
            playbackRate={playbackRate}>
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
          </WaveformPlayer>
          <footer className="flex shrink-0 items-center justify-center gap-3 border-t border-line py-4">
            <select aria-label={t('ui.rate')} className="cursor-pointer bg-transparent text-sm tabular-nums text-muted"
              value={playbackRate} onChange={e => { setPlaybackRate(Number(e.target.value)); inputRef.current?.focus() }}>
              {PLAYBACK_RATES.map(rate => <option key={rate} value={rate}>{rate === 1 ? '1.0' : rate}×</option>)}
            </select>
            <button className="btn-quiet" onClick={() => playerRef.current?.restart()}><RotateCcw size={16} />{t('practice.replay')}</button>
            <button className="btn-quiet" aria-pressed={loop} onClick={() => { setLoop(!loop); if (!loop) playerRef.current?.restart() }}><Repeat1 size={17} />{t('studio.loop')}</button>
            <button className="btn-quiet" onClick={session.showHint}><Lightbulb size={16} />{t('practice.hint')}</button>
            <span className="h-4 border-l border-line" />
            <button className="icon-btn" title={t('practice.resetProgress')} onClick={openResetConfirm}><History size={15} /></button>
            <button className="icon-btn" title={t('practice.finish')} onClick={session.finishEarly}><Flag size={16} /></button>
          </footer>
        </> : <div className="m-auto text-center"><p>{t('practice.noSegmentTitle')}</p><button className="btn-secondary mt-4" onClick={exitPractice}>{t('practice.backToSelect')}</button></div>}
      {resetConfirmOpen && (
        <Modal title={review ? t('studio.resetReview') : t('practice.resetConfirmTitle')} description={review ? t('studio.resetReviewHint') : t('practice.resetConfirmDesc')} onClose={closeResetConfirm} closeDisabled={resetting} width="max-w-md">
          {session.error && <div className="px-6 py-4 text-sm text-danger">{session.error}</div>}
          <footer className="flex justify-end gap-3 border-t border-line bg-canvas px-6 py-4">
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
