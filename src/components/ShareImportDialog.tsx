import { useEffect, useState } from 'react'
import { AlertCircle, AlertTriangle, FileAudio, Film, PackageOpen } from 'lucide-react'
import Modal from './Modal'
import { getLocale } from '../i18n'
import { useT } from '../i18n/useT'
import { formatBytes, formatTime } from '../utils/format'
import type { PackPreview, PackProgress } from '../types'

interface Props {
  preview: PackPreview
  onClose: () => void
  onImported: (id: string) => Promise<void>
}

export default function ShareImportDialog({ preview, onClose, onImported }: Props) {
  const t = useT()
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState<PackProgress>({ stage: 'copy', progress: 0, message: '' })
  const [error, setError] = useState('')

  useEffect(() => window.api.onPackProgress(setProgress), [])

  const start = async () => {
    setImporting(true)
    setError('')
    try {
      const { id } = await window.api.importPack(preview.path)
      await onImported(id)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('share.import.failed'))
      setImporting(false)
    }
  }

  const exportedAt = Number.isNaN(new Date(preview.exported_at).getTime())
    ? ''
    : new Date(preview.exported_at).toLocaleString(getLocale() === 'zh' ? 'zh-CN' : 'en-US', { hour12: false })

  return (
    <Modal
      title={importing ? t('share.import.titleBusy') : t('share.import.titleIdle')}
      onClose={onClose}
      closeDisabled={importing}
      width="max-w-xl"
    >
      <div className="px-6 py-6">
        {!importing ? (
          <>
            <div className="flex items-center gap-4 rounded-lg border border-line bg-canvas p-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-soft text-accent"><PackageOpen size={22} /></div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{preview.title}</p>
                <p className="mt-1 truncate text-[11px] text-muted">{t('common.segmentCount', { count: preview.segment_count })} · {formatTime(preview.duration)}{exportedAt && ` · ${t('share.import.exportedAt', { date: exportedAt })}`}</p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-canvas p-3">
                <p className="text-xs text-muted">{t('share.import.originalMedia')}</p>
                <p className="mt-1 flex items-center gap-1.5 truncate text-xs font-semibold">
                  {preview.has_media ? (preview.media_kind === 'video' ? <Film size={13} /> : <FileAudio size={13} />) : <FileAudio size={13} />}
                  {preview.has_media ? preview.media_file_name : t('share.import.audioOnly')}
                </p>
                <p className="mt-1 text-xs text-muted">{preview.has_media ? formatBytes(preview.media_size) : t('share.import.noOriginal')}</p>
              </div>
              <div className="rounded-lg bg-canvas p-3">
                <p className="text-xs text-muted">{t('share.import.practiceAudio')}</p>
                <p className="mt-1 text-xs font-semibold">{formatBytes(preview.audio_size)}</p>
                <p className="mt-1 text-xs text-muted">{t('share.import.readyToPlay')}</p>
              </div>
            </div>

            {preview.duplicate_title && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-line bg-canvas px-4 py-3 text-xs leading-5 text-danger">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>{t('share.import.duplicate')}</span>
              </div>
            )}
          </>
        ) : (
          <div className="py-2">
            <div className="mb-4 flex justify-between text-sm"><span>{progress.message || t('import.waiting')}</span><span>{Math.round(progress.progress)}%</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${progress.progress}%` }} /></div>
          </div>
        )}
        {error && <div className="mt-5 flex items-start gap-2 rounded-lg bg-canvas px-4 py-3 text-xs leading-5 text-danger"><AlertCircle size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
      </div>
      {!importing && (
        <footer className="flex justify-end gap-3 border-t border-line bg-canvas px-6 py-4">
          <button className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn-accent" onClick={() => void start()}><PackageOpen size={16} />{t('share.import.confirm')}</button>
        </footer>
      )}
    </Modal>
  )
}
