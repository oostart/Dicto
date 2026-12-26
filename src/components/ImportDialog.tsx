import { useEffect, useState } from 'react'
import { AlertCircle, KeyRound, ShieldCheck } from 'lucide-react'
import Modal from './Modal'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import type { ImportProgress } from '../types'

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
  const [canceling, setCanceling] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<ImportProgress>({ stage: 'extract', progress: 0, message: '' })
  const isQwen = settings.provider === 'qwen'
  const isLocal = settings.provider === 'local'
  const providerName = isQwen ? t('import.providerQwen') : isLocal ? t('import.providerLocal', { model: settings.localModel }) : 'Groq'
  const hasActiveKey = isLocal || (isQwen ? Boolean(settings.qwenApiKey) : Boolean(settings.apiKey))

  useEffect(() => window.api.onImportProgress(setProgress), [])

  const cancel = async () => {
    if (canceling) return
    setCanceling(true)
    try {
      await window.api.cancelImport()
    } catch {
      // 取消失败也直接关闭，避免弹窗卡在处理态
    } finally {
      onClose()
    }
  }

  const start = async () => {
    if (!hasActiveKey) {
      setError(t('import.missingKey', { provider: providerName }))
      return
    }
    setProgress({ stage: 'extract', progress: 0, message: '' })
    setProcessing(true)
    setError('')
    try {
      const project = await window.api.importProject(source.path, title)
      if (!project) {
        // 用户已取消：保持当前状态，由 cancel() 统一关闭弹窗
        return
      }
      await onComplete(project.id)
    } catch (reason) {
      setError(cleanIpcError(reason instanceof Error ? reason.message : String(reason)))
      setProcessing(false)
    }
  }


  return (
    <Modal title={processing ? t('import.preparingTitle') : t('import.title')} onClose={processing ? undefined : onClose} closeDisabled={canceling} width="max-w-xl">
      <div className="px-6 py-6">
        {!processing ? (
          <>
            <label htmlFor="project-name" className="mb-2 block text-sm font-semibold">{t('import.projectName')}</label>
            <input id="project-name" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} className="w-full rounded-lg border border-line bg-sheet px-4 py-3 text-sm focus:border-accent" placeholder={t('import.namePlaceholder')} />
            {!hasActiveKey && (
              <button onClick={onOpenSettings} className="mt-4 flex w-full items-center justify-between rounded-lg border border-line bg-canvas px-4 py-3 text-left text-xs text-danger hover:bg-soft">
                <span className="flex items-center gap-2"><KeyRound size={16} />{t('import.keyNeeded', { provider: providerName })}</span><span className="font-semibold">{t('import.goSettings')}</span>
              </button>
            )}
            <div className="mt-5 flex items-center justify-between gap-3 text-xs text-muted"><span className="flex items-center gap-2"><ShieldCheck size={15} className="text-mint" /> {isLocal ? t('import.localPrivacy') : t('import.cloudPrivacy', { provider: providerName })}</span><span className="shrink-0 rounded-md bg-soft px-2 py-1 text-xs font-medium text-accent">{providerName}</span></div>
          </>
        ) : (
          <div className="py-2">
            <div className="mb-4 flex justify-between text-sm"><span>{progress.message || t('import.waiting')}</span><span>{Math.round(progress.progress)}%</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${progress.progress}%` }} /></div>
          </div>
        )}
        {error && <div className="mt-5 flex items-start gap-2 rounded-lg bg-canvas px-4 py-3 text-xs leading-5 text-danger"><AlertCircle size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
      </div>
      {!processing && <footer className="flex justify-end gap-3 border-t border-line bg-canvas px-6 py-4"><button className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button><button className="btn-accent" disabled={!title.trim() || !hasActiveKey} onClick={() => void start()}>{t('import.start')}</button></footer>}
      {processing && <footer className="flex justify-end border-t border-line bg-canvas px-6 py-4"><button className="btn-secondary" onClick={() => void cancel()} disabled={canceling}>{canceling ? t('import.canceling') : t('common.cancel')}</button></footer>}
    </Modal>
  )
}

// Electron 会把 IPC 异常包装成 "Error invoking remote method 'x': Error: ..."，展示时去掉前缀
function cleanIpcError(message: string) {
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}
