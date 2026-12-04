import { useEffect, useState } from 'react'
import { AudioLines, Check, Cpu, Eye, EyeOff, FolderOpen, HardDrive, KeyRound, Loader2 } from 'lucide-react'
import Modal from './Modal'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import { PLAYBACK_RATES } from '../utils/playback'
import type { AppSettings, DataDirInfo, RelocateProgress } from '../types'

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const { settings, setSettings } = useAppStore()
  const t = useT()
  const [draft, setDraft] = useState<AppSettings>({ ...settings })
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dataDir, setDataDir] = useState<DataDirInfo | null>(null)
  const [relocating, setRelocating] = useState(false)
  const [relocateProgress, setRelocateProgress] = useState<RelocateProgress | null>(null)
  const [runtimeState, setRuntimeState] = useState<'hidden' | 'checking' | 'ready' | 'missing'>('hidden')
  const isQwen = draft.provider === 'qwen'
  const isLocal = draft.provider === 'local'
  const activeKey = isQwen ? draft.qwenApiKey : draft.apiKey
  const providerName = isQwen ? t('settings.providerQwen') : isLocal ? t('settings.providerLocal') : 'Groq'

  useEffect(() => {
    void window.api.getDataDir().then(setDataDir).catch(() => setDataDir(null))
    return window.api.onRelocateProgress(setRelocateProgress)
  }, [])

  // 本地识别组件只在 Windows 上自动安装，其他平台不展示这行状态
  useEffect(() => {
    if (!isLocal) {
      setRuntimeState('hidden')
      return
    }
    let active = true
    setRuntimeState('checking')
    void window.api.getLocalRuntimeStatus()
      .then((status) => {
        if (!active) return
        setRuntimeState(status.managed ? (status.ready ? 'ready' : 'missing') : 'hidden')
      })
      .catch(() => { if (active) setRuntimeState('hidden') })
    return () => { active = false }
  }, [isLocal])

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
    <Modal title={t('settings.title')} description={t('settings.desc')} onClose={onClose} width="max-w-2xl">
      <div className="max-h-[70vh] space-y-6 overflow-y-auto px-6 py-6">
        <section>
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><AudioLines size={16} className="text-accent" /> {t('settings.engine')}</div>
          <div className="grid grid-cols-3 gap-3">
            <ProviderButton title="Groq Whisper" description={t('settings.groqTag')} selected={!isQwen && !isLocal} onClick={() => setDraft({ ...draft, provider: 'groq' })} />
            <ProviderButton title={t('settings.providerQwen')} description={t('settings.qwenTag')} selected={isQwen} onClick={() => setDraft({ ...draft, provider: 'qwen' })} />
            <ProviderButton title={t('settings.providerLocal')} description={t('settings.localTag')} selected={isLocal} onClick={() => setDraft({ ...draft, provider: 'local' })} />
          </div>
          <p className="mt-2 text-xs text-muted">{t('settings.engineHint')}</p>
        </section>

        {!isLocal ? (
          <section>
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><KeyRound size={16} className="text-accent" /> {t('settings.apiKey', { provider: providerName })}</div>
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
            <p className="mt-2 text-xs leading-5 text-muted">{isQwen ? t('settings.qwenHint') : t('settings.groqHint')}</p>
          </section>
        ) : (
          <section className="rounded-xl border border-[#e3e6ec] p-4">
            <div className="flex items-center gap-2 text-sm font-semibold"><Cpu size={16} className="text-accent" /> {t('settings.localModel')}</div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {(['base.en', 'small.en'] as const).map((model) => (
                <button key={model} onClick={() => setDraft({ ...draft, localModel: model })} className={`rounded-lg border px-3 py-2.5 text-left transition ${draft.localModel === model ? 'border-accent bg-[#f0f2ff] text-accent' : 'border-[#e3e6ec] text-muted'}`}><span className="block font-mono text-sm font-semibold">{model}</span><span className="mt-1 block text-[10px]">{model === 'base.en' ? t('settings.modelFast') : t('settings.modelAccurate')}</span></button>
              ))}
            </div>
            {runtimeState !== 'hidden' && (
              <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
                <span className="font-medium text-ink">{t('settings.localRuntime')}</span>
                <span className={runtimeState === 'ready' ? 'text-mint' : ''}>
                  {runtimeState === 'checking' ? t('settings.localRuntimeChecking')
                    : runtimeState === 'ready' ? t('settings.localRuntimeReady')
                    : t('settings.localRuntimeMissing')}
                </span>
              </p>
            )}
            <p className="mt-2 text-xs leading-5 text-muted">{t('settings.localHint')}</p>
          </section>
        )}

        <section>
          <label className="mb-2 block text-sm font-semibold">{t('settings.playbackRate')}</label>
          <div className="grid grid-cols-4 gap-2">
            {PLAYBACK_RATES.map((rate) => (
              <button key={rate} onClick={() => setDraft({ ...draft, playbackRate: rate })} className={`rounded-lg border px-2 py-2 text-xs font-semibold transition ${draft.playbackRate === rate ? 'border-accent bg-[#f0f2ff] text-accent' : 'border-[#e4e7ed] text-muted hover:text-ink'}`}>{rate}x</button>
            ))}
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-[#e8eaf0] p-4">
          <Toggle label={t('settings.strictCase')} description={t('settings.strictCaseDesc')} checked={draft.strictCase} onChange={(strictCase) => setDraft({ ...draft, strictCase })} />
        </section>

        <section className="rounded-xl bg-[#f3f7f5] px-4 py-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 text-[#52806d]">
              <p className="flex items-center gap-1.5 text-xs font-semibold"><HardDrive size={15} />{t('settings.dataDir')}</p>
              <p className="mt-1 break-all font-mono text-[10px] leading-4">{dataDir?.dir ?? t('settings.reading')}</p>
              <p className="mt-1 text-[10px] leading-4">
                {dataDir?.custom ? t('settings.customLocation') : t('settings.defaultLocation')} · {t('settings.relocateHint')}
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-2">
              <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void window.api.openDataDir()} disabled={relocating}><FolderOpen size={14} />{t('settings.openFolder')}</button>
              <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void relocate()} disabled={relocating}>{relocating ? t('settings.relocating') : t('settings.changeLocation')}</button>
            </div>
          </div>
          {relocating && relocateProgress && (
            <div className="mt-3">
              <div className="h-1.5 overflow-hidden rounded-full bg-[#dcebe4]">
                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${relocateProgress.progress}%` }} />
              </div>
              <p className="mt-1.5 text-[10px] text-[#52806d]">{relocateProgress.message}</p>
            </div>
          )}
        </section>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>}
      </div>
      <footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4">
        <button className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn-accent min-w-24" onClick={() => void save()} disabled={saving || relocating}>{saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}{t('settings.save')}</button>
      </footer>
    </Modal>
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
