import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, Languages, Minus, Settings, Square, X } from 'lucide-react'
import { useAppStore } from './stores/useAppStore'
import { useLocale, useT } from './i18n/useT'
import LibraryView from './components/LibraryView'
import SubtitleEditor from './components/SubtitleEditor'
import DictationArena from './components/DictationArena'
import SettingsModal from './components/SettingsModal'
import ImportDialog from './components/ImportDialog'
import logo from './assets/logo.png'

interface ImportSource { path: string; title: string }

export default function App() {
  const { view, loading, bootstrap, openProject } = useAppStore()
  const setLocale = useAppStore((state) => state.setLocale)
  const locale = useLocale()
  const t = useT()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [languageMenuPos, setLanguageMenuPos] = useState<{ top: number; right: number } | null>(null)
  const languageMenuOpen = languageMenuPos !== null
  const languageButtonRef = useRef<HTMLButtonElement>(null)
  const languageMenuRef = useRef<HTMLDivElement>(null)
  const [importSource, setImportSource] = useState<ImportSource | null>(null)
  const [bootError, setBootError] = useState('')

  useEffect(() => {
    void bootstrap().catch((error) => setBootError(error instanceof Error ? error.message : ''))
  }, [bootstrap])

  const closeLanguageMenu = (returnFocus = false) => {
    setLanguageMenuPos(null)
    if (returnFocus) languageButtonRef.current?.focus()
  }

  const openLanguageMenu = () => {
    const rect = languageButtonRef.current?.getBoundingClientRect()
    if (!rect) return
    setLanguageMenuPos({ top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) })
  }

  // 打开时监听文档级点击与键盘，点菜单外任意位置即收起；坐标依赖窗口尺寸，resize 时直接关闭
  useEffect(() => {
    if (!languageMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (languageMenuRef.current?.contains(target) || languageButtonRef.current?.contains(target)) return
      setLanguageMenuPos(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setLanguageMenuPos(null)
        languageButtonRef.current?.focus()
      } else if (event.key === 'Tab') {
        setLanguageMenuPos(null)
      }
    }
    const onResize = () => setLanguageMenuPos(null)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
    }
  }, [languageMenuOpen])

  // 打开后把焦点交给当前语言项，键盘用户可直接回车确认
  useEffect(() => {
    if (!languageMenuOpen) return
    const items = languageMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    if (!items?.length) return
    const checked = Array.from(items).find((item) => item.getAttribute('aria-checked') === 'true')
    ;(checked ?? items[0]).focus()
  }, [languageMenuOpen])

  const handleLanguageMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(languageMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])
    if (!items.length) return
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = event.key === 'ArrowDown'
        ? (index + 1 + items.length) % items.length
        : (index - 1 + items.length) % items.length
      items[next].focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      items[0].focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      items[items.length - 1].focus()
    }
  }

  const chooseImport = async () => {
    const source = await window.api.selectMedia()
    if (source) setImportSource(source)
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      <header className="title-bar-drag flex h-10 shrink-0 items-center justify-between border-b border-[#e7e9ef] bg-white/90 pl-4 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <img src={logo} alt="Dicto" className="h-5 w-5 shrink-0 object-contain" />
          <span className="text-xs font-bold tracking-[.12em] text-ink">Dicto</span>
          <span className="text-[10px] tracking-[.12em] text-[#a1a7b5]">LISTEN & WRITE</span>
        </div>
        <div className="title-bar-no-drag flex h-full items-center">
          <button
            ref={languageButtonRef}
            className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#f0f1f5]"
            onClick={() => (languageMenuOpen ? closeLanguageMenu() : openLanguageMenu())}
            title={t('app.language')}
            aria-haspopup="menu"
            aria-expanded={languageMenuOpen}
            aria-controls="language-menu"
          ><Languages size={14} /></button>
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#f0f1f5]" onClick={() => setSettingsOpen(true)} title={t('app.settings')}><Settings size={14} /></button>
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#f0f1f5]" onClick={() => window.api.minimizeWindow()}><Minus size={15} /></button>
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#f0f1f5]" onClick={() => window.api.maximizeWindow()}><Square size={12} /></button>
          <button className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#e81123] hover:text-white" onClick={() => window.api.closeWindow()}><X size={16} /></button>
        </div>
      </header>

      <main className="min-h-0 flex-1">
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-4">
            <img src={logo} alt="Dicto" className="h-12 w-12 animate-pulse object-contain" />
            <p className="text-sm text-muted">{t('app.loadingLibrary')}</p>
          </div>
        ) : bootError ? (
          <div className="flex h-full items-center justify-center p-8"><div className="panel max-w-md p-8 text-center"><p className="font-semibold text-red-600">{t('app.loadFailed')}</p><p className="mt-3 text-sm leading-6 text-muted">{bootError || t('app.initFailed')}</p></div></div>
        ) : view === 'library' ? (
          <LibraryView onImport={chooseImport} onDropped={(source) => setImportSource(source)} />
        ) : view === 'editor' ? (
          <SubtitleEditor />
        ) : (
          <DictationArena />
        )}
      </main>

      {languageMenuPos && createPortal(
        <div
          id="language-menu"
          ref={languageMenuRef}
          role="menu"
          aria-label={t('app.language')}
          onKeyDown={handleLanguageMenuKeyDown}
          style={{ top: languageMenuPos.top, right: languageMenuPos.right }}
          className="fixed z-[100] w-36 overflow-hidden rounded-lg border border-[#e3e6ec] bg-white py-1 shadow-lg [-webkit-app-region:no-drag]"
        >
          {(['en', 'zh'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={locale === value}
              onClick={() => {
                void setLocale(value)
                closeLanguageMenu(true)
              }}
              className={`flex w-full items-center justify-between px-3 py-2 text-xs transition ${locale === value ? 'font-semibold text-accent' : 'text-ink hover:bg-[#f5f6f8]'}`}
            >
              <span>{value === 'en' ? t('app.languageEnglish') : t('app.languageChinese')}</span>
              {locale === value && <Check size={13} />}
            </button>
          ))}
        </div>,
        document.body,
      )}

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      {importSource && (
        <ImportDialog
          source={importSource}
          onClose={() => setImportSource(null)}
          onOpenSettings={() => {
            setImportSource(null)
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
