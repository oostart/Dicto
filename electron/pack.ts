import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import type { PackEntry, PackManifest, PackMediaInfo, PackPreview, Project, Segment } from '../src/types'
import { createProject, deleteProject, insertSegments, saveRegion } from './db'
import { tm } from './i18n'
import { projectFolderName, projectFolderRelPath, safeFileName } from './paths'

const MAGIC = 'LWPK'
const PACK_FORMAT = 'listenwrite.pack'
const PACK_VERSION = 1
const MAX_HEADER_BYTES = 16 * 1024 * 1024

export interface PackSource {
  path: string
  fileName: string
  kind: 'video' | 'audio'
}

interface PackExportPayload {
  project: Project
  segments: Segment[]
  source: PackSource | null
  audio: { path: string; size: number }
}

interface PackBlob {
  name: PackEntry['name']
  path: string
  size: number
}

function readPackManifest(packPath: string): { manifest: PackManifest; blobOffset: number } {
  const stat = fs.statSync(packPath)
  if (stat.size < 9) throw new Error(tm('error.packCorrupt'))
  const fd = fs.openSync(packPath, 'r')
  try {
    const head = Buffer.alloc(9)
    fs.readSync(fd, head, 0, 9, 0)
    if (head.toString('ascii', 0, 4) !== MAGIC) throw new Error(tm('error.packInvalid'))
    if (head[4] > PACK_VERSION) throw new Error(tm('error.packTooNew'))
    const headerLength = head.readUInt32BE(5)
    if (headerLength <= 0 || headerLength > MAX_HEADER_BYTES || 9 + headerLength > stat.size) throw new Error(tm('error.packCorrupt'))
    const header = Buffer.alloc(headerLength)
    fs.readSync(fd, header, 0, headerLength, 9)
    let manifest: PackManifest
    try {
      manifest = JSON.parse(header.toString('utf8')) as PackManifest
    } catch {
      throw new Error(tm('error.packCorrupt'))
    }
    if (manifest?.format !== PACK_FORMAT || !manifest.project || !Array.isArray(manifest.segments) || !Array.isArray(manifest.entries)) {
      throw new Error(tm('error.packCorrupt'))
    }
    const invalidEntry = manifest.entries.some((entry) => (entry.name !== 'media' && entry.name !== 'audio') || !Number.isFinite(entry.size) || entry.size < 0)
    const blobOffset = 9 + headerLength
    const total = manifest.entries.reduce((sum, entry) => sum + entry.size, 0)
    if (invalidEntry || blobOffset + total !== stat.size) throw new Error(tm('error.packCorrupt'))
    return { manifest, blobOffset }
  } finally {
    fs.closeSync(fd)
  }
}

export function buildPackPreview(packPath: string, existingTitles: string[]): PackPreview {
  const { manifest } = readPackManifest(packPath)
  return {
    path: packPath,
    title: manifest.project.title,
    duration: manifest.project.duration,
    segment_count: manifest.segments.length,
    has_media: Boolean(manifest.media),
    media_kind: manifest.media?.kind ?? null,
    media_file_name: manifest.media?.file_name ?? null,
    media_size: manifest.media?.size ?? 0,
    audio_size: manifest.audio?.size ?? 0,
    exported_at: manifest.exported_at,
    duplicate_title: existingTitles.includes(manifest.project.title),
  }
}

export async function exportPack(
  targetPath: string,
  payload: PackExportPayload,
  onProgress: (progress: number, message: string) => void,
): Promise<void> {
  const { project, segments, source, audio } = payload
  if (!fs.existsSync(audio.path)) throw new Error(tm('error.audioMissing'))

  const blobs: PackBlob[] = []
  if (source && fs.existsSync(source.path)) {
    blobs.push({ name: 'media', path: source.path, size: fs.statSync(source.path).size })
  }
  const audioSize = fs.statSync(audio.path).size
  blobs.push({ name: 'audio', path: audio.path, size: audioSize })

  const sourceBlob = blobs.find((blob) => blob.name === 'media')
  const mediaInfo: PackMediaInfo | null = sourceBlob && source
    ? { kind: source.kind, file_name: path.basename(source.fileName), size: sourceBlob.size }
    : null

  const manifest: PackManifest = {
    format: 'listenwrite.pack',
    version: 1,
    app_version: app.getVersion(),
    exported_at: new Date().toISOString(),
    project: {
      title: project.title,
      duration: project.duration,
      region: { start: project.last_region_start, end: project.last_region_end },
    },
    media: mediaInfo,
    audio: { size: audioSize },
    segments: segments.map((segment) => ({
      start: segment.start_time,
      end: segment.end_time,
      text: segment.text,
      edited: Boolean(segment.is_edited),
    })),
    entries: blobs.map((blob) => ({ name: blob.name, size: blob.size })),
  }

  const header = Buffer.from(JSON.stringify(manifest), 'utf8')
  const totalBytes = 9 + header.length + blobs.reduce((sum, blob) => sum + blob.size, 0)
  const partPath = `${targetPath}.part`
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })

  let written = 9 + header.length
  let lastReport = 0
  const report = (message: string, force = false) => {
    const now = Date.now()
    if (!force && now - lastReport < 100) return
    lastReport = now
    onProgress(Math.min(99, (written / totalBytes) * 100), message)
  }

  const output = fs.createWriteStream(partPath)
  try {
    onProgress(0, tm('progress.writingPack'))
    const meta = Buffer.alloc(9)
    meta.write(MAGIC, 0, 'ascii')
    meta[4] = PACK_VERSION
    meta.writeUInt32BE(header.length, 5)
    output.write(meta)
    output.write(header)

    for (const blob of blobs) {
      const message = blob.name === 'audio'
        ? tm('progress.packingAudio')
        : source?.kind === 'video' ? tm('progress.packingVideo') : tm('progress.packingOriginalAudio')
      await pipeBlob(blob.path, output, (bytes) => {
        written += bytes
        report(message)
      })
    }

    output.end()
    const flushed = finished(output)
    await flushed
    fs.renameSync(partPath, targetPath)
    onProgress(100, tm('progress.packDone'))
  } catch (error) {
    output.destroy()
    fs.rmSync(partPath, { force: true })
    throw error instanceof Error ? error : new Error(tm('error.exportFailed'))
  }
}

export async function importPack(
  packPath: string,
  dataDir: string,
  onProgress: (progress: number, message: string) => void,
): Promise<string> {
  const { manifest, blobOffset } = readPackManifest(packPath)
  if (!manifest.entries.some((entry) => entry.name === 'audio')) throw new Error(tm('error.packNoAudio'))

  const id = randomUUID()
  const title = String(manifest.project.title ?? '').trim() || tm('pack.untitled')
  const projectDir = path.join(dataDir, 'projects', projectFolderName(title, id))
  fs.mkdirSync(projectDir, { recursive: true })

  const totalBytes = manifest.entries.reduce((sum, entry) => sum + entry.size, 0)
  let copied = 0
  let lastReport = 0
  const report = (message: string, force = false) => {
    const now = Date.now()
    if (!force && now - lastReport < 100) return
    lastReport = now
    onProgress(totalBytes > 0 ? Math.min(99, (copied / totalBytes) * 100) : 0, message)
  }

  try {
    let offset = blobOffset
    let sourcePath = ''
    for (const entry of manifest.entries) {
      if (entry.name === 'media') {
        const fileName = uniqueFileName(projectDir, manifest.media?.file_name ?? 'source')
        sourcePath = path.join(projectDir, fileName)
        const message = manifest.media?.kind === 'video' ? tm('progress.restoringVideo') : tm('progress.restoringAudio')
        await extractRange(packPath, offset, entry.size, sourcePath, (bytes) => {
          copied += bytes
          report(message)
        })
      } else {
        await extractRange(packPath, offset, entry.size, path.join(projectDir, 'audio.wav'), (bytes) => {
          copied += bytes
          report(tm('progress.restoringAudioTrack'))
        })
      }
      offset += entry.size
    }

    report(tm('progress.savingDatabase'), true)
    const duration = Number.isFinite(manifest.project.duration) && manifest.project.duration > 0
      ? manifest.project.duration
      : Math.max(0, ...manifest.segments.map((segment) => segment.end))
    createProject({
      id,
      title,
      source_path: sourcePath,
      audio_path: projectFolderRelPath(title, id),
      duration,
    })
    const region = manifest.project.region
    if (region && Number.isFinite(region.start) && Number.isFinite(region.end) && region.end > region.start) {
      saveRegion(id, region.start, region.end)
    }
    insertSegments(id, manifest.segments.map((segment) => ({
      start_time: Number(segment.start) || 0,
      end_time: Number(segment.end) || 0,
      text: String(segment.text ?? ''),
      is_edited: segment.edited ? 1 : 0,
    })))
    onProgress(100, tm('progress.importDone'))
    return id
  } catch (error) {
    deleteProject(id)
    fs.rmSync(projectDir, { recursive: true, force: true })
    throw error instanceof Error ? error : new Error(tm('error.importFailed'))
  }
}

function uniqueFileName(dir: string, rawName: string): string {
  const extension = path.extname(rawName)
  const base = safeFileName(path.basename(rawName, extension)) || 'source'
  const candidate = `${base}${extension}`.toLowerCase() === 'audio.wav' ? `${base}-source${extension}` : `${base}${extension}`
  return fs.existsSync(path.join(dir, candidate)) ? `${base}-source${extension}` : candidate
}

function pipeBlob(sourcePath: string, output: fs.WriteStream, onBytes: (bytes: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const input = fs.createReadStream(sourcePath, { highWaterMark: 1024 * 1024 })
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      input.destroy()
      reject(error)
    }
    input.on('data', (chunk: string | Buffer) => onBytes(Buffer.byteLength(chunk)))
    input.on('error', fail)
    input.on('end', () => {
      if (settled) return
      settled = true
      resolve()
    })
    output.on('error', fail)
    input.pipe(output, { end: false })
  })
}

function extractRange(packPath: string, start: number, size: number, targetPath: string, onBytes: (bytes: number) => void): Promise<void> {
  if (size <= 0) {
    fs.writeFileSync(targetPath, Buffer.alloc(0))
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const input = fs.createReadStream(packPath, { start, end: start + size - 1, highWaterMark: 1024 * 1024 })
    const output = fs.createWriteStream(targetPath)
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      input.destroy()
      output.destroy()
      reject(error)
    }
    input.on('data', (chunk: string | Buffer) => onBytes(Buffer.byteLength(chunk)))
    input.on('error', fail)
    output.on('error', fail)
    output.on('finish', () => {
      if (settled) return
      settled = true
      resolve()
    })
    input.pipe(output)
  })
}
