import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { AudioLines, Check, Eye, EyeOff, FolderOpen, HardDrive, Keyboard, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { themes, applyTheme, currentTheme, saveAppearance, soundsEnabled } from '../utils/appearance'
import Modal from './Modal'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import { PLAYBACK_RATES } from '../utils/playback'
import { DEFAULT_SHORTCUTS, formatShortcut, hasShortcutConflict, isModifierOnlyShortcut, shortcutFromEvent } from '../utils/shortcuts'
import type { AppSettings, DataDirInfo, RelocateProgress, ShortcutAction } from '../types'

const SETTINGS_SECTIONS = [
  { id: 'general', icon: SlidersHorizontal },
  { id: 'speech', icon: AudioLines },
  { id: 'practice', icon: Keyboard },
  { id: 'data', icon: HardDrive },
] as const

type SettingsSection = typeof SETTINGS_SECTIONS[number]['id']

const SHORTCUT_GROUPS = [
  {
    title: 'settings.shortcutsPractice',
    items: [
      ['practiceReplay', 'settings.shortcutPracticeReplay'],
      ['practicePlayPause', 'settings.shortcutPracticePlayPause'],
      ['practiceSeekBackward', 'settings.shortcutPracticeSeekBackward'],
      ['practiceSeekForward', 'settings.shortcutPracticeSeekForward'],
      ['practiceHint', 'settings.shortcutPracticeHint'],
      ['practiceFinish', 'settings.shortcutPracticeFinish'],
      ['practiceExit', 'settings.shortcutPracticeExit'],
    ],
  },
  {
    title: 'settings.shortcutsEditor',
    items: [
      ['editorPlayPause', 'settings.shortcutEditorPlayPause'],
      ['editorReplay', 'settings.shortcutEditorReplay'],
      ['editorSeekBackward', 'settings.shortcutEditorSeekBackward'],
      ['editorSeekForward', 'settings.shortcutEditorSeekForward'],
      ['editorSeekBackwardFine', 'settings.shortcutEditorSeekBackwardFine'],
      ['editorSeekForwardFine', 'settings.shortcutEditorSeekForwardFine'],
      ['editorUndo', 'settings.shortcutEditorUndo'],
    ],
  },
] as const

export default function SettingsModal({ speech, onClose }: { speech: boolean; onClose: () => void }) {
  const { settings, setSettings } = useAppStore()
  const t = useT()
  const [activeSection, setActiveSection] = useState<SettingsSection>(speech ? 'speech' : 'general')
  const [theme, setTheme] = useState(currentTheme)
  const [sound, setSound] = useState(soundsEnabled)
  useEffect(() => {
    applyTheme(theme)
    return () => applyTheme(currentTheme())
  }, [theme])
  const [draft, setDraft] = useState<AppSettings>({ ...settings })
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dataDir, setDataDir] = useState<DataDirInfo | null>(null)
  const [relocating, setRelocating] = useState(false)
  const [relocateProgress, setRelocateProgress] = useState<RelocateProgress | null>(null)
  const [recordingAction, setRecordingAction] = useState<ShortcutAction | null>(null)
  const isQwen = draft.provider === 'qwen'
  const isLocal = draft.provider === 'local'
  const activeKey = isQwen ? draft.qwenApiKey : draft.apiKey
  const providerName = isQwen ? t('settings.providerQwen') : isLocal ? t('settings.providerLocal') : 'Groq'

  const shortcutConflict = hasShortcutConflict(draft.shortcuts, 'practice') || hasShortcutConflict(draft.shortcuts, 'editor')

  // 组合键在主键按下时录制，单独修饰键在松开时录制，避免 Ctrl 被提前提交
  const captureShortcut = (event: ReactKeyboardEvent<HTMLButtonElement>, action: ShortcutAction, onRelease = false) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    const binding = shortcutFromEvent(event.nativeEvent)
    if (!binding || isModifierOnlyShortcut(binding) !== onRelease) return
    setDraft((current) => ({ ...current, shortcuts: { ...current.shortcuts, [action]: binding } }))
    setRecordingAction(null)
  }

  useEffect(() => {
    void window.api.getDataDir().then(setDataDir).catch(() => setDataDir(null))
    return window.api.onRelocateProgress(setRelocateProgress)
  }, [])

  const relocate = async () => {
    setError('')
    const target = await window.api.chooseDataLocation()
    if (!target) return
    setRelocating(true)
    setRelocateProgress({ phase: 'copy', progress: 0, message: t('settings.preparingRelocation') })
    try {
      const result = await window.api.relocateData(target)
      // 迁移成功后主进程会自动重启，界面停在进度状态即可
      if (result.warning) setError(result.warning)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('settings.relocateFailed'))
      setRelocating(false)
      setRelocateProgress(null)
      const latest = await window.api.getDataDir().catch(() => null)
      if (latest) setDataDir(latest)
    }
  }

  const updateActiveKey = (value: string) => {
    setDraft(isQwen ? { ...draft, qwenApiKey: value } : { ...draft, apiKey: value })
  }

  const save = async () => {
    if (shortcutConflict) return
    setSaving(true)
    setError('')
    try {
      await window.api.saveSettings(draft)
      saveAppearance(theme, sound)
      setSettings({ ...draft, apiKey: draft.apiKey.trim(), qwenApiKey: draft.qwenApiKey.trim() })
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('settings.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={t('settings.title')} closeDisabled={saving || relocating} onClose={onClose} width="max-w-3xl">
      <div className="flex h-[min(445px,63vh)]">
        <nav className="w-48 space-y-1 border-r border-line bg-canvas p-3">
          {SETTINGS_SECTIONS.map(({ id, icon: Icon }) =>
            <button key={id} className="btn-quiet w-full justify-start" aria-pressed={activeSection === id}
              disabled={relocating} onClick={() => setActiveSection(id)}><Icon size={16} />{t(`ui.${id}`)}</button>)}
        </nav>
        <div key={activeSection} className="settings-pane min-w-0 flex-1 overflow-y-auto px-7 py-3">
          {activeSection === 'general' && <>
            <label>{t('app.language')}
              <select className="field" value={draft.locale} onChange={e => setDraft({ ...draft, locale: e.target.value === 'zh' ? 'zh' : 'en' })}>
                <option value="zh">简体中文</option><option value="en">English</option>
              </select>
            </label>
            <div>{t('ui.theme')}
              <div className="flex rounded-lg border border-line p-0.5">
                {themes.map(key => <button key={key} aria-pressed={theme === key} onClick={() => setTheme(key)} className="btn-quiet">{t(`ui.${key}`)}</button>)}
              </div>
            </div>
          </>}
          {activeSection === 'speech' && <>
            <label>{t('settings.engine')}
              <select className="field" value={draft.provider} onChange={e => {
                setShowKey(false)
                setDraft({ ...draft, provider: e.target.value as AppSettings['provider'] })
              }}>
                <option value="local">{t('settings.providerLocal')} · Whisper</option>
                <option value="groq">Groq Whisper</option>
                <option value="qwen">{t('settings.providerQwen')}</option>
              </select>
            </label>
            {!isLocal ? (
              <SettingsCard title={t('settings.apiKey', { provider: providerName })}>
                <div className="relative">
                  <input
                    aria-label={t('settings.apiKey', { provider: providerName })}
                    type={showKey ? 'text' : 'password'}
                    value={activeKey}
                    onChange={(event) => updateActiveKey(event.target.value)}
                    placeholder={isQwen ? 'sk-…' : 'gsk_…'}
                    autoComplete="off"
                    className="w-full rounded-lg border border-line bg-canvas px-4 py-3 pr-11 font-mono text-sm text-ink placeholder:text-muted focus:border-accent focus:bg-sheet"
                  />
                  <button aria-label={t('settings.apiKey', { provider: providerName })} aria-pressed={showKey} className="icon-btn absolute right-1.5 top-1.5" onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                </div>
                <p className="mt-3 text-xs leading-5 text-muted">{isQwen ? t('settings.qwenHint') : t('settings.groqHint')}</p>
              </SettingsCard>
            ) : (
              <SettingsCard title={t('settings.localModel')}>
                <div className="grid grid-cols-2 gap-3">
                  {(['base.en', 'small.en'] as const).map((model) => (
                    <button key={model} onClick={() => setDraft({ ...draft, localModel: model })} className={`rounded-lg border px-3 py-2.5 text-left transition ${draft.localModel === model ? 'border-accent bg-soft text-accent' : 'border-line text-muted'}`}><span className="block font-mono text-sm font-semibold">{model}</span><span className="mt-1 block text-xs">{model === 'base.en' ? t('settings.modelFast') : t('settings.modelAccurate')}</span></button>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-5 text-muted">{t('settings.localHint')}</p>
              </SettingsCard>
            )}
          </>}
          {activeSection === 'practice' && <>
            <label>{t('settings.playbackRate')}
              <select className="field" value={draft.playbackRate} onChange={e => setDraft({ ...draft, playbackRate: Number(e.target.value) })}>
                {PLAYBACK_RATES.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
              </select>
            </label>
            <label>{t('settings.strictCase')}<input type="checkbox" checked={draft.strictCase} onChange={e => setDraft({ ...draft, strictCase: e.target.checked })} /></label>
            <label>{t('ui.sound')}<input type="checkbox" checked={sound} onChange={e => setSound(e.target.checked)} /></label>
            <details>
              <summary className="cursor-pointer py-4 font-medium">{t('settings.shortcuts')}</summary>
              {SHORTCUT_GROUPS.map((group) => (
                <SettingsCard key={group.title} title={t(group.title)}>
                  <div className="divide-y divide-line">
                    {group.items.map(([action, label]) => (
                      <div key={action} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                        <span className="text-xs text-ink">{t(label)}</span>
                        <button
                          type="button"
                          data-shortcut-recorder={recordingAction === action ? true : undefined}
                          onClick={() => setRecordingAction(action)}
                          onBlur={() => setRecordingAction(null)}
                          onKeyDown={(event) => { if (recordingAction === action) captureShortcut(event, action) }}
                          onKeyUp={(event) => { if (recordingAction === action) captureShortcut(event, action, true) }}
                          className={`min-w-28 shrink-0 rounded-lg border px-3 py-1.5 text-right font-mono text-[11px] transition ${recordingAction === action ? 'border-accent bg-soft text-accent' : 'border-line bg-canvas text-muted hover:border-accent hover:text-ink'}`}
                        >{recordingAction === action ? t('settings.recordingShortcut') : formatShortcut(draft.shortcuts[action])}</button>
                      </div>
                    ))}
                  </div>
                </SettingsCard>
              ))}

              <button className="btn-secondary mt-4" onClick={() => setDraft({ ...draft, shortcuts: { ...DEFAULT_SHORTCUTS } })}><RotateCcw size={14} />{t('settings.resetShortcuts')}</button>
            </details>
          </>}
            {activeSection === 'data' && (
              <SettingsCard title={t('settings.dataDir')} description={t('settings.relocateHint')}>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 rounded-lg bg-soft px-3 py-2.5 text-muted">
                    <p className="break-all font-mono text-[11px] leading-5">{dataDir?.dir ?? t('settings.reading')}</p>
                    <p className="mt-1 text-xs leading-4">{dataDir?.custom ? t('settings.customLocation') : t('settings.defaultLocation')}</p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-2">
                    <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void window.api.openDataDir()} disabled={relocating}><FolderOpen size={14} />{t('settings.openFolder')}</button>
                    <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void relocate()} disabled={relocating}>{relocating ? t('settings.relocating') : t('settings.changeLocation')}</button>
                  </div>
                </div>
                {relocating && relocateProgress && (
                  <div className="mt-4">
                    <div className="h-1.5 overflow-hidden rounded-full bg-canvas">
                      <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${relocateProgress.progress}%` }} />
                    </div>
                    <p className="mt-1.5 text-xs text-muted">{relocateProgress.message}</p>
                  </div>
                )}
              </SettingsCard>
            )}

        </div>
      </div>
      <footer className="flex items-center justify-end gap-3 border-t border-line px-6 py-4">
        {(error || shortcutConflict) && <p role="alert" className="mr-auto text-xs text-danger">{error || t('settings.shortcutConflict')}</p>}
        <button className="btn-secondary" disabled={saving || relocating} onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn-accent min-w-24" onClick={() => void save()} disabled={saving || relocating || shortcutConflict}>{saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}{t('settings.save')}</button>
      </footer>
    </Modal>
  )
}

function SettingsCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="py-5">
      <div className="mb-4">
        <h4 className="text-sm font-semibold text-ink">{title}</h4>
        {description && <p className="mt-1 text-xs leading-5 text-muted">{description}</p>}
      </div>
      {children}
    </section>
  )
}
