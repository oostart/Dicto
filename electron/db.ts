import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import type { Attempt, PracticeDay, PracticeProgress, PracticeResult, Project, Segment } from '../src/types'
import { tm } from './i18n'
import { projectFolderName } from './paths'

let db: Database.Database
let dataDir = ''

const MAX_EDITOR_HISTORY = 50

type EditorHistoryEntry =
  | { kind: 'update'; before: Segment }
  | { kind: 'split'; before: Segment; insertedId: number }
  | { kind: 'merge'; before: Segment; removed: Segment }

const editorHistory = new Map<string, EditorHistoryEntry[]>()

function rememberEditorEdit(projectId: string, entry: EditorHistoryEntry) {
  const history = editorHistory.get(projectId) ?? []
  history.push(entry)
  if (history.length > MAX_EDITOR_HISTORY) history.shift()
  editorHistory.set(projectId, history)
}

export function initDatabase(dir: string) {
  editorHistory.clear()
  dataDir = dir
  db = new Database(path.join(dataDir, 'database.sqlite'))
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_path TEXT NOT NULL,
      audio_path TEXT NOT NULL,
      duration REAL DEFAULT 0,
      last_region_start REAL DEFAULT 0,
      last_region_end REAL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS segments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      seq_index INTEGER NOT NULL,
      start_time REAL NOT NULL,
      end_time REAL NOT NULL,
      text TEXT NOT NULL,
      is_edited INTEGER DEFAULT 0,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_segments_project ON segments(project_id, seq_index);
    CREATE TABLE IF NOT EXISTS practice_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      start_time REAL NOT NULL,
      end_time REAL NOT NULL,
      accuracy REAL NOT NULL,
      wpm INTEGER DEFAULT 0,
      practiced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_logs_project ON practice_logs(project_id, practiced_at);
    -- Keep event history when a subtitle is merged. Undo restores the same AUTOINCREMENT id.
    CREATE TABLE IF NOT EXISTS sentence_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      segment_id INTEGER NOT NULL,
      errors INTEGER NOT NULL,
      hints INTEGER NOT NULL,
      practiced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_segment ON sentence_attempts(segment_id, id);
    CREATE INDEX IF NOT EXISTS idx_attempts_date ON sentence_attempts(practiced_at);
    CREATE INDEX IF NOT EXISTS idx_attempts_project ON sentence_attempts(project_id, practiced_at);
    CREATE TABLE IF NOT EXISTS practice_progress (
      project_id TEXT PRIMARY KEY,
      current_segment_id INTEGER,
      completed_rounds INTEGER NOT NULL DEFAULT 0,
      round_completed INTEGER NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (current_segment_id) REFERENCES segments(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS practice_segment_completions (
      project_id TEXT NOT NULL,
      segment_id INTEGER NOT NULL,
      completed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (project_id, segment_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (segment_id) REFERENCES segments(id) ON DELETE CASCADE
    );
  `)
}

// 切换数据目录前必须关闭连接：WAL 只有在 close 时才会合并回主库文件
export function closeDatabase() {
  try {
    db?.close()
  } catch (error) {
    console.warn('[Dicto] 关闭数据库失败：', error)
  }
  dataDir = ''
  editorHistory.clear()
}

// 迁移后校验目标库：完整性检查 + 行数，不通过就回滚
export function verifyDatabase(dir: string): { ok: boolean; projects: number; segments: number; reason?: string } {
  let probe: Database.Database | null = null
  try {
    probe = new Database(path.join(dir, 'database.sqlite'), { readonly: true })
    const integrity = probe.pragma('integrity_check', { simple: true })
    if (String(integrity) !== 'ok') {
      return { ok: false, projects: 0, segments: 0, reason: tm('error.dbIntegrity', { detail: String(integrity) }) }
    }
    const projects = (probe.prepare('SELECT COUNT(*) AS count FROM projects').get() as { count: number }).count
    const segments = (probe.prepare('SELECT COUNT(*) AS count FROM segments').get() as { count: number }).count
    return { ok: true, projects, segments }
  } catch (error) {
    return { ok: false, projects: 0, segments: 0, reason: error instanceof Error ? error.message : tm('error.dbOpenFailed') }
  } finally {
    probe?.close()
  }
}

// 数据目录整体搬家后，落在旧目录内的原文件路径需要跟着改写
export function rewriteSourcePaths(oldRoot: string, newRoot: string): number {
  if (!dataDir) return 0
  const prefix = oldRoot.endsWith(path.sep) ? oldRoot : `${oldRoot}${path.sep}`
  const rows = db.prepare('SELECT id, source_path FROM projects').all() as Array<{ id: string; source_path: string }>
  let count = 0
  for (const row of rows) {
    if (!row.source_path.startsWith(prefix)) continue
    const next = path.join(newRoot, row.source_path.slice(prefix.length))
    db.prepare('UPDATE projects SET source_path = ? WHERE id = ?').run(next, row.id)
    writeProjectSnapshot(row.id)
    count += 1
  }
  return count
}

// 项目目录里的可读快照：SQLite 仍是主数据源，这里只做镜像，失败不影响主流程
function writeProjectSnapshot(projectId: string) {
  if (!dataDir) return
  try {
    const project = getProject(projectId)
    if (!project) return
    const segments = listSegments(projectId)
    const stats = db.prepare('SELECT COUNT(*) AS count, MAX(practiced_at) AS last FROM practice_logs WHERE project_id = ?')
      .get(projectId) as { count: number; last: string | null }
    const dir = path.join(dataDir, 'projects', projectFolderName(project.title, project.id))
    fs.mkdirSync(dir, { recursive: true })
    const payload = {
      snapshot_version: 1,
      saved_at: new Date().toISOString(),
      project: {
        id: project.id,
        title: project.title,
        duration: project.duration,
        region: { start: project.last_region_start, end: project.last_region_end },
        source_path: project.source_path,
        created_at: project.created_at,
        updated_at: project.updated_at,
      },
      segments: segments.map((segment) => ({
        seq_index: segment.seq_index,
        start_time: segment.start_time,
        end_time: segment.end_time,
        text: segment.text,
        is_edited: segment.is_edited,
      })),
      stats: {
        segment_count: segments.length,
        practiced_count: stats.count,
        last_practiced_at: stats.last,
      },
    }
    const target = path.join(dir, 'project.json')
    const temp = `${target}.tmp`
    fs.writeFileSync(temp, JSON.stringify(payload, null, 2), 'utf8')
    fs.renameSync(temp, target)
  } catch (error) {
    console.warn('[Dicto] 写入项目快照失败：', error)
  }
}

function updateAudioPath(id: string, audioPath: string) {
  db.prepare('UPDATE projects SET audio_path = ? WHERE id = ?').run(audioPath, id)
}

// 把旧的 data/media/{UUID} 迁移到 data/projects/{材料名}-{短ID}，并同步数据库路径；幂等
export function migrateProjectFolders() {
  if (!dataDir) return
  const projectsDir = path.join(dataDir, 'projects')
  const legacyDir = path.join(dataDir, 'media')
  try {
    fs.mkdirSync(projectsDir, { recursive: true })
  } catch (error) {
    console.warn('[Dicto] 无法创建 projects 目录：', error)
    return
  }

  for (const project of listProjects()) {
    try {
      const folder = projectFolderName(project.title, project.id)
      const newDir = path.join(projectsDir, folder)
      const oldDir = path.join(legacyDir, project.id)
      const currentDir = path.dirname(path.join(dataDir, project.audio_path))

      if (!fs.existsSync(newDir)) {
        if (fs.existsSync(oldDir)) fs.renameSync(oldDir, newDir)
        else if (currentDir !== legacyDir && fs.existsSync(currentDir)) fs.renameSync(currentDir, newDir)
        else fs.mkdirSync(newDir, { recursive: true })
      }

      const relativeAudio = path.join('projects', folder, 'audio.wav')
      if (project.audio_path !== relativeAudio) updateAudioPath(project.id, relativeAudio)

      // 从分享包导入的项目原文件原本在旧目录里，需要跟着改写绝对路径
      if (project.source_path && path.dirname(project.source_path) === oldDir) {
        updateSourcePath(project.id, path.join(newDir, path.basename(project.source_path)))
      }

      writeProjectSnapshot(project.id)
    } catch (error) {
      console.warn(`[Dicto] 项目目录迁移失败（${project.id}）：`, error)
    }
  }

  try {
    if (fs.existsSync(legacyDir) && fs.readdirSync(legacyDir).length === 0) fs.rmdirSync(legacyDir)
  } catch {
    // 忽略：旧目录仍在使用或权限不足
  }
}

// Only live subtitles qualify. A clean pass retires a sentence until the next miss.
const needsReview = `EXISTS (
  SELECT 1 FROM sentence_attempts a
  WHERE a.id = (SELECT MAX(id) FROM sentence_attempts WHERE segment_id = s.id)
    AND (a.errors > 0 OR a.hints > 0)
)`

export function reviewSegments(projectId: string): Segment[] {
  return db.prepare(`SELECT s.* FROM segments s WHERE s.project_id = ? AND ${needsReview}
    ORDER BY s.seq_index`).all(projectId) as Segment[]
}

export function practiceWeek(): PracticeDay[] {
  return db.prepare(`
    SELECT date(practiced_at, 'localtime') AS date, COUNT(*) AS count,
      SUM(errors = 0 AND hints = 0) AS clean
    FROM sentence_attempts
    WHERE practiced_at >= datetime('now', 'localtime', 'start of day', '-6 days', 'utc')
    GROUP BY date ORDER BY date
  `).all() as PracticeDay[]
}

export function recordAttempt(projectId: string, segmentId: number, attempt: Attempt) {
  if (![attempt.errors, attempt.hints].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new RangeError('Invalid attempt counts')
  }
  const result = db.prepare(`
    INSERT INTO sentence_attempts(project_id, segment_id, errors, hints)
    SELECT project_id, id, ?, ? FROM segments WHERE project_id = ? AND id = ?
  `).run(attempt.errors, attempt.hints, projectId, segmentId)
  if (!result.changes) throw new Error(tm('error.segmentMissing'))
}

export function listProjects(): Project[] {
  return db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM segments s WHERE s.project_id = p.id) AS segment_count,
      (SELECT COUNT(*) FROM segments s WHERE s.project_id = p.id AND ${needsReview}) AS review_count,
      NULLIF(MAX(
        COALESCE((SELECT MAX(practiced_at) FROM practice_logs WHERE project_id = p.id), ''),
        COALESCE((SELECT MAX(practiced_at) FROM sentence_attempts WHERE project_id = p.id), ''),
        COALESCE((SELECT MAX(completed_at) FROM practice_segment_completions WHERE project_id = p.id), '')
      ), '') AS last_practiced_at,
      (SELECT COUNT(*) FROM practice_segment_completions c WHERE c.project_id = p.id) AS practice_completed_count,
      COALESCE((SELECT completed_rounds FROM practice_progress pp WHERE pp.project_id = p.id), 0) AS practice_rounds
    FROM projects p ORDER BY p.updated_at DESC
  `).all() as Project[]
}

export function getProject(id: string): Project | null {
  return (db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Project | undefined) ?? null
}

export function createProject(project: Pick<Project, 'id' | 'title' | 'source_path' | 'audio_path' | 'duration'>) {
  db.prepare(`
    INSERT INTO projects (id, title, source_path, audio_path, duration)
    VALUES (@id, @title, @source_path, @audio_path, @duration)
  `).run(project)
}

export function deleteProject(id: string) {
  db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  editorHistory.delete(id)
}

export function updateSourcePath(id: string, sourcePath: string) {
  db.prepare('UPDATE projects SET source_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sourcePath, id)
  writeProjectSnapshot(id)
}

export function saveRegion(id: string, start: number, end: number) {
  db.prepare('UPDATE projects SET last_region_start = ?, last_region_end = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(start, end, id)
  writeProjectSnapshot(id)
}

export function listSegments(projectId: string): Segment[] {
  return db.prepare('SELECT * FROM segments WHERE project_id = ? ORDER BY seq_index').all(projectId) as Segment[]
}

export function insertSegments(projectId: string, segments: Array<Pick<Segment, 'start_time' | 'end_time' | 'text'> & { is_edited?: number }>) {
  const insert = db.prepare('INSERT INTO segments (project_id, seq_index, start_time, end_time, text, is_edited) VALUES (?, ?, ?, ?, ?, ?)')
  db.transaction((items: typeof segments) => {
    items.forEach((segment, index) => insert.run(projectId, index, segment.start_time, segment.end_time, segment.text, segment.is_edited ?? 0))
  })(segments)
  writeProjectSnapshot(projectId)
}

export function updateSegment(id: number, text: string) {
  const before = db.prepare('SELECT * FROM segments WHERE id = ?').get(id) as Segment | undefined
  if (!before) return
  db.prepare('UPDATE segments SET text = ?, is_edited = 1 WHERE id = ?').run(text, id)
  rememberEditorEdit(before.project_id, { kind: 'update', before })
  touchProjectBySegment(id)
  writeProjectSnapshot(before.project_id)
}

export function splitSegment(id: number, cursor?: number) {
  const segment = db.prepare('SELECT * FROM segments WHERE id = ?').get(id) as Segment | undefined
  if (!segment) throw new Error(tm('error.segmentMissing'))
  const text = segment.text.trim()
  let splitAt = cursor && cursor > 0 && cursor < text.length ? cursor : Math.floor(text.length / 2)
  if (!cursor) {
    const nearestSpace = text.indexOf(' ', splitAt)
    const previousSpace = text.lastIndexOf(' ', splitAt)
    splitAt = nearestSpace >= 0 && (previousSpace < 0 || nearestSpace - splitAt < splitAt - previousSpace) ? nearestSpace : previousSpace
  }
  if (splitAt <= 0 || splitAt >= text.length) throw new Error(tm('error.splitCursor'))
  const left = text.slice(0, splitAt).trim()
  const right = text.slice(splitAt).trim()
  if (!left || !right) throw new Error(tm('error.splitInvalid'))
  const ratio = left.length / (left.length + right.length)
  const middle = segment.start_time + (segment.end_time - segment.start_time) * ratio

  let insertedId = 0
  db.transaction(() => {
    db.prepare('UPDATE segments SET seq_index = seq_index + 1 WHERE project_id = ? AND seq_index > ?').run(segment.project_id, segment.seq_index)
    db.prepare('UPDATE segments SET text = ?, end_time = ?, is_edited = 1 WHERE id = ?').run(left, middle, id)
    const inserted = db.prepare('INSERT INTO segments (project_id, seq_index, start_time, end_time, text, is_edited) VALUES (?, ?, ?, ?, ?, 1)').run(segment.project_id, segment.seq_index + 1, middle, segment.end_time, right)
    insertedId = Number(inserted.lastInsertRowid)
    touchProject(segment.project_id)
  })()
  rememberEditorEdit(segment.project_id, { kind: 'split', before: segment, insertedId })
  writeProjectSnapshot(segment.project_id)
}

export function mergeSegment(id: number) {
  const segment = db.prepare('SELECT * FROM segments WHERE id = ?').get(id) as Segment | undefined
  if (!segment) return
  const next = db.prepare('SELECT * FROM segments WHERE project_id = ? AND seq_index > ? ORDER BY seq_index LIMIT 1').get(segment.project_id, segment.seq_index) as Segment | undefined
  if (!next) throw new Error(tm('error.mergeLast'))
  db.transaction(() => {
    db.prepare('UPDATE segments SET text = ?, end_time = ?, is_edited = 1 WHERE id = ?').run(`${segment.text.trim()} ${next.text.trim()}`, next.end_time, id)
    db.prepare('DELETE FROM segments WHERE id = ?').run(next.id)
    db.prepare('UPDATE segments SET seq_index = seq_index - 1 WHERE project_id = ? AND seq_index > ?').run(segment.project_id, next.seq_index)
    touchProject(segment.project_id)
  })()
  rememberEditorEdit(segment.project_id, { kind: 'merge', before: segment, removed: next })
  writeProjectSnapshot(segment.project_id)
}

export function updateSegmentTimes(id: number, start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return
  const before = db.prepare('SELECT * FROM segments WHERE id = ?').get(id) as Segment | undefined
  if (!before) return
  db.prepare('UPDATE segments SET start_time = ?, end_time = ?, is_edited = 1 WHERE id = ?').run(start, end, id)
  rememberEditorEdit(before.project_id, { kind: 'update', before })
  touchProjectBySegment(id)
  writeProjectSnapshot(before.project_id)
}

export function undoLastEdit(projectId: string): number | null {
  const history = editorHistory.get(projectId)
  const entry = history?.at(-1)
  if (!history || !entry) return null

  db.transaction(() => {
    if (entry.kind === 'update') {
      const { before } = entry
      db.prepare('UPDATE segments SET text = ?, start_time = ?, end_time = ?, is_edited = ? WHERE id = ?')
        .run(before.text, before.start_time, before.end_time, before.is_edited, before.id)
    } else if (entry.kind === 'split') {
      const { before, insertedId } = entry
      db.prepare('DELETE FROM segments WHERE id = ? AND project_id = ?').run(insertedId, projectId)
      db.prepare('UPDATE segments SET text = ?, start_time = ?, end_time = ?, is_edited = ? WHERE id = ?')
        .run(before.text, before.start_time, before.end_time, before.is_edited, before.id)
      db.prepare('UPDATE segments SET seq_index = seq_index - 1 WHERE project_id = ? AND seq_index > ?').run(projectId, before.seq_index)
    } else {
      const { before, removed } = entry
      db.prepare('UPDATE segments SET seq_index = seq_index + 1 WHERE project_id = ? AND seq_index > ?').run(projectId, before.seq_index)
      db.prepare('INSERT INTO segments (id, project_id, seq_index, start_time, end_time, text, is_edited) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(removed.id, removed.project_id, removed.seq_index, removed.start_time, removed.end_time, removed.text, removed.is_edited)
      db.prepare('UPDATE segments SET text = ?, start_time = ?, end_time = ?, is_edited = ? WHERE id = ?')
        .run(before.text, before.start_time, before.end_time, before.is_edited, before.id)
    }
    touchProject(projectId)
  })()

  history.pop()
  if (!history.length) editorHistory.delete(projectId)
  writeProjectSnapshot(projectId)
  return entry.before.id
}

export function getPracticeProgress(projectId: string): PracticeProgress {
  const progress = db.prepare('SELECT current_segment_id, completed_rounds, round_completed FROM practice_progress WHERE project_id = ?').get(projectId) as {
    current_segment_id: number | null
    completed_rounds: number
    round_completed: number
  } | undefined
  const completed = db.prepare('SELECT segment_id FROM practice_segment_completions WHERE project_id = ? ORDER BY segment_id').all(projectId) as Array<{ segment_id: number }>
  return {
    currentSegmentId: progress?.current_segment_id ?? null,
    completedSegmentIds: completed.map((row) => row.segment_id),
    completedRounds: progress?.completed_rounds ?? 0,
    roundCompleted: Boolean(progress?.round_completed),
  }
}

export function savePracticePosition(projectId: string, segmentId: number) {
  db.prepare(`
    INSERT INTO practice_progress (project_id, current_segment_id) VALUES (?, ?)
    ON CONFLICT(project_id) DO UPDATE SET current_segment_id = excluded.current_segment_id, updated_at = CURRENT_TIMESTAMP
  `).run(projectId, segmentId)
}

export function completePracticeSegment(projectId: string, segmentId: number, nextSegmentId: number | null, attempt?: Attempt): PracticeProgress {
  db.transaction(() => {
    if (attempt) recordAttempt(projectId, segmentId, attempt)
    savePracticePosition(projectId, nextSegmentId ?? segmentId)
    db.prepare('INSERT OR IGNORE INTO practice_segment_completions (project_id, segment_id) VALUES (?, ?)').run(projectId, segmentId)
    const total = (db.prepare('SELECT COUNT(*) AS count FROM segments WHERE project_id = ?').get(projectId) as { count: number }).count
    const completed = (db.prepare('SELECT COUNT(*) AS count FROM practice_segment_completions WHERE project_id = ?').get(projectId) as { count: number }).count
    if (total > 0 && completed === total) {
      db.prepare(`
        UPDATE practice_progress SET completed_rounds = completed_rounds + 1, round_completed = 1, updated_at = CURRENT_TIMESTAMP
        WHERE project_id = ? AND round_completed = 0
      `).run(projectId)
    }
  })()
  return getPracticeProgress(projectId)
}

export function resetPracticeProgress(projectId: string, firstSegmentId: number) {
  db.transaction(() => {
    savePracticePosition(projectId, firstSegmentId)
    db.prepare('DELETE FROM practice_segment_completions WHERE project_id = ?').run(projectId)
    db.prepare('UPDATE practice_progress SET round_completed = 0, updated_at = CURRENT_TIMESTAMP WHERE project_id = ?').run(projectId)
  })()
}

export function recordPractice(projectId: string, result: PracticeResult) {
  // 只记录成绩并刷新活跃时间：练习成绩不应该覆盖用户在校对页保存的练习区间
  db.transaction(() => {
    db.prepare('INSERT INTO practice_logs (project_id, start_time, end_time, accuracy, wpm) VALUES (?, ?, ?, ?, ?)').run(projectId, result.startTime, result.endTime, result.accuracy, result.wpm)
    db.prepare('UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(projectId)
  })()
  writeProjectSnapshot(projectId)
}

function touchProjectBySegment(id: number) {
  db.prepare('UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT project_id FROM segments WHERE id = ?)').run(id)
}

function touchProject(id: string) {
  db.prepare('UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id)
}
