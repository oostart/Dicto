import ffmpeg from 'fluent-ffmpeg'
import ffmpegPath from 'ffmpeg-static'
import fs from 'node:fs'
import path from 'node:path'
import { tm } from './i18n'

if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath.replace('app.asar', 'app.asar.unpacked'))

export interface AudioChunk {
  path: string
  offset: number
}

export function extractAudio(
  sourcePath: string,
  outputPath: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<number> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError())
      return
    }
    let duration = 0
    let aborted = false
    const command = ffmpeg(sourcePath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioCodec('pcm_s16le')
      .format('wav')
      .on('codecData', (data) => {
        duration = parseDuration(data.duration)
      })
      .on('progress', (progress) => {
        if (progress.timemark && duration > 0) {
          onProgress?.(Math.min(99, (parseDuration(progress.timemark) / duration) * 100))
        }
      })
      .on('end', () => {
        cleanup()
        resolve(duration)
      })
      .on('error', (error) => {
        cleanup()
        if (aborted) reject(cancelledError())
        else reject(new Error(tm('error.audioExtract', { detail: error.message })))
      })

    const onAbort = () => {
      aborted = true
      try {
        command.kill('SIGKILL')
      } catch {
        // 进程尚未启动时 kill 会抛错，直接按取消收尾
      }
      reject(cancelledError())
    }
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    signal?.addEventListener('abort', onAbort, { once: true })
    command.save(outputPath)
  })
}

export function splitAudio(audioPath: string, segmentSeconds = 600): Promise<AudioChunk[]> {
  const chunkDir = path.join(path.dirname(audioPath), 'chunks')
  fs.mkdirSync(chunkDir, { recursive: true })
  const pattern = path.join(chunkDir, 'chunk_%04d.wav')
  return new Promise((resolve, reject) => {
    ffmpeg(audioPath)
      .outputOptions(['-f', 'segment', '-segment_time', String(segmentSeconds), '-c', 'copy'])
      .output(pattern)
      .on('end', () => {
        const files = fs.readdirSync(chunkDir).filter((file) => /^chunk_\d+\.wav$/.test(file)).sort()
        resolve(files.map((file, index) => ({ path: path.join(chunkDir, file), offset: index * segmentSeconds })))
      })
      .on('error', (error) => reject(new Error(tm('error.audioSlice', { detail: error.message }))))
      .run()
  })
}

export function cleanupChunks(audioPath: string) {
  fs.rmSync(path.join(path.dirname(audioPath), 'chunks'), { recursive: true, force: true })
}

function cancelledError() {
  const error = new Error('IMPORT_CANCELLED')
  error.name = 'AbortError'
  return error
}

function parseDuration(value: string): number {
  const match = value.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/)
  if (!match) return 0
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
}
