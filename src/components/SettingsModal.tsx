import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { AudioLines, Check, Eye, EyeOff, FolderOpen, HardDrive, Keyboard, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react'
import Modal from './Modal'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import { PLAYBACK_RATES } from '../utils/playback'
import { DEFAULT_SHORTCUTS, formatShortcut, hasShortcutConflict, isModifierOnlyShortcut, shortcutFromEvent } from '../utils/shortcuts'
import type { AppSettings, DataDirInfo, RelocateProgress, ShortcutAction } from '../types'

const SETTINGS_SECTIONS = [
  { id: 'recognition', icon: AudioLines, title: 'settings.sectionRecognition', description: 'settings.sectionRecognitionDesc' },
  { id: 'playback', icon: SlidersHorizontal, title: 'settings.sectionPlayback', description: 'settings.sectionPlaybackDesc' },
  { id: 'shortcuts', icon: Keyboard, title: 'settings.sectionShortcuts', description: 'settings.sectionShortcutsDesc' },
  { id: 'data', icon: HardDrive, title: 'settings.sectionData', description: 'settings.sectionDataDesc' },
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
      ['editorPlayPauseIdle', 'settings.shortcutEditorPlayPauseIdle'],
      ['editorReplay', 'settings.shortcutEditorReplay'],
      ['editorSeekBackward', 'settings.shortcutEditorSeekBackward'],
      ['editorSeekForward', 'settings.shortcutEditorSeekForward'],
      ['editorSeekBackwardFine', 'settings.shortcutEditorSeekBackwardFine'],
      ['editorSeekForwardFine', 'settings.shortcutEditorSeekForwardFine'],
    ],
  },
] as const

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const { settings, setSettings } = useAppStore()
  const t = useT()
  const [activeSection, setActiveSection] = useState<SettingsSection>('recognition')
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
  const activeMeta = SETTINGS_SECTIONS.find((section) => section.id === activeSection) ?? SETTINGS_SECTIONS[0]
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
      setSettings({ ...draft, apiKey: draft.apiKey.trim(), qwenApiKey: draft.qwenApiKey.trim() })
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('settings.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={t('settings.title')} description={t('settings.desc')} onClose={onClose} width="max-w-4xl">
      <div className="flex h-[min(620px,68vh)]">
        <aside className="w-44 shrink-0 border-r border-[#eceef3] bg-[#fafbfc] p-3">
          <nav aria-label={t('settings.title')} className="space-y-1">
            {SETTINGS_SECTIONS.map((section) => {
              const Icon = section.icon
              const active = activeSection === section.id
              return (
                <button
                  key={section.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveSection(section.id)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs transition ${active ? 'bg-[#eef0ff] font-semibold text-accent' : 'text-muted hover:bg-[#f0f1f5] hover:text-ink'}`}
                ><Icon size={16} className="shrink-0" /><span>{t(section.title)}</span></button>
              )
            })}
          </nav>
        </aside>

        <div role="region" aria-label={t(activeMeta.title)} className="min-w-0 flex-1 overflow-y-auto bg-canvas/60 px-6 py-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-ink">{t(activeMeta.title)}</h3>
              <p className="mt-1 text-xs leading-5 text-muted">{t(activeMeta.description)}</p>
              {activeSection === 'shortcuts' && <p className="mt-1 text-xs leading-5 text-muted">{t('settings.shortcutsHint')}</p>}
            </div>
            {activeSection === 'shortcuts' && <button className="btn-secondary shrink-0 px-2.5 py-1.5 text-[11px]" onClick={() => { setRecordingAction(null); setDraft({ ...draft, shortcuts: { ...DEFAULT_SHORTCUTS } }) }}><RotateCcw size={13} />{t('settings.resetShortcuts')}</button>}
          </div>

          <div className="mt-5 space-y-4">
            {activeSection === 'recognition' && (
              <>
                <SettingsCard title={t('settings.engine')}>
                  <div className="grid grid-cols-3 gap-3">
                    <ProviderButton title="Groq Whisper" description={t('settings.groqTag')} selected={!isQwen && !isLocal} onClick={() => setDraft({ ...draft, provider: 'groq' })} />
                    <ProviderButton title={t('settings.providerQwen')} description={t('settings.qwenTag')} selected={isQwen} onClick={() => setDraft({ ...draft, provider: 'qwen' })} />
                    <ProviderButton title={t('settings.providerLocal')} description={t('settings.localTag')} selected={isLocal} onClick={() => setDraft({ ...draft, provider: 'local' })} />
                  </div>
                  <p className="mt-3 text-xs leading-5 text-muted">{t('settings.engineHint')}</p>
                </SettingsCard>

                {!isLocal ? (
                  <SettingsCard title={t('settings.apiKey', { provider: providerName })}>
                    <div className="relative">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={activeKey}
                        onChange={(event) => updateActiveKey(event.target.value)}
                        placeholder={isQwen ? 'sk-…' : 'gsk_…'}
                        autoComplete="off"
                        className="w-full rounded-xl border border-[#dfe3eb] bg-[#fafbfc] px-4 py-3 pr-11 font-mono text-sm text-ink placeholder:text-[#b0b6c3] focus:border-accent focus:bg-white"
                      />
                      <button className="icon-btn absolute right-1.5 top-1.5" onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                    </div>
                    <p className="mt-3 text-xs leading-5 text-muted">{isQwen ? t('settings.qwenHint') : t('settings.groqHint')}</p>
                  </SettingsCard>
                ) : (
                  <SettingsCard title={t('settings.localModel')}>
                    <div className="grid grid-cols-2 gap-3">
                      {(['base.en', 'small.en'] as const).map((model) => (
                        <button key={model} onClick={() => setDraft({ ...draft, localModel: model })} className={`rounded-lg border px-3 py-2.5 text-left transition ${draft.localModel === model ? 'border-accent bg-[#f0f2ff] text-accent' : 'border-[#e3e6ec] text-muted'}`}><span className="block font-mono text-sm font-semibold">{model}</span><span className="mt-1 block text-[10px]">{model === 'base.en' ? t('settings.modelFast') : t('settings.modelAccurate')}</span></button>
                      ))}
                    </div>
                    <p className="mt-3 text-xs leading-5 text-muted">{t('settings.localHint')}</p>
                  </SettingsCard>
                )}
              </>
            )}

            {activeSection === 'playback' && (
              <SettingsCard title={t('settings.playbackRate')}>
                <div className="grid grid-cols-4 gap-2">
                  {PLAYBACK_RATES.map((rate) => (
                    <button key={rate} onClick={() => setDraft({ ...draft, playbackRate: rate })} className={`rounded-lg border px-2 py-2 text-xs font-semibold transition ${draft.playbackRate === rate ? 'border-accent bg-[#f0f2ff] text-accent' : 'border-[#e4e7ed] text-muted hover:text-ink'}`}>{rate}x</button>
                  ))}
                </div>
                <div className="mt-5 border-t border-[#eef0f4] pt-5">
                  <Toggle label={t('settings.strictCase')} description={t('settings.strictCaseDesc')} checked={draft.strictCase} onChange={(strictCase) => setDraft({ ...draft, strictCase })} />
                </div>
              </SettingsCard>
            )}

            {activeSection === 'shortcuts' && SHORTCUT_GROUPS.map((group) => (
              <SettingsCard key={group.title} title={t(group.title)}>
                <div className="divide-y divide-[#eef0f4]">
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
                        className={`min-w-28 shrink-0 rounded-lg border px-3 py-1.5 text-right font-mono text-[11px] transition ${recordingAction === action ? 'border-accent bg-[#f0f2ff] text-accent' : 'border-[#dfe3eb] bg-[#fafbfc] text-muted hover:border-accent hover:text-ink'}`}
                      >{recordingAction === action ? t('settings.recordingShortcut') : formatShortcut(draft.shortcuts[action])}</button>
                    </div>
                  ))}
                </div>
              </SettingsCard>
            ))}
            {activeSection === 'shortcuts' && shortcutConflict && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{t('settings.shortcutConflict')}</p>}

            {activeSection === 'data' && (
              <SettingsCard title={t('settings.dataDir')} description={t('settings.relocateHint')}>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 rounded-lg bg-[#f3f7f5] px-3 py-2.5 text-[#52806d]">
                    <p className="break-all font-mono text-[11px] leading-5">{dataDir?.dir ?? t('settings.reading')}</p>
                    <p className="mt-1 text-[10px] leading-4">{dataDir?.custom ? t('settings.customLocation') : t('settings.defaultLocation')}</p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-2">
                    <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void window.api.openDataDir()} disabled={relocating}><FolderOpen size={14} />{t('settings.openFolder')}</button>
                    <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void relocate()} disabled={relocating}>{relocating ? t('settings.relocating') : t('settings.changeLocation')}</button>
                  </div>
                </div>
                {relocating && relocateProgress && (
                  <div className="mt-4">
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#dcebe4]">
                      <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${relocateProgress.progress}%` }} />
                    </div>
                    <p className="mt-1.5 text-[10px] text-[#52806d]">{relocateProgress.message}</p>
                  </div>
                )}
              </SettingsCard>
            )}
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>}
          </div>
        </div>
      </div>
      <footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4">
        <button className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn-accent min-w-24" onClick={() => void save()} disabled={saving || relocating || shortcutConflict}>{saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}{t('settings.save')}</button>
      </footer>
    </Modal>
  )
}

function SettingsCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-[#e8eaf0] bg-white p-5 shadow-card">
      <div className="mb-4">
        <h4 className="text-sm font-semibold text-ink">{title}</h4>
        {description && <p className="mt-1 text-xs leading-5 text-muted">{description}</p>}
      </div>
      {children}
    </section>
  )
}

function ProviderButton({ title, description, selected, onClick }: { title: string; description: string; selected: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`rounded-xl border p-3 text-left transition ${selected ? 'border-accent bg-[#f3f4ff] ring-1 ring-accent' : 'border-[#e3e6ec] bg-white hover:border-[#c9cfdb]'}`}>
      <div className="flex items-center justify-between"><span className={`text-sm font-semibold ${selected ? 'text-accent' : 'text-ink'}`}>{title}</span>{selected && <Check size={15} className="text-accent" />}</div>
      <p className="mt-1 break-all font-mono text-[10px] text-muted">{description}</p>
    </button>
  )
}

function Toggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div><p className="text-sm font-medium">{label}</p><p className="mt-1 text-xs leading-5 text-muted">{description}</p></div>
      <button role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-accent' : 'bg-[#d9dde5]'}`}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition ${checked ? 'left-6' : 'left-1'}`} /></button>
    </div>
  )
}
