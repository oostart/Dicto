import { useEffect, useState } from 'react'
import { AudioLines, Minus, Settings, Square, X } from 'lucide-react'
import { useAppStore } from './stores/useAppStore'
import LibraryView from './components/LibraryView'
import SubtitleEditor from './components/SubtitleEditor'
import DictationArena from './components/DictationArena'
import SettingsModal from './components/SettingsModal'
import ImportDialog from './components/ImportDialog'

interface ImportSource { path: string; title: string }

export default function App() {
  const { view, loading, bootstrap, openProject } = useAppStore()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importSource, setImportSource] = useState<ImportSource | null>(null)
  const [bootError, setBootError] = useState('')

  useEffect(() => {
    void bootstrap().catch((error) => setBootError(error instanceof Error ? error.message : '应用初始化失败'))
  }, [bootstrap])

  const chooseImport = async () => {
    const source = await window.api.selectMedia()
    if (source) setImportSource(source)
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      <header className="title-bar-drag flex h-10 shrink-0 items-center justify-between border-b border-[#e7e9ef] bg-white/90 pl-4 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <div className="flex h-5 w-5 items-center justify-center rounded-md bg-ink text-white"><AudioLines size={13} strokeWidth={2.4} /></div>
          <span className="text-xs font-bold tracking-[.12em] text-ink">声写</span>
          <span className="text-[10px] tracking-[.12em] text-[#a1a7b5]">LISTEN & WRITE</span>
        </div>
        <div className="title-bar-no-drag flex h-full items-center">
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#f0f1f5]" onClick={() => setSettingsOpen(true)} title="设置"><Settings size={14} /></button>
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#f0f1f5]" onClick={() => window.api.minimizeWindow()}><Minus size={15} /></button>
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#f0f1f5]" onClick={() => window.api.maximizeWindow()}><Square size={12} /></button>
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#e81123] hover:text-white" onClick={() => window.api.closeWindow()}><X size={16} /></button>
        </div>
      </header>

      <main className="min-h-0 flex-1">
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-4">
            <div className="flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl bg-ink text-white"><AudioLines size={24} /></div>
            <p className="text-sm text-muted">正在打开你的本地练习库…</p>
          </div>
        ) : bootError ? (
          <div className="flex h-full items-center justify-center p-8"><div className="panel max-w-md p-8 text-center"><p className="font-semibold text-red-600">启动失败</p><p className="mt-3 text-sm leading-6 text-muted">{bootError}</p></div></div>
        ) : view === 'library' ? (
          <LibraryView onImport={chooseImport} onDropped={(source) => setImportSource(source)} />
        ) : view === 'editor' ? (
          <SubtitleEditor />
        ) : (
          <DictationArena />
        )}
      </main>

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      {importSource && (
        <ImportDialog
          source={importSource}
          onClose={() => setImportSource(null)}
          onOpenSettings={() => setSettingsOpen(true)}
          onComplete={async (id) => {
            setImportSource(null)
            await openProject(id)
          }}
        />
      )}
    </div>
  )
}
