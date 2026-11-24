import { useEffect, useState } from 'react'
import { AlertCircle, Check, FileAudio, KeyRound, Loader2, ShieldCheck, Sparkles } from 'lucide-react'
import Modal from './Modal'
import { useAppStore } from '../stores/useAppStore'
import type { ImportProgress, Project } from '../types'

interface Props {
  source: { path: string; title: string }
  onClose: () => void
  onOpenSettings: () => void
  onComplete: (id: string) => Promise<void>
}

export default function ImportDialog({ source, onClose, onOpenSettings, onComplete }: Props) {
  const settings = useAppStore((state) => state.settings)
  const [title, setTitle] = useState(source.title)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<ImportProgress>({ stage: 'extract', progress: 0, message: '等待开始' })
  const isQwen = settings.provider === 'qwen'
  const isLocal = settings.provider === 'local'
  const providerName = isQwen ? '通义 Qwen' : isLocal ? `本地 ${settings.localModel}` : 'Groq'
  const hasActiveKey = isLocal || (isQwen ? Boolean(settings.qwenApiKey) : Boolean(settings.apiKey))

  useEffect(() => window.api.onImportProgress(setProgress), [])

  const start = async () => {
    if (!hasActiveKey) {
      setError(`请先配置 ${providerName} API Key，再开始识别`)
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
    <Modal title={processing ? '正在准备你的练习材料' : '导入新的练习材料'} description={processing ? (isLocal ? '首次使用需要下载本地模型，之后即可离线识别。' : '大文件会自动切片识别，请保持应用开启。') : '原始文件仅保存路径引用，不会复制到你的练习库。'} onClose={onClose} closeDisabled={processing} width="max-w-xl">
      <div className="px-6 py-6">
        {!processing ? (
          <>
            <div className="flex items-center gap-4 rounded-xl border border-[#e5e8ef] bg-[#fafbfc] p-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#eef0ff] text-accent"><FileAudio size={22} /></div>
              <div className="min-w-0"><p className="truncate text-sm font-semibold">{source.title}</p><p className="mt-1 truncate text-[11px] text-muted" title={source.path}>{source.path}</p></div>
            </div>
            <label className="mb-2 mt-5 block text-sm font-semibold">项目名称</label>
            <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} className="w-full rounded-xl border border-[#dfe3eb] bg-white px-4 py-3 text-sm focus:border-accent" placeholder="给这段材料起个名字" />
            {!hasActiveKey && (
              <button onClick={onOpenSettings} className="mt-4 flex w-full items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-xs text-amber-800 hover:bg-amber-100">
                <span className="flex items-center gap-2"><KeyRound size={16} />首次使用需要配置 {providerName} API Key</span><span className="font-semibold">去设置 →</span>
              </button>
            )}
            <div className="mt-5 flex items-center justify-between gap-3 text-xs text-muted"><span className="flex items-center gap-2"><ShieldCheck size={15} className="text-mint" /> {isLocal ? '识别完全在这台电脑完成，音频不会上传' : `音频与文本存储在本地；仅音频会发送至 ${providerName} 识别`}</span><span className="shrink-0 rounded-md bg-[#eef0ff] px-2 py-1 text-[10px] font-medium text-accent">{providerName}</span></div>
          </>
        ) : (
          <div className="py-2">
            <div className="mb-7 text-center"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eef0ff] text-accent"><Sparkles size={25} /></div><p className="mt-4 text-sm font-semibold">{progress.message}</p><p className="mt-1 text-xs text-muted">{Math.round(progress.progress)}%</p></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[#eceef4]"><div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${progress.progress}%` }} /></div>
            <div className="mt-7 grid grid-cols-3 gap-2">
              {['抽离音频', 'AI 识别对齐', '写入数据库'].map((label, index) => (
                <div key={label} className={`flex items-center justify-center gap-2 text-xs ${index < stageIndex ? 'text-mint' : index === stageIndex ? 'font-semibold text-accent' : 'text-[#b0b5c0]'}`}>
                  {index < stageIndex || progress.progress === 100 ? <Check size={14} /> : index === stageIndex ? <Loader2 size={14} className="animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}{label}
                </div>
              ))}
            </div>
          </div>
        )}
        {error && <div className="mt-5 flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-600"><AlertCircle size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
      </div>
      {!processing && <footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4"><button className="btn-secondary" onClick={onClose}>取消</button><button className="btn-accent" disabled={!title.trim()} onClick={() => void start()}><Sparkles size={16} />开始识别</button></footer>}
      {processing && error && <footer className="flex justify-end border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4"><button className="btn-secondary" onClick={onClose}>返回项目库</button></footer>}
    </Modal>
  )
}
