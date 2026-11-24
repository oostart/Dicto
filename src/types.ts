export interface Project {
  id: string
  title: string
  source_path: string
  audio_path: string
  duration: number
  last_region_start: number
  last_region_end: number
  created_at: string
  updated_at: string
  segment_count?: number
  last_practiced_at?: string | null
  audio_url?: string
  source_url?: string
  source_exists?: boolean
}

export interface Segment {
  id: number
  project_id: string
  seq_index: number
  start_time: number
  end_time: number
  text: string
  is_edited: number
}

export type TranscriptionProvider = 'groq' | 'qwen' | 'local'
export type LocalWhisperModel = 'base.en' | 'small.en'

export interface AppSettings {
  provider: TranscriptionProvider
  apiKey: string
  qwenApiKey: string
  localModel: LocalWhisperModel
  playbackRate: number
  loopPause: number
  blindMode: boolean
  strictCase: boolean
}

export interface PracticeLog {
  id: number
  project_id: string
  start_time: number
  end_time: number
  accuracy: number
  wpm: number
  practiced_at: string
}

export interface PracticeResult {
  startTime: number
  endTime: number
  accuracy: number
  wpm: number
}

export type ImportStage = 'extract' | 'transcribe' | 'save'

export interface ImportProgress {
  stage: ImportStage
  progress: number
  message: string
}

export interface Region {
  start: number
  end: number
}

export interface DesktopApi {
  selectMedia: () => Promise<{ path: string; title: string } | null>
  relocateMedia: () => Promise<{ path: string; title: string } | null>
  importProject: (sourcePath: string, title: string) => Promise<Project>
  onImportProgress: (callback: (progress: ImportProgress) => void) => () => void
  listProjects: () => Promise<Project[]>
  getProject: (id: string) => Promise<Project | null>
  deleteProject: (id: string) => Promise<void>
  saveRegion: (id: string, start: number, end: number) => Promise<void>
  relocateProject: (id: string, sourcePath: string) => Promise<Project | null>
  listSegments: (projectId: string) => Promise<Segment[]>
  updateSegment: (id: number, text: string) => Promise<void>
  splitSegment: (id: number, cursor?: number) => Promise<void>
  mergeSegment: (id: number) => Promise<void>
  recordPractice: (projectId: string, result: PracticeResult) => Promise<void>
  getSettings: () => Promise<AppSettings>
  saveSettings: (settings: AppSettings) => Promise<void>
  getFilePath: (file: File) => string
  minimizeWindow: () => void
  maximizeWindow: () => void
  closeWindow: () => void
  setFullScreen: (on: boolean) => void
}
