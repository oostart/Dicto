import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, FolderOpen } from 'lucide-react'
import Modal from './Modal'
import type { PackProgress, Project } from '../types'

interface Props {
  project: Project
  onClose: () => void
}

export default function ShareExportDialog({ project, onClose }: Props) {
  const started = useRef(false)
  const [progress, setProgress] = useState<PackProgress>({ stage: 'write', progress: 0, message: '正在选择保存位置…' })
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
      setProgress({ stage: 'save', progress: 100, message: '分享包已生成' })
    }).catch((reason) => {
      setBusy(false)
      setError(reason instanceof Error ? reason.message : '导出失败')
    })
    // 只在首次挂载时触发，导出过程中不重复调用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  return (
    <Modal
      title={error ? '导出失败' : resultPath ? '分享包已生成' : '正在导出分享包'}
      description={resultPath || error ? undefined : `“${project.title}”将包含原始音视频与已校对字幕，无需额外设置`}
      onClose={onClose}
      closeDisabled={busy}
    >
      <div className="px-6 py-6">
        {resultPath ? (
          <div className="text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eef8f3] text-mint"><CheckCircle2 size={26} /></div>
            <p className="mt-4 text-sm font-semibold">可以直接把文件发给朋友了</p>
            <p className="mt-2 text-xs leading-5 text-muted">对方在「导入分享包」里选中它，就能直接播放和练习。</p>
            <p className="mt-4 break-all rounded-xl bg-[#f7f8fb] px-4 py-3 text-left font-mono text-[11px] leading-5 text-muted">{resultPath}</p>
          </div>
        ) : (
          <div className="py-2">
            <p className="text-center text-sm font-semibold">{progress.message}</p>
            <p className="mt-1 text-center text-xs text-muted">{Math.round(progress.progress)}%</p>
            <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-[#eceef4]"><div className="h-full rounded-full bg-accent transition-all duration-200" style={{ width: `${progress.progress}%` }} /></div>
            <p className="mt-4 text-center text-[11px] text-muted">包含原始音视频，文件较大时需要一点时间，请保持应用开启</p>
          </div>
        )}
        {error && <div className="mt-5 flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-600"><AlertCircle size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
      </div>
      <footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4">
        {resultPath ? (
          <>
            <button className="btn-secondary" onClick={() => void window.api.revealPack(resultPath)}><FolderOpen size={16} />在文件夹中显示</button>
            <button className="btn-accent" onClick={onClose}>完成</button>
          </>
        ) : (
          <button className="btn-secondary" disabled={busy} onClick={onClose}>关闭</button>
        )}
      </footer>
    </Modal>
  )
}
