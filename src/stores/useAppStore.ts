import { create } from 'zustand'
import type { AppSettings, Project, Region, Segment } from '../types'

type View = 'library' | 'editor' | 'practice'

interface AppState {
  view: View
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
  projects: [],
  currentProject: null,
  segments: [],
  settings: { provider: 'groq', apiKey: '', qwenApiKey: '', localModel: 'small.en', playbackRate: 1, loopPause: 1, strictCase: false, snapEnabled: true },
  region: null,
  loading: true,

  bootstrap: async () => {
    const [projects, settings] = await Promise.all([window.api.listProjects(), window.api.getSettings()])
    set({ projects, settings, loading: false })
  },
  refreshProjects: async () => set({ projects: await window.api.listProjects() }),
  openProject: async (id, view = 'editor') => {
    const [project, segments] = await Promise.all([window.api.getProject(id), window.api.listSegments(id)])
    if (!project) throw new Error('项目不存在或已被删除')
    const hasSavedRegion = project.last_region_end > project.last_region_start
    const fallback = segments[0] ? { start: segments[0].start_time, end: segments[0].end_time } : null
    set({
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
    if (project) {
      set({ currentProject: { ...project, last_region_start: region.start, last_region_end: region.end } })
      if (persist) void window.api.saveRegion(project.id, region.start, region.end)
    }
  },
  setSettings: (settings) => set({ settings }),
  setCurrentProject: (currentProject) => set({ currentProject }),
  refreshSegments: async () => {
    const project = get().currentProject
    if (project) set({ segments: await window.api.listSegments(project.id) })
  },
  removeProject: async (id) => {
    await window.api.deleteProject(id)
    set({ projects: get().projects.filter((project) => project.id !== id) })
  },
}))
