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
  practice_completed_count?: number
  review_count?: number
  practice_rounds?: number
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
export type Locale = 'en' | 'zh'

export type ShortcutAction =
  | 'practiceReplay'
  | 'practicePlayPause'
  | 'practiceSeekBackward'
  | 'practiceSeekForward'
  | 'practiceHint'
  | 'practiceFinish'
  | 'practiceExit'
  | 'editorPlayPause'
  | 'editorReplay'
  | 'editorSeekBackward'
  | 'editorSeekForward'
  | 'editorSeekBackwardFine'
  | 'editorSeekForwardFine'
  | 'editorUndo'

export type ShortcutMap = Record<ShortcutAction, string>

export interface AppSettings {
  provider: TranscriptionProvider
  apiKey: string
  qwenApiKey: string
  localModel: LocalWhisperModel
  playbackRate: number
  strictCase: boolean
  snapEnabled: boolean
  locale: Locale
  shortcuts: ShortcutMap
}

export interface Attempt {
  errors: number
  hints: number
}

export interface PracticeDay {
  date: string
  count: number
  clean: number
}

export interface PracticeResult {
  startTime: number
  endTime: number
  accuracy: number
  wpm: number
}

export interface PracticeProgress {
  currentSegmentId: number | null
  completedSegmentIds: number[]
  completedRounds: number
  roundCompleted: boolean
}

export interface PackSegment {
  start: number
  end: number
  text: string
  edited: boolean
}

export interface PackMediaInfo {
  kind: 'video' | 'audio'
  file_name: string
  size: number
}

export interface PackEntry {
  name: 'media' | 'audio'
  size: number
}

export interface PackManifest {
  format: 'listenwrite.pack'
  version: 1
  app_version: string
  exported_at: string
  project: {
    title: string
    duration: number
    region: Region
  }
  media: PackMediaInfo | null
  audio: { size: number }
  segments: PackSegment[]
  entries: PackEntry[]
}

export interface PackPreview {
  path: string
  title: string
  duration: number
  segment_count: number
  has_media: boolean
  media_kind: 'video' | 'audio' | null
  media_file_name: string | null
  media_size: number
  audio_size: number
  exported_at: string
  duplicate_title: boolean
}

export type PackStage = 'write' | 'copy' | 'save'

export interface PackProgress {
  stage: PackStage
  progress: number
  message: string
}

export interface PackExportResult {
  canceled: boolean
  path?: string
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

export interface DataDirInfo {
  dir: string
  custom: boolean
}

export type RelocatePhase = 'copy' | 'verify' | 'switch' | 'clean'

export interface RelocateProgress {
  phase: RelocatePhase
  progress: number
  message: string
}

export interface RelocateResult {
  ok: boolean
  warning?: string
}

export interface DesktopApi {
  selectMedia: () => Promise<{ path: string; title: string } | null>
  relocateMedia: () => Promise<{ path: string; title: string } | null>
  importProject: (sourcePath: string, title: string) => Promise<Project | null>
  cancelImport: () => Promise<void>
  onImportProgress: (callback: (progress: ImportProgress) => void) => () => void
  startSample: () => Promise<string>
  practiceWeek: () => Promise<PracticeDay[]>
  reviewSegments: (projectId: string) => Promise<Segment[]>
  completeReview: (projectId: string, segmentId: number, attempt: Attempt) => Promise<void>
  listProjects: () => Promise<Project[]>
  getProject: (id: string) => Promise<Project | null>
  deleteProject: (id: string) => Promise<void>
  saveRegion: (id: string, start: number, end: number) => Promise<void>
  relocateProject: (id: string, sourcePath: string) => Promise<Project | null>
  listSegments: (projectId: string) => Promise<Segment[]>
  updateSegment: (id: number, text: string) => Promise<void>
  splitSegment: (id: number, cursor?: number) => Promise<void>
  mergeSegment: (id: number) => Promise<void>
  updateSegmentTimes: (id: number, start: number, end: number) => Promise<void>
  undoLastEdit: (projectId: string) => Promise<number | null>
  recordPractice: (projectId: string, result: PracticeResult) => Promise<void>
  getPracticeProgress: (projectId: string) => Promise<PracticeProgress>
  savePracticePosition: (projectId: string, segmentId: number) => Promise<void>
  completePracticeSegment: (projectId: string, segmentId: number, nextSegmentId: number | null, attempt: Attempt) => Promise<PracticeProgress>
  resetPracticeProgress: (projectId: string, firstSegmentId: number) => Promise<void>
  getSettings: () => Promise<AppSettings>
  saveSettings: (settings: AppSettings) => Promise<void>
  exportPack: (projectId: string) => Promise<PackExportResult>
  pickPack: () => Promise<PackPreview | null>
  previewPack: (packPath: string) => Promise<PackPreview>
  importPack: (packPath: string) => Promise<{ id: string }>
  revealPack: (packPath: string) => Promise<void>
  onPackProgress: (callback: (progress: PackProgress) => void) => () => void
  getFilePath: (file: File) => string
  minimizeWindow: () => void
  maximizeWindow: () => void
  closeWindow: () => void
  setFullScreen: (on: boolean) => void
  openDataDir: () => Promise<void>
  getDataDir: () => Promise<DataDirInfo>
  chooseDataLocation: () => Promise<string | null>
  relocateData: (dataDir: string) => Promise<RelocateResult>
  onRelocateProgress: (callback: (progress: RelocateProgress) => void) => () => void
}
