import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownWideNarrow, AudioLines, BookOpenCheck, Clapperboard, Ellipsis, Loader2, PackageOpen, PencilLine, Play, Plus, Search, Share2, Trash2, Upload, X } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import { progressOf, recentProject } from '../utils/library'
import { isVisualSource } from '../utils/playback'
import { useLocale, useT } from '../i18n/useT'
import { formatTime } from '../utils/format'
import Modal from './Modal'
import ShareExportDialog from './ShareExportDialog'
import ShareImportDialog from './ShareImportDialog'
import type { PackPreview, Project } from '../types'

interface Props {
  onImport: () => void
  onDropped: (source: { path: string; title: string }) => void
}

const filters = ['all', 'review'] as const

export default function LibraryView({ onImport, onDropped }: Props) {
  const { projects, openProject, removeProject, refreshProjects } = useAppStore()
  const t = useT()
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [exportTarget, setExportTarget] = useState<Project | null>(null)
  const [packPreview, setPackPreview] = useState<PackPreview | null>(null)
  const [packLoading, setPackLoading] = useState(false)
  const locale = useLocale()
  const [searching, setSearching] = useState(false)
  const recent = recentProject(projects)
  const [filter, setFilter] = useState<typeof filters[number]>('all')
  const [sort, setSort] = useState('recent')
  const [busy, setBusy] = useState(false)
  const reviewCount = projects.reduce((sum, p) => sum + (p.review_count ?? 0), 0)
  const filtered = useMemo(() => {
    const matches = projects.filter(project => {
      if (!project.title.toLowerCase().includes(query.trim().toLowerCase())) return false
      return filter === 'all' || Boolean(project.review_count)
    })
    if (sort === 'name') matches.sort((a, b) => a.title.localeCompare(b.title, locale, { numeric: true }))
    if (sort === 'length') matches.sort((a, b) => a.duration - b.duration)
    if (sort === 'recent') matches.sort((a, b) => (b.last_practiced_at ?? '').localeCompare(a.last_practiced_at ?? ''))
    return matches
  }, [projects, query, filter, sort, locale])

  const launch = async (project?: Project, mode: 'practice' | 'review' | 'editor' = 'practice') => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const id = project?.id ?? await window.api.startSample()
      await openProject(id, mode)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }


  const openPack = async () => {
    setPackLoading(true)
    setError('')
    try {
      const preview = await window.api.pickPack()
      if (preview) setPackPreview(preview)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('error.packReadFailed'))
    } finally {
      setPackLoading(false)
    }
  }

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (!file) return
    if (/\.lwpack$/i.test(file.name)) {
      setPackLoading(true)
      setError('')
      try {
        const path = window.api.getFilePath(file)
        setPackPreview(await window.api.previewPack(path))
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('error.packReadFailed'))
      } finally {
        setPackLoading(false)
      }
      return
    }
    if (!/\.(mp4|mkv|mov|mp3|wav|m4a)$/i.test(file.name)) {
      setError(t('library.unsupportedFile'))
      return
    }
    try {
      const path = window.api.getFilePath(file)
      onDropped({ path, title: file.name.replace(/\.[^.]+$/, '') })
    } catch {
      setError(t('library.readPathFailed'))
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await removeProject(deleteTarget.id)
      setDeleteTarget(null)
    } catch (reason) {
      setDeleteTarget(null)
      setError(reason instanceof Error ? reason.message : t('common.deleteFailed'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="relative h-full overflow-y-auto" onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false) }} onDrop={handleDrop}>
      <div className="library">
        <div className="flex items-center gap-3">
          <h1 className="mr-auto text-[28px] font-semibold tracking-tight">{t('nav.library')}</h1>
          {projects.length > 0 && (searching ?
            <input autoFocus type="search" className="field w-60" value={query} onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); setSearching(false) } }}
              onBlur={() => { if (!query) setSearching(false) }} placeholder={t('library.searchPlaceholder')} /> :
            <button className="icon-btn" title={t('library.searchPlaceholder')} onClick={() => setSearching(true)}><Search size={18} /></button>)}
          <Menu label={t('ui.import')} primary disabled={packLoading}>
            <button onClick={onImport}><AudioLines size={16} />{t('library.importMedia')}</button>
            <button onClick={openPack}><PackageOpen size={16} />{t('library.importPack')}</button>
          </Menu>
        </div>
        {error && <div role="alert" className="mt-4 flex items-center justify-between text-sm text-danger">{error}<button className="icon-btn" onClick={() => setError('')}><X size={16} /></button></div>}
        {!projects.length ?
          <section className="empty-library">
            <Upload size={30} strokeWidth={1.5} className="text-accent" />
            <h2 className="mt-5 text-lg font-medium">{t('ui.drop')}</h2>
            <p className="mt-2 text-xs text-muted">MP4 · MKV · MOV · MP3 · WAV · M4A · LWPACK</p>
            <button className="btn-secondary mt-8" onClick={() => launch()} disabled={busy}>
              <Play size={14} className="text-accent" fill="currentColor" />{t('studio.sample')} · Two Moons
            </button>
          </section> :
          <>
            <div className="mt-6 flex items-center justify-between border-b border-line">
              <nav className="tabs">
                {filters.map(key => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {t(`studio.${key}`)} <span className="text-xs tabular-nums">{key === 'all' ? projects.length : reviewCount}</span>
                </button>)}
              </nav>
              <label className="flex items-center gap-1 text-xs text-muted">
                <ArrowDownWideNarrow size={15} />
                <select className="cursor-pointer bg-transparent" aria-label={t('studio.sort')} value={sort} onChange={e => setSort(e.target.value)}>
                  {(['recent','name','length'] as const).map(key => <option key={key} value={key}>{t(`studio.${key}`)}</option>)}
                </select>
              </label>
            </div>
            {!filtered.length && <div className="py-16 text-center text-sm text-muted">{query.trim() ? t('library.noResults', { query }) : t('studio.nothing')}</div>}
            {filtered.map(project => {
              const { total, done, percent, status } = progressOf(project)
              const review = filter === 'review'
              const resume = project === recent && !!project.last_practiced_at && status !== 'done'
              const action = review ? t('studio.reviewCount', { count: project.review_count ?? 0 }) :
                status === 'done' ? t('studio.results') : resume || done ? t('ui.continue') : t('nav.practice')
              return (
                <article key={project.id} className="material">
                  <button className="flex min-w-0 items-center gap-4 text-left hover:text-accent" title={project.title + ' · ' + t('studio.edit')} onClick={() => launch(project, 'editor')}>
                    <span className="monogram">{Array.from(project.title.trim())[0]?.toUpperCase()}</span>
                    <span className="min-w-0">
                      <strong className="block truncate text-base font-semibold">{project.title}</strong>
                      <span className="mt-1 flex items-center gap-2 text-xs tabular-nums text-muted">
                        {isVisualSource(project.source_path) ? <Clapperboard size={14} /> : <AudioLines size={14} />}
                        {formatTime(project.duration)} · {t('common.segmentCount', { count: total })}
                        {project.source_path && project.source_exists === false && <span className="text-danger">{t('common.sourceMissing')}</span>}
                      </span>
                    </span>
                  </button>
                  <div className="flex items-center gap-3" title={t('studio.progress', { done, total })}>
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-line"><div className="h-full bg-accent" style={{ width: percent + '%' }} /></div>
                    <span className="w-9 text-right text-xs tabular-nums text-muted">{percent}%</span>
                  </div>
                  <div className="flex items-center justify-end gap-3">
                    <button className={resume || review ? 'btn-accent' : 'btn-quiet'} disabled={busy || !total} onClick={() => launch(project, review ? 'review' : 'practice')}>
                      {review ? <BookOpenCheck size={15} /> : <Play size={13} fill="currentColor" />}{action}
                    </button>
                    <Menu label={t('ui.more')}>
                      <button onClick={() => launch(project, 'editor')}><PencilLine size={15} />{t('studio.edit')}</button>
                      <button onClick={() => setExportTarget(project)}><Share2 size={15} />{t('library.export')}</button>
                      <button className="text-danger" onClick={() => setDeleteTarget(project)}><Trash2 size={15} />{t('library.deleteTitle')}</button>
                    </Menu>
                  </div>
                </article>
              )
            })}
          </>}
      </div>
      {dragging && <div className="pointer-events-none fixed inset-x-4 bottom-4 top-12 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-sheet backdrop-blur"><div className="text-center"><Upload size={36} className="mx-auto text-accent" /><p className="mt-4 text-lg font-bold">{t('library.dropTitle')}</p><p className="mt-2 text-sm text-muted">{t('library.dropHint')}</p></div></div>}
      {packLoading && <div className=" fixed inset-0 z-40 flex items-center justify-center bg-sheet backdrop-blur-[2px]"><div className="panel flex items-center gap-3 px-5 py-4 text-sm font-medium"><Loader2 size={18} className="animate-spin text-accent" />{t('library.readingPack')}</div></div>}
      {deleteTarget && <Modal title={t('library.deleteConfirmTitle')} description={t('library.deleteConfirmDesc', { title: deleteTarget.title })} closeDisabled={deleting} onClose={() => setDeleteTarget(null)}><div className="px-6 py-5 text-xs leading-5 text-muted">{t('library.deleteConfirmBody')}</div><footer className="flex justify-end gap-3 border-t border-line px-6 py-4"><button className="btn-secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>{t('common.cancel')}</button><button disabled={deleting} onClick={() => void confirmDelete()} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"><Trash2 size={16} />{deleting ? t('common.deleting') : t('common.confirmDelete')}</button></footer></Modal>}
      {exportTarget && <ShareExportDialog project={exportTarget} onClose={() => setExportTarget(null)} />}
      {packPreview && (
        <ShareImportDialog
          preview={packPreview}
          onClose={() => setPackPreview(null)}
          onImported={async (id) => {
            setPackPreview(null)
            await refreshProjects()
            await openProject(id)
          }}
        />
      )}
    </div>
  )
}

function Menu({ label, primary, disabled, children }: { label: string; primary?: boolean; disabled?: boolean; children: React.ReactNode }) {
  const [position, setPosition] = useState<React.CSSProperties>()
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!position) return
    const dismiss = () => setPosition(undefined)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [position])
  return <div onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPosition(undefined) }}
    onKeyDown={event => { if (event.key === 'Escape') { setPosition(undefined); trigger.current?.focus() } }}>
    <button ref={trigger} disabled={disabled} className={primary ? 'btn-accent' : 'icon-btn'} title={label} aria-expanded={!!position}
      onClick={event => {
        const r = event.currentTarget.getBoundingClientRect()
        setPosition(position ? undefined : { right: window.innerWidth - r.right, ...(r.bottom + 150 > window.innerHeight ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
      }}>
      {primary ? <><Plus size={17} />{label}</> : <Ellipsis size={18} />}
    </button>
    {position && <div className="menu panel" style={position} onClick={() => setPosition(undefined)}>{children}</div>}
  </div>
}
