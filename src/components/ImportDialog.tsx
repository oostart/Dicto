import { useEffect, useState } from 'react'
import { AlertCircle, Check, FileAudio, KeyRound, Loader2, ShieldCheck, Sparkles } from 'lucide-react'
import Modal from './Modal'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import type { ImportProgress, Project } from '../types'

interface Props {
  source: { path: string; title: string }
  onClose: () => void
  onOpenSettings: () => void
  onComplete: (id: string) => Promise<void>
}

export default function ImportDialog({ source, onClose, onOpenSettings, onComplete }: Props) {
  const settings = useAppStore((state) => state.settings)
  const t = useT()
  const [title, setTitle] = useState(source.title)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<ImportProgress>({ stage: 'extract', progress: 0, message: '' })
  const isQwen = settings.provider === 'qwen'
  const isLocal = settings.provider === 'local'
  const providerName = isQwen ? t('import.providerQwen') : isLocal ? t('import.providerLocal', { model: settings.localModel }) : 'Groq'
  const hasActiveKey = isLocal || (isQwen ? Boolean(settings.qwenApiKey) : Boolean(settings.apiKey))

  useEffect(() => window.api.onImportProgress(setProgress), [])

  const start = async () => {
    if (!hasActiveKey) {
      setError(t('import.missingKey', { provider: providerName }))
      return
    }
    setProcessing(true)
    setError('')
    try {
      const project: Project = await window.api.importProject(source.path, title)
      await onComplete(project.id)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setProcessing(false)
    }
  }

  const stageIndex = progress.stage === 'extract' ? 0 : progress.stage === 'transcribe' ? 1 : 2

  return (
    <Modal title={processing ? t('import.preparingTitle') : t('import.title')} description={processing ? (isLocal ? t('import.descLocal') : t('import.descCloud')) : t('import.descIdle')} onClose={onClose} closeDisabled={processing} width="max-w-xl">
      <div className="px-6 py-6">
        {!processing ? (
          <>
            <div className="flex items-center gap-4 rounded-xl border border-[#e5e8ef] bg-[#fafbfc] p-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#eef0ff] text-accent"><FileAudio size={22} /></div>
              <div className="min-w-0"><p className="truncate text-sm font-semibold">{source.title}</p><p className="mt-1 truncate text-[11px] text-muted" title={source.path}>{source.path}</p></div>
            </div>
            <label className="mb-2 mt-5 block text-sm font-semibold">{t('import.projectName')}</label>
            <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} className="w-full rounded-xl border border-[#dfe3eb] bg-white px-4 py-3 text-sm focus:border-accent" placeholder={t('import.namePlaceholder')} />
            {!hasActiveKey && (
              <button onClick={onOpenSettings} className="mt-4 flex w-full items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-xs text-amber-800 hover:bg-amber-100">
                <span className="flex items-center gap-2"><KeyRound size={16} />{t('import.keyNeeded', { provider: providerName })}</span><span className="font-semibold">{t('import.goSettings')}</span>
              </button>
            )}
            <div className="mt-5 flex items-center justify-between gap-3 text-xs text-muted"><span className="flex items-center gap-2"><ShieldCheck size={15} className="text-mint" /> {isLocal ? t('import.localPrivacy') : t('import.cloudPrivacy', { provider: providerName })}</span><span className="shrink-0 rounded-md bg-[#eef0ff] px-2 py-1 text-[10px] font-medium text-accent">{providerName}</span></div>
          </>
        ) : (
          <div className="py-2">
            <div className="mb-7 text-center"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eef0ff] text-accent"><Sparkles size={25} /></div><p className="mt-4 text-sm font-semibold">{progress.message || t('import.waiting')}</p><p className="mt-1 text-xs text-muted">{Math.round(progress.progress)}%</p></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[#eceef4]"><div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${progress.progress}%` }} /></div>
            <div className="mt-7 grid grid-cols-3 gap-2">
              {[t('import.stageExtract'), t('import.stageTranscribe'), t('import.stageSave')].map((label, index) => (
                <div key={label} className={`flex items-center justify-center gap-2 text-xs ${index < stageIndex ? 'text-mint' : index === stageIndex ? 'font-semibold text-accent' : 'text-[#b0b5c0]'}`}>
                  {index < stageIndex || progress.progress === 100 ? <Check size={14} /> : index === stageIndex ? <Loader2 size={14} className="animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}{label}
                </div>
              ))}
            </div>
          </div>
        )}
        {error && <div className="mt-5 flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-600"><AlertCircle size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
      </div>
      {!processing && <footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4"><button className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button><button className="btn-accent" disabled={!title.trim()} onClick={() => void start()}><Sparkles size={16} />{t('import.start')}</button></footer>}
      {processing && error && <footer className="flex justify-end border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4"><button className="btn-secondary" onClick={onClose}>{t('import.backToLibrary')}</button></footer>}
    </Modal>
  )
}
