import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, FolderOpen } from 'lucide-react'
import Modal from './Modal'
import { useT } from '../i18n/useT'
import type { PackProgress, Project } from '../types'

interface Props {
  project: Project
  onClose: () => void
}

export default function ShareExportDialog({ project, onClose }: Props) {
  const t = useT()
  const started = useRef(false)
  const [progress, setProgress] = useState<PackProgress>({ stage: 'write', progress: 0, message: '' })
  const [resultPath, setResultPath] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)

  useEffect(() => window.api.onPackProgress(setProgress), [])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void window.api.exportPack(project.id).then((result) => {
      if (result.canceled) {
        onClose()
        return
      }
      setBusy(false)
      setResultPath(result.path ?? '')
      setProgress({ stage: 'save', progress: 100, message: '' })
    }).catch((reason) => {
      setBusy(false)
      setError(reason instanceof Error ? reason.message : t('share.export.failed'))
    })
    // 只在首次挂载时触发，导出过程中不重复调用
  }, [project.id])

  return (
    <Modal
      title={error ? t('share.export.failed') : resultPath ? t('share.export.done') : t('share.export.titleBusy')}
      description={resultPath || error ? undefined : t('share.export.desc', { title: project.title })}
      onClose={onClose}
      closeDisabled={busy}
    >
      <div className="px-6 py-6">
        {resultPath ? (
          <div className="text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eef8f3] text-mint"><CheckCircle2 size={26} /></div>
            <p className="mt-4 text-sm font-semibold">{t('share.export.ready')}</p>
            <p className="mt-2 text-xs leading-5 text-muted">{t('share.export.readyHint')}</p>
            <p className="mt-4 break-all rounded-xl bg-[#f7f8fb] px-4 py-3 text-left font-mono text-[11px] leading-5 text-muted">{resultPath}</p>
          </div>
        ) : (
          <div className="py-2">
            <p className="text-center text-sm font-semibold">{progress.message || t('share.export.choosing')}</p>
            <p className="mt-1 text-center text-xs text-muted">{Math.round(progress.progress)}%</p>
            <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-[#eceef4]"><div className="h-full rounded-full bg-accent transition-all duration-200" style={{ width: `${progress.progress}%` }} /></div>
            <p className="mt-4 text-center text-[11px] text-muted">{t('share.export.largeHint')}</p>
          </div>
        )}
        {error && <div className="mt-5 flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-600"><AlertCircle size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
      </div>
      <footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4">
        {resultPath ? (
          <>
            <button className="btn-secondary" onClick={() => void window.api.revealPack(resultPath)}><FolderOpen size={16} />{t('share.export.reveal')}</button>
            <button className="btn-accent" onClick={onClose}>{t('common.done')}</button>
          </>
        ) : (
          <button className="btn-secondary" disabled={busy} onClick={onClose}>{t('common.close')}</button>
        )}
      </footer>
    </Modal>
  )
}
