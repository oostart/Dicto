import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  closeDatabase,
  completePracticeSegment,
  createProject,
  deleteProject,
  getPracticeProgress,
  initDatabase,
  insertSegments,
  listProjects,
  listSegments,
  mergeSegment,
  resetPracticeProgress,
  savePracticePosition,
  splitSegment,
  undoLastEdit,
  updateSegment,
  updateSegmentTimes,
} from './db'

let dataDir = ''
let segmentIds: number[] = []

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dicto-db-'))
  initDatabase(dataDir)
  createProject({ id: 'project-1', title: 'Material', source_path: '', audio_path: 'projects/material/audio.wav', duration: 6 })
  insertSegments('project-1', [
    { start_time: 0, end_time: 2, text: 'First sentence.' },
    { start_time: 2, end_time: 4, text: 'Second sentence.' },
    { start_time: 4, end_time: 6, text: 'Third sentence.' },
  ])
  segmentIds = listSegments('project-1').map((segment) => segment.id)
})

afterEach(() => {
  closeDatabase()
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('练习进度持久化', () => {
  it('无记录时返回空进度，保存位置不改变完成句数', () => {
    expect(getPracticeProgress('project-1')).toEqual({
      currentSegmentId: null,
      completedSegmentIds: [],
      completedRounds: 0,
      roundCompleted: false,
    })

    savePracticePosition('project-1', segmentIds[1])

    expect(getPracticeProgress('project-1')).toEqual({
      currentSegmentId: segmentIds[1],
      completedSegmentIds: [],
      completedRounds: 0,
      roundCompleted: false,
    })
  })

  it('完成部分句子后返回当前位置和主页完成句数', () => {
    const saved = completePracticeSegment('project-1', segmentIds[0], segmentIds[1])

    expect(saved.currentSegmentId).toBe(segmentIds[1])
    expect(saved.completedSegmentIds).toEqual([segmentIds[0]])
    expect(saved.completedRounds).toBe(0)
    expect(saved.roundCompleted).toBe(false)
    expect(listProjects()[0]).toMatchObject({ practice_completed_count: 1, practice_rounds: 0 })
  })

  it('完整一轮只计数一次，重复提交不会重复增加', () => {
    completePracticeSegment('project-1', segmentIds[0], segmentIds[1])
    completePracticeSegment('project-1', segmentIds[1], segmentIds[2])
    const completed = completePracticeSegment('project-1', segmentIds[2], null)
    const repeated = completePracticeSegment('project-1', segmentIds[2], null)

    expect(completed).toMatchObject({ completedRounds: 1, roundCompleted: true })
    expect(repeated.completedRounds).toBe(1)
    expect(listProjects()[0]).toMatchObject({ practice_completed_count: 3, practice_rounds: 1 })
  })

  it('跳过中间句时，仅完成最后一句不算完整一轮', () => {
    const saved = completePracticeSegment('project-1', segmentIds[2], null)

    expect(saved.completedSegmentIds).toEqual([segmentIds[2]])
    expect(saved.completedRounds).toBe(0)
    expect(saved.roundCompleted).toBe(false)
  })

  it('重置新一轮清空完成句并保留累计轮数', () => {
    completePracticeSegment('project-1', segmentIds[0], segmentIds[1])
    completePracticeSegment('project-1', segmentIds[1], segmentIds[2])
    completePracticeSegment('project-1', segmentIds[2], null)

    resetPracticeProgress('project-1', segmentIds[0])
    completePracticeSegment('project-1', segmentIds[0], segmentIds[1])
    resetPracticeProgress('project-1', segmentIds[0])

    expect(getPracticeProgress('project-1')).toEqual({
      currentSegmentId: segmentIds[0],
      completedSegmentIds: [],
      completedRounds: 1,
      roundCompleted: false,
    })
    expect(listProjects()[0]).toMatchObject({ practice_completed_count: 0, practice_rounds: 1 })
  })

  it('删除材料时级联删除位置和逐句完成记录', () => {
    completePracticeSegment('project-1', segmentIds[0], segmentIds[1])

    deleteProject('project-1')

    const probe = new Database(path.join(dataDir, 'database.sqlite'), { readonly: true })
    try {
      expect(probe.prepare('SELECT COUNT(*) AS count FROM practice_progress WHERE project_id = ?').get('project-1')).toEqual({ count: 0 })
      expect(probe.prepare('SELECT COUNT(*) AS count FROM practice_segment_completions WHERE project_id = ?').get('project-1')).toEqual({ count: 0 })
    } finally {
      probe.close()
    }
  })
})

describe('校对操作撤回', () => {
  it('空历史不修改字幕', () => {
    const before = listSegments('project-1')

    expect(undoLastEdit('project-1')).toBeNull()
    expect(listSegments('project-1')).toEqual(before)
  })

  it('按后进先出顺序撤回时间和文本，并恢复原始编辑标记', () => {
    const before = listSegments('project-1')
    const id = segmentIds[0]

    updateSegment(id, 'Edited sentence.')
    updateSegmentTimes(id, 0.25, 1.75)

    expect(undoLastEdit('project-1')).toBe(id)
    expect(listSegments('project-1')[0]).toEqual({ ...before[0], text: 'Edited sentence.', is_edited: 1 })
    expect(undoLastEdit('project-1')).toBe(id)
    expect(listSegments('project-1')).toEqual(before)
    expect(undoLastEdit('project-1')).toBeNull()
  })

  it('撤回拆分后恢复原句并还原后续序号', () => {
    const before = listSegments('project-1')

    splitSegment(segmentIds[0], 5)
    expect(listSegments('project-1')).toHaveLength(4)

    expect(undoLastEdit('project-1')).toBe(segmentIds[0])
    expect(listSegments('project-1')).toEqual(before)
  })

  it('撤回合并后按原 ID 恢复被删除句', () => {
    const before = listSegments('project-1')

    mergeSegment(segmentIds[0])
    expect(listSegments('project-1')).toHaveLength(2)

    expect(undoLastEdit('project-1')).toBe(segmentIds[0])
    expect(listSegments('project-1')).toEqual(before)
  })

  it('支持拆分、文本和合并的跨类型连续撤回', () => {
    const initial = listSegments('project-1')

    splitSegment(segmentIds[0], 5)
    const afterSplit = listSegments('project-1')
    const insertedId = afterSplit[1].id
    updateSegment(insertedId, 'Changed sentence.')
    const afterText = listSegments('project-1')
    mergeSegment(segmentIds[0])

    expect(undoLastEdit('project-1')).toBe(segmentIds[0])
    expect(listSegments('project-1')).toEqual(afterText)
    expect(undoLastEdit('project-1')).toBe(insertedId)
    expect(listSegments('project-1')).toEqual(afterSplit)
    expect(undoLastEdit('project-1')).toBe(segmentIds[0])
    expect(listSegments('project-1')).toEqual(initial)
  })
})
