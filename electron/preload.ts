import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppSettings, ImportProgress, PracticeResult } from '../src/types'

const api = {
  selectMedia: () => ipcRenderer.invoke('dialog:select-media'),
  relocateMedia: () => ipcRenderer.invoke('dialog:relocate-media'),
  importProject: (sourcePath: string, title: string) => ipcRenderer.invoke('project:import', sourcePath, title),
  onImportProgress: (callback: (progress: ImportProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ImportProgress) => callback(progress)
    ipcRenderer.on('import:progress', listener)
    return () => ipcRenderer.removeListener('import:progress', listener)
  },
  listProjects: () => ipcRenderer.invoke('projects:list'),
  getProject: (id: string) => ipcRenderer.invoke('projects:get', id),
  deleteProject: (id: string) => ipcRenderer.invoke('projects:delete', id),
  saveRegion: (id: string, start: number, end: number) => ipcRenderer.invoke('projects:save-region', id, start, end),
  relocateProject: (id: string, sourcePath: string) => ipcRenderer.invoke('projects:relocate', id, sourcePath),
  listSegments: (projectId: string) => ipcRenderer.invoke('segments:list', projectId),
  updateSegment: (id: number, text: string) => ipcRenderer.invoke('segments:update', id, text),
  splitSegment: (id: number, cursor?: number) => ipcRenderer.invoke('segments:split', id, cursor),
  mergeSegment: (id: number) => ipcRenderer.invoke('segments:merge', id),
  recordPractice: (projectId: string, result: PracticeResult) => ipcRenderer.invoke('practice:record', projectId, result),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings),
  getFilePath: (file: File) => webUtils.getPathForFile(file),
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  maximizeWindow: () => ipcRenderer.send('window:maximize'),
  closeWindow: () => ipcRenderer.send('window:close'),
  setFullScreen: (on: boolean) => ipcRenderer.send('window:set-fullscreen', on),
}

contextBridge.exposeInMainWorld('api', api)
