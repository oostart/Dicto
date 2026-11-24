import Database from 'better-sqlite3'
import path from 'node:path'
import type { PracticeResult, Project, Segment } from '../src/types'

let db: Database.Database

export function initDatabase(dataDir: string) {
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
  `)
}

export function listProjects(): Project[] {
  return db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM segments s WHERE s.project_id = p.id) AS segment_count,
      (SELECT MAX(l.practiced_at) FROM practice_logs l WHERE l.project_id = p.id) AS last_practiced_at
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
}

export function updateSourcePath(id: string, sourcePath: string) {
  db.prepare('UPDATE projects SET source_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sourcePath, id)
}

export function saveRegion(id: string, start: number, end: number) {
  db.prepare('UPDATE projects SET last_region_start = ?, last_region_end = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(start, end, id)
}

export function listSegments(projectId: string): Segment[] {
  return db.prepare('SELECT * FROM segments WHERE project_id = ? ORDER BY seq_index').all(projectId) as Segment[]
}

export function insertSegments(projectId: string, segments: Array<Pick<Segment, 'start_time' | 'end_time' | 'text'> & { is_edited?: number }>) {
  const insert = db.prepare('INSERT INTO segments (project_id, seq_index, start_time, end_time, text, is_edited) VALUES (?, ?, ?, ?, ?, ?)')
  db.transaction((items: typeof segments) => {
    items.forEach((segment, index) => insert.run(projectId, index, segment.start_time, segment.end_time, segment.text, segment.is_edited ?? 0))
  })(segments)
}

export function updateSegment(id: number, text: string) {
  db.prepare('UPDATE segments SET text = ?, is_edited = 1 WHERE id = ?').run(text, id)
  touchProjectBySegment(id)
}

export function splitSegment(id: number, cursor?: number) {
  const segment = db.prepare('SELECT * FROM segments WHERE id = ?').get(id) as Segment | undefined
  if (!segment) throw new Error('句子不存在')
  const text = segment.text.trim()
  let splitAt = cursor && cursor > 0 && cursor < text.length ? cursor : Math.floor(text.length / 2)
  if (!cursor) {
    const nearestSpace = text.indexOf(' ', splitAt)
    const previousSpace = text.lastIndexOf(' ', splitAt)
    splitAt = nearestSpace >= 0 && (previousSpace < 0 || nearestSpace - splitAt < splitAt - previousSpace) ? nearestSpace : previousSpace
  }
  if (splitAt <= 0 || splitAt >= text.length) throw new Error('请将光标放在需要拆分的位置')
  const left = text.slice(0, splitAt).trim()
  const right = text.slice(splitAt).trim()
  if (!left || !right) throw new Error('无法在该位置拆分句子')
  const ratio = left.length / (left.length + right.length)
  const middle = segment.start_time + (segment.end_time - segment.start_time) * ratio

  db.transaction(() => {
    db.prepare('UPDATE segments SET seq_index = seq_index + 1 WHERE project_id = ? AND seq_index > ?').run(segment.project_id, segment.seq_index)
    db.prepare('UPDATE segments SET text = ?, end_time = ?, is_edited = 1 WHERE id = ?').run(left, middle, id)
    db.prepare('INSERT INTO segments (project_id, seq_index, start_time, end_time, text, is_edited) VALUES (?, ?, ?, ?, ?, 1)').run(segment.project_id, segment.seq_index + 1, middle, segment.end_time, right)
    touchProject(segment.project_id)
  })()
}

export function mergeSegment(id: number) {
  const segment = db.prepare('SELECT * FROM segments WHERE id = ?').get(id) as Segment | undefined
  if (!segment) return
  const next = db.prepare('SELECT * FROM segments WHERE project_id = ? AND seq_index > ? ORDER BY seq_index LIMIT 1').get(segment.project_id, segment.seq_index) as Segment | undefined
  if (!next) throw new Error('已经是最后一句')
  db.transaction(() => {
    db.prepare('UPDATE segments SET text = ?, end_time = ?, is_edited = 1 WHERE id = ?').run(`${segment.text.trim()} ${next.text.trim()}`, next.end_time, id)
    db.prepare('DELETE FROM segments WHERE id = ?').run(next.id)
    db.prepare('UPDATE segments SET seq_index = seq_index - 1 WHERE project_id = ? AND seq_index > ?').run(segment.project_id, next.seq_index)
    touchProject(segment.project_id)
  })()
}

export function updateSegmentTimes(id: number, start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return
  db.prepare('UPDATE segments SET start_time = ?, end_time = ?, is_edited = 1 WHERE id = ?').run(start, end, id)
  touchProjectBySegment(id)
}

export function recordPractice(projectId: string, result: PracticeResult) {
  // 只记录成绩并刷新活跃时间：练习成绩不应该覆盖用户在校对页保存的练习区间
  db.transaction(() => {
    db.prepare('INSERT INTO practice_logs (project_id, start_time, end_time, accuracy, wpm) VALUES (?, ?, ?, ?, ?)').run(projectId, result.startTime, result.endTime, result.accuracy, result.wpm)
    db.prepare('UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(projectId)
  })()
}

function touchProjectBySegment(id: number) {
  db.prepare('UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT project_id FROM segments WHERE id = ?)').run(id)
}

function touchProject(id: string) {
  db.prepare('UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id)
}
