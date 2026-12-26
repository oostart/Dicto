import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppSettings, Attempt, ImportProgress, PackProgress, PracticeResult, RelocateProgress } from '../src/types'

const api = {
  selectMedia: () => ipcRenderer.invoke('dialog:select-media'),
  relocateMedia: () => ipcRenderer.invoke('dialog:relocate-media'),
  importProject: (sourcePath: string, title: string) => ipcRenderer.invoke('project:import', sourcePath, title),
  cancelImport: () => ipcRenderer.invoke('import:cancel'),
  onImportProgress: (callback: (progress: ImportProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ImportProgress) => callback(progress)
    ipcRenderer.on('import:progress', listener)
    return () => ipcRenderer.removeListener('import:progress', listener)
  },
  startSample: () => ipcRenderer.invoke('projects:sample'),
  practiceWeek: () => ipcRenderer.invoke('practice:week'),
  reviewSegments: (id: string) => ipcRenderer.invoke('practice:review-list', id),
  completeReview: (id: string, segmentId: number, attempt: Attempt) => ipcRenderer.invoke('practice:review', id, segmentId, attempt),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  getProject: (id: string) => ipcRenderer.invoke('projects:get', id),
  deleteProject: (id: string) => ipcRenderer.invoke('projects:delete', id),
  saveRegion: (id: string, start: number, end: number) => ipcRenderer.invoke('projects:save-region', id, start, end),
  relocateProject: (id: string, sourcePath: string) => ipcRenderer.invoke('projects:relocate', id, sourcePath),
  listSegments: (projectId: string) => ipcRenderer.invoke('segments:list', projectId),
  updateSegment: (id: number, text: string) => ipcRenderer.invoke('segments:update', id, text),
  splitSegment: (id: number, cursor?: number) => ipcRenderer.invoke('segments:split', id, cursor),
  mergeSegment: (id: number) => ipcRenderer.invoke('segments:merge', id),
  updateSegmentTimes: (id: number, start: number, end: number) => ipcRenderer.invoke('segments:update-times', id, start, end),
  undoLastEdit: (projectId: string) => ipcRenderer.invoke('segments:undo', projectId),
  recordPractice: (projectId: string, result: PracticeResult) => ipcRenderer.invoke('practice:record', projectId, result),
  getPracticeProgress: (projectId: string) => ipcRenderer.invoke('practice:get-progress', projectId),
  savePracticePosition: (projectId: string, segmentId: number) => ipcRenderer.invoke('practice:save-position', projectId, segmentId),
  completePracticeSegment: (projectId: string, segmentId: number, nextSegmentId: number | null, attempt: Attempt) => ipcRenderer.invoke('practice:complete-segment', projectId, segmentId, nextSegmentId, attempt),
  resetPracticeProgress: (projectId: string, firstSegmentId: number) => ipcRenderer.invoke('practice:reset-progress', projectId, firstSegmentId),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings),
  exportPack: (projectId: string) => ipcRenderer.invoke('pack:export', projectId),
  pickPack: () => ipcRenderer.invoke('pack:pick'),
  previewPack: (packPath: string) => ipcRenderer.invoke('pack:preview', packPath),
  importPack: (packPath: string) => ipcRenderer.invoke('pack:import', packPath),
  revealPack: (packPath: string) => ipcRenderer.invoke('pack:reveal', packPath),
  onPackProgress: (callback: (progress: PackProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: PackProgress) => callback(progress)
    ipcRenderer.on('pack:progress', listener)
    return () => ipcRenderer.removeListener('pack:progress', listener)
  },
  getFilePath: (file: File) => webUtils.getPathForFile(file),
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  maximizeWindow: () => ipcRenderer.send('window:maximize'),
  closeWindow: () => ipcRenderer.send('window:close'),
  setFullScreen: (on: boolean) => ipcRenderer.send('window:set-fullscreen', on),
  openDataDir: () => ipcRenderer.invoke('app:open-data-dir'),
  getDataDir: () => ipcRenderer.invoke('data:get-dir'),
  chooseDataLocation: () => ipcRenderer.invoke('data:choose-location'),
  relocateData: (dataDir: string) => ipcRenderer.invoke('data:relocate', dataDir),
  onRelocateProgress: (callback: (progress: RelocateProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: RelocateProgress) => callback(progress)
    ipcRenderer.on('data:relocate-progress', listener)
    return () => ipcRenderer.removeListener('data:relocate-progress', listener)
  },
}

contextBridge.exposeInMainWorld('api', api)
