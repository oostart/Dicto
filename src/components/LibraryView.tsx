import { useMemo, useState } from 'react'
import { AudioLines, ChevronRight, Clock3, FilePlus2, FolderOpen, HardDrive, Loader2, PackageOpen, Search, Share2, Trash2, Upload, X } from 'lucide-react'
import { useAppStore } from '../stores/useAppStore'
import { useT } from '../i18n/useT'
import { formatRelativeDate, formatTime } from '../utils/format'
import Modal from './Modal'
import ShareExportDialog from './ShareExportDialog'
import ShareImportDialog from './ShareImportDialog'
import type { PackPreview, Project } from '../types'

interface Props {
  onImport: () => void
  onDropped: (source: { path: string; title: string }) => void
}

const accents = ['bg-[#e9edff] text-[#5c6fd0]', 'bg-[#e4f5ee] text-[#37866a]', 'bg-[#fff0e3] text-[#b87942]', 'bg-[#f2e9fa] text-[#8964a6]']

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
  const filtered = useMemo(() => projects.filter((project) => project.title.toLowerCase().includes(query.toLowerCase())), [projects, query])
  const totalSeconds = projects.reduce((sum, project) => sum + project.duration, 0)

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
      setError(reason instanceof Error ? reason.message : t('common.deleteFailed'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="relative h-full overflow-y-auto" onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false) }} onDrop={handleDrop}>
      <div className="mx-auto max-w-[1180px] px-10 pb-14 pt-10">
        <section className="flex items-end justify-between">
          <div>
            <div className="mb-3 flex items-center gap-2 text-xs font-medium text-[#728076]"><span className="h-1.5 w-1.5 rounded-full bg-mint" /> {t('library.badge')}</div>
            <h1 className="text-[32px] font-bold leading-tight tracking-[-.035em] text-ink">{t('library.heroTitle')}</h1>
            <p className="mt-3 text-sm text-muted">{t('library.heroSubtitle')}</p>
          </div>
          <div className="flex items-center gap-3">
            <button className="btn-secondary h-11 px-5" disabled={packLoading} onClick={() => void openPack()}><PackageOpen size={18} />{t('library.importPack')}</button>
            <button className="btn-accent h-11 px-5" onClick={onImport}><FilePlus2 size={18} />{t('library.importMedia')}</button>
          </div>
        </section>

        <section className="mt-8 grid grid-cols-3 gap-4">
          <StatCard icon={<FolderOpen size={18} />} label={t('library.statMaterials')} value={String(projects.length)} unit={t('library.statMaterialsUnit')} />
          <StatCard icon={<Clock3 size={18} />} label={t('library.statDuration')} value={formatTime(totalSeconds)} unit={t('library.statDurationUnit')} />
          <StatCard icon={<AudioLines size={18} />} label={t('library.statLastPracticed')} value={formatRelativeDate(projects.find((p) => p.last_practiced_at)?.last_practiced_at)} unit={t('library.statLastPracticedUnit')} />
        </section>

        <section className="mt-10">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-3"><h2 className="text-base font-bold">{t('library.myMaterials')}</h2><span className="rounded-full bg-[#e9ebf1] px-2 py-0.5 text-[11px] font-semibold text-muted">{projects.length}</span></div>
            <div className="relative w-64"><Search size={15} className="absolute left-3 top-2.5 text-[#9ca3b2]" /><input value={query} onChange={(event) => setQuery(event.target.value)} className="h-9 w-full rounded-lg border border-[#e2e5eb] bg-white pl-9 pr-8 text-xs focus:border-accent" placeholder={t('library.searchPlaceholder')} />{query && <button onClick={() => setQuery('')} className="absolute right-2 top-2 text-muted"><X size={15} /></button>}</div>
          </div>

          {error && <div className="mb-4 flex items-center justify-between rounded-xl bg-red-50 px-4 py-3 text-xs text-red-600"><span>{error}</span><button onClick={() => setError('')}><X size={14} /></button></div>}

          {projects.length === 0 ? (
            <button onClick={onImport} className="panel group flex w-full flex-col items-center justify-center border-dashed px-8 py-16 text-center transition hover:border-accent hover:bg-[#fbfbff]">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#eef0ff] text-accent transition group-hover:scale-105"><Upload size={28} /></div>
              <h3 className="mt-5 text-base font-bold">{t('library.emptyTitle')}</h3>
              <p className="mt-2 max-w-md text-xs leading-6 text-muted">{t('library.emptyFormats')}<br />{t('library.emptyHint')}</p>
              <span className="btn-secondary mt-5"><FilePlus2 size={16} />{t('library.chooseFile')}</span>
            </button>
          ) : filtered.length === 0 ? (
            <div className="panel py-14 text-center text-sm text-muted">{t('library.noResults', { query })}</div>
          ) : (
            <div className="space-y-3">
              {filtered.map((project, index) => {
                const segmentCount = project.segment_count ?? 0
                const completedCount = Math.max(0, Math.min(project.practice_completed_count ?? 0, segmentCount))
                const completionPercent = segmentCount ? Math.round((completedCount / segmentCount) * 100) : 0
                const completedRounds = project.practice_rounds ?? 0
                return (
                <article key={project.id} onClick={() => void openProject(project.id)} className="panel group relative flex cursor-pointer items-center gap-5 p-4 transition hover:-translate-y-0.5 hover:border-[#d8dcea] hover:shadow-soft">
                  <div className={`flex h-[72px] w-[72px] shrink-0 flex-col items-center justify-center rounded-xl ${accents[index % accents.length]}`}><AudioLines size={24} /><span className="mt-1.5 text-[9px] font-bold tracking-wider">{formatTime(project.duration)}</span></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><h3 className="truncate text-[15px] font-bold text-ink">{project.title}</h3>{project.source_path && project.source_exists === false && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">{t('common.sourceMissing')}</span>}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted"><span>{t('common.segmentCount', { count: segmentCount })}</span><span>{formatRelativeDate(project.last_practiced_at)}</span>{completedCount > 0 && <span>{t('library.practiceProgress', { percent: completionPercent })}</span>}{completedRounds > 0 && <span>{t('library.practiceRounds', { count: completedRounds })}</span>}<span className="flex items-center gap-1"><HardDrive size={11} />{t('common.storedLocally')}</span></div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e3e6ec] bg-white px-3 text-xs font-medium text-ink transition hover:border-[#cdd2dc] hover:bg-[#fafbfc]" title={t('library.exportTitle')} onClick={(event) => { event.stopPropagation(); setExportTarget(project) }} onDoubleClick={(event) => event.stopPropagation()}><Share2 size={14} />{t('library.export')}</button>
                    <button className="icon-btn opacity-0 transition group-hover:opacity-100" title={t('library.deleteTitle')} onClick={(event) => { event.stopPropagation(); setDeleteTarget(project) }}><Trash2 size={16} /></button>
                    <ChevronRight size={18} className="ml-1 text-[#b3b9c5] transition group-hover:translate-x-1 group-hover:text-accent" />
                  </div>
                </article>
                )
              })}
            </div>
          )}
          <p className="mt-5 text-center text-[11px] text-muted">{t('library.footerHint')}</p>
        </section>
      </div>

      {dragging && <div className="pointer-events-none fixed inset-x-4 bottom-4 top-12 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-white/90 backdrop-blur"><div className="text-center"><Upload size={36} className="mx-auto text-accent" /><p className="mt-4 text-lg font-bold">{t('library.dropTitle')}</p><p className="mt-2 text-sm text-muted">{t('library.dropHint')}</p></div></div>}
      {packLoading && <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-white/70 backdrop-blur-[2px]"><div className="panel flex items-center gap-3 px-5 py-4 text-sm font-medium"><Loader2 size={18} className="animate-spin text-accent" />{t('library.readingPack')}</div></div>}
      {deleteTarget && <Modal title={t('library.deleteConfirmTitle')} description={t('library.deleteConfirmDesc', { title: deleteTarget.title })} onClose={() => setDeleteTarget(null)}><div className="px-6 py-5 text-xs leading-5 text-muted">{t('library.deleteConfirmBody')}</div><footer className="flex justify-end gap-3 border-t border-[#eceef3] bg-[#fafbfc] px-6 py-4"><button className="btn-secondary" onClick={() => setDeleteTarget(null)}>{t('common.cancel')}</button><button disabled={deleting} onClick={() => void confirmDelete()} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"><Trash2 size={16} />{deleting ? t('common.deleting') : t('common.confirmDelete')}</button></footer></Modal>}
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

function StatCard({ icon, label, value, unit }: { icon: React.ReactNode; label: string; value: string; unit: string }) {
  return <div className="panel flex items-center gap-4 px-5 py-4"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f0f2f7] text-[#68738b]">{icon}</div><div><p className="text-[11px] text-muted">{label}</p><div className="mt-1 flex items-baseline gap-2"><span className="text-lg font-bold tracking-tight text-ink">{value}</span><span className="text-[10px] text-[#a0a6b2]">{unit}</span></div></div></div>
}
