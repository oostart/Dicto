import { useRef, useEffect, useState } from 'react'
import { AudioLines, Minus, Settings2, Square, X } from 'lucide-react'
import { recentProject } from './utils/library'
import { applyTheme, currentTheme } from './utils/appearance'
import { useAppStore } from './stores/useAppStore'
import { useLocale, useT } from './i18n/useT'
import LibraryView from './components/LibraryView'
import SubtitleEditor from './components/SubtitleEditor'
import DictationArena from './components/DictationArena'
import SettingsModal from './components/SettingsModal'
import ImportDialog from './components/ImportDialog'

applyTheme(currentTheme())

export default function App() {
  const { view, projects, currentProject, loading, bootstrap, openProject, goLibrary } = useAppStore()
  const locale = useLocale()
  const t = useT()
  const startRef = useRef<() => void>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [speech, setSpeech] = useState(false)
  const [navError, setNavError] = useState('')
  const [importSource, setImportSource] = useState<{ path: string; title: string } | null>(null)
  const [bootError, setBootError] = useState('')

  useEffect(() => {
    void bootstrap().catch((error) => setBootError(String(error)))
  }, [bootstrap])

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
  }, [locale])


  const active = view === 'review' ? 'practice' : view
  const target = currentProject ?? recentProject(projects)
  const navigate = (page: 'library' | 'editor' | 'practice') => {
    if (active === page) return
    setNavError('')
    if (page === 'library') goLibrary()
    else if (view === 'editor') startRef.current?.()
    else if (target) void openProject(target.id, page).catch(e => setNavError(String(e)))
  }

  const chooseImport = async () => {
    const source = await window.api.selectMedia()
    if (source) setImportSource(source)
  }

  return (
    <div className="flex h-full flex-col bg-canvas">

      <header className="window-bar">
        <div className="flex items-center gap-2 pl-5 text-xl font-bold tracking-tight"><AudioLines className="text-accent" strokeWidth={2.8} />Dicto</div>
        <nav className="tabs">
          {(['library', 'practice', 'editor'] as const).map(page =>
            <button key={page} aria-current={active === page ? 'page' : undefined} disabled={loading || (page !== 'library' && !target)}
              title={page !== 'library' ? target?.title : undefined} onClick={() => navigate(page)}>{t(`nav.${page}`)}</button>)}
        </nav>
        <div className="window-controls">
          <button title={t('app.settings')} disabled={loading} onClick={() => {
            document.querySelector('video')?.pause()
            setSpeech(false)
            setSettingsOpen(true)
          }}><Settings2 size={18} /></button>
          <span className="mx-2 h-4 border-l border-line" />
          <button title={t('ui.min')} onClick={() => window.api.minimizeWindow()}><Minus size={15} /></button>
          <button title={t('ui.max')} onClick={() => window.api.maximizeWindow()}><Square size={12} /></button>
          <button title={t('common.close')} onClick={() => window.api.closeWindow()}><X size={16} /></button>
        </div>
      </header>
      {navError && <button className="text-danger" onClick={() => setNavError('')}>{navError}</button>}
      <main className="min-h-0 flex-1">
        {loading && !bootError ? (
          <div className="flex h-full flex-col items-center justify-center gap-4">
            <AudioLines className="text-accent" />
            <p className="text-sm text-muted">{t('app.loadingLibrary')}</p>
          </div>
        ) : bootError ? (
          <div className="flex h-full items-center justify-center p-8"><div className="panel max-w-md p-8 text-center"><p className="font-semibold text-danger">{t('app.loadFailed')}</p><p className="mt-3 text-sm leading-6 text-muted">{bootError || t('app.initFailed')}</p></div></div>
        ) : view === 'library' ? (
          <LibraryView onImport={chooseImport} onDropped={(source) => setImportSource(source)} />
        ) : view === 'editor' ? (
          <SubtitleEditor startRef={startRef} />
        ) : (
          <DictationArena key={view} />
        )}
      </main>


      {settingsOpen && <SettingsModal speech={speech} onClose={() => {
        setSettingsOpen(false)
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.practice-room textarea')?.focus())
      }} />}
      {importSource && !settingsOpen && (
        <ImportDialog
          source={importSource}
          onClose={() => setImportSource(null)}
          onOpenSettings={() => {
            setSpeech(true)
            setSettingsOpen(true)
          }}
          onComplete={async (id) => {
            setImportSource(null)
            await openProject(id)
          }}
        />
      )}
    </div>
  )
}
