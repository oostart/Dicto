import { useEffect, useState } from 'react'
import { AudioLines, Check, Cpu, Eye, EyeOff, FolderOpen, HardDrive, KeyRound, Loader2 } from 'lucide-react'
import Modal from './Modal'
import { useAppStore } from '../stores/useAppStore'
import { PLAYBACK_RATES } from '../utils/playback'
import type { AppSettings, DataDirInfo, RelocateProgress } from '../types'

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const { settings, setSettings } = useAppStore()
  const [draft, setDraft] = useState<AppSettings>({ ...settings })
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dataDir, setDataDir] = useState<DataDirInfo | null>(null)
  const [relocating, setRelocating] = useState(false)
  const [relocateProgress, setRelocateProgress] = useState<RelocateProgress | null>(null)
  const isQwen = draft.provider === 'qwen'
  const isLocal = draft.provider === 'local'
  const activeKey = isQwen ? draft.qwenApiKey : draft.apiKey
  const providerName = isQwen ? '通义 Qwen' : isLocal ? '本地 faster-whisper' : 'Groq'

  useEffect(() => {
    void window.api.getDataDir().then(setDataDir).catch(() => setDataDir(null))
    return window.api.onRelocateProgress(setRelocateProgress)
  }, [])

  const relocate = async () => {
    setError('')
    const target = await window.api.chooseDataLocation()
    if (!target) return
    setRelocating(true)
    setRelocateProgress({ phase: 'copy', progress: 0, message: '正在准备迁移…' })
    try {
      const result = await window.api.relocateData(target)
      // 迁移成功后主进程会自动重启，界面停在进度状态即可
      if (result.warning) setError(result.warning)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '数据目录迁移失败')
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
      setError(reason instanceof Error ? reason.message : '设置保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title="偏好设置" description="设置保存在你的数据目录中，可随时更换位置。" onClose={onClose} width="max-w-2xl">
      <div className="max-h-[70vh] space-y-6 overflow-y-auto px-6 py-6">
        <section>
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><AudioLines size={16} className="text-accent" /> AI 识别引擎</div>
          <div className="grid grid-cols-3 gap-3">
            <ProviderButton title="Groq Whisper" description="whisper-large-v3-turbo" selected={!isQwen && !isLocal} onClick={() => setDraft({ ...draft, provider: 'groq' })} />
            <ProviderButton title="通义 Qwen ASR" description="qwen-audio-3.1-asr-flash" selected={isQwen} onClick={() => setDraft({ ...draft, provider: 'qwen' })} />
            <ProviderButton title="本地 Whisper" description="faster-whisper · INT8" selected={isLocal} onClick={() => setDraft({ ...draft, provider: 'local' })} />
          </div>
          <p className="mt-2 text-xs text-muted">三种引擎都提供句级时间轴，切换引擎不会清除已保存的密钥。</p>
        </section>

        {!isLocal ? (
          <section>
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><KeyRound size={16} className="text-accent" /> {providerName} API Key</div>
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
            <p className="mt-2 text-xs leading-5 text-muted">{isQwen ? '使用阿里云百炼 Qwen ASR，音频按 3 分钟切片并返回句级时间轴。可在阿里云百炼控制台创建密钥。' : '用于调用 whisper-large-v3-turbo。可在 Groq Console 创建，密钥不会上传到除 Groq 外的其他服务。'}</p>
          </section>
        ) : (
          <section className="rounded-xl border border-[#e3e6ec] p-4">
            <div className="flex items-center gap-2 text-sm font-semibold"><Cpu size={16} className="text-accent" /> 本地英文模型</div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {(['base.en', 'small.en'] as const).map((model) => (
                <button key={model} onClick={() => setDraft({ ...draft, localModel: model })} className={`rounded-lg border px-3 py-2.5 text-left transition ${draft.localModel === model ? 'border-accent bg-[#f0f2ff] text-accent' : 'border-[#e3e6ec] text-muted'}`}><span className="block font-mono text-sm font-semibold">{model}</span><span className="mt-1 block text-[10px]">{model === 'base.en' ? '更快，适合配置较低' : '更准，推荐默认使用'}</span></button>
              ))}
            </div>
            <p className="mt-3 text-xs leading-5 text-muted">CPU 使用 INT8 推理，音频不会上传。首次识别会下载所选模型到 data/models；当前项目已配置独立 Python 环境，其他电脑建议使用 Python 3.11–3.13 并安装 faster-whisper。</p>
          </section>
        )}

        <section>
          <label className="mb-2 block text-sm font-semibold">默认播放倍速</label>
          <div className="grid grid-cols-4 gap-2">
            {PLAYBACK_RATES.map((rate) => (
              <button key={rate} onClick={() => setDraft({ ...draft, playbackRate: rate })} className={`rounded-lg border px-2 py-2 text-xs font-semibold transition ${draft.playbackRate === rate ? 'border-accent bg-[#f0f2ff] text-accent' : 'border-[#e4e7ed] text-muted hover:text-ink'}`}>{rate}x</button>
            ))}
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-[#e8eaf0] p-4">
          <Toggle label="严格大小写" description="开启后，Hello 与 hello 将被视为不同拼写。" checked={draft.strictCase} onChange={(strictCase) => setDraft({ ...draft, strictCase })} />
        </section>

        <section className="rounded-xl bg-[#f3f7f5] px-4 py-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 text-[#52806d]">
              <p className="flex items-center gap-1.5 text-xs font-semibold"><HardDrive size={15} />本地数据目录</p>
              <p className="mt-1 break-all font-mono text-[10px] leading-4">{dataDir?.dir ?? '读取中…'}</p>
              <p className="mt-1 text-[10px] leading-4">
                {dataDir?.custom ? '当前使用自定义位置' : '当前使用默认位置'} · 迁移会复制全部项目、数据库与本地模型
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-2">
              <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void window.api.openDataDir()} disabled={relocating}><FolderOpen size={14} />打开目录</button>
              <button className="btn-secondary px-3 py-2 text-xs" onClick={() => void relocate()} disabled={relocating}>{relocating ? '迁移中…' : '更改位置'}</button>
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
        <button className="btn-secondary" onClick={onClose}>取消</button>
        <button className="btn-accent min-w-24" onClick={() => void save()} disabled={saving || relocating}>{saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}保存设置</button>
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
