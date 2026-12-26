import { create } from 'zustand'
import { setLocale as setCoreLocale, t } from '../i18n'
import type { AppSettings, Project, Region, Segment } from '../types'
import { DEFAULT_SHORTCUTS } from '../utils/shortcuts'

type View = 'library' | 'editor' | 'practice' | 'review'

interface AppState {
  view: View
  fromLibrary: boolean
  projects: Project[]
  currentProject: Project | null
  segments: Segment[]
  settings: AppSettings
  region: Region | null
  loading: boolean
  bootstrap: () => Promise<void>
  refreshProjects: () => Promise<void>
  openProject: (id: string, view?: View) => Promise<void>
  goLibrary: () => void
  setView: (view: View) => void
  setRegion: (region: Region, persist?: boolean) => void
  setSettings: (settings: AppSettings) => void
  setCurrentProject: (project: Project) => void
  refreshSegments: () => Promise<void>
  removeProject: (id: string) => Promise<void>
}

export const useAppStore = create<AppState>((set, get) => ({
  view: 'library',
  fromLibrary: false,
  projects: [],
  currentProject: null,
  segments: [],
  settings: { provider: 'local', apiKey: '', qwenApiKey: '', localModel: 'small.en', playbackRate: 1, strictCase: false, snapEnabled: true, locale: 'en', shortcuts: { ...DEFAULT_SHORTCUTS } },
  region: null,
  loading: true,

  bootstrap: async () => {
    const [projects, settings] = await Promise.all([window.api.listProjects(), window.api.getSettings()])
    setCoreLocale(settings.locale)
    set({ projects, settings, loading: false })
  },
  refreshProjects: async () => set({ projects: await window.api.listProjects() }),
  openProject: async (id, view = 'editor') => {
    const [project, segments] = await Promise.all([window.api.getProject(id), view === 'review' ? window.api.reviewSegments(id) : window.api.listSegments(id)])
    if (!project) throw new Error(t('error.projectMissing'))
    const hasSavedRegion = view !== 'review' && project.last_region_end > project.last_region_start
    const fallback = segments[0] ? { start: segments[0].start_time, end: segments[0].end_time } : null
    set({
      fromLibrary: view === 'practice' || view === 'review',
      currentProject: project,
      segments,
      view,
      region: hasSavedRegion ? { start: project.last_region_start, end: project.last_region_end } : fallback,
    })
  },
  goLibrary: () => {
    set({ view: 'library', currentProject: null, segments: [], region: null })
    void get().refreshProjects()
  },
  setView: (view) => set({ view }),
  setRegion: (region, persist = true) => {
    const project = get().currentProject
    set({ region })
    if (project && get().view !== 'review') {
      set({ currentProject: { ...project, last_region_start: region.start, last_region_end: region.end } })
      if (persist) void window.api.saveRegion(project.id, region.start, region.end)
    }
  },
  setSettings: (settings) => {
    setCoreLocale(settings.locale)
    set({ settings })
  },
  setCurrentProject: (currentProject) => set({ currentProject }),
  refreshSegments: async () => {
    const project = get().currentProject
    if (!project) return
    const segments = await window.api.listSegments(project.id)
    if (get().currentProject?.id === project.id && get().view !== 'review') set({ segments })
  },
  removeProject: async (id) => {
    await window.api.deleteProject(id)
    await get().refreshProjects()
  },
}))
