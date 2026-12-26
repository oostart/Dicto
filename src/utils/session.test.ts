import { describe, expect, it } from 'vitest'
import { emptySentence, nextIncomplete, sessionStats } from './session'

describe('sessionStats', () => {
  it('uses the full session for speed, but only finished sentences for review', () => {
    const stats = sessionStats({
      1: { ...emptySentence, typed: 23, done: true },
      2: { ...emptySentence, typed: 15, done: true, hints: 2 },
      3: { ...emptySentence, typed: 10, done: true, errors: 3 },
      4: { ...emptySentence, typed: 2, errors: 1 },
    }, 30)
    expect(stats).toEqual({ wpm: 20, chars: 50, done: 3, review: 2, clean: 1 })
  })

  it('starts at zero', () => {
    expect(sessionStats({}, 0).wpm).toBe(0)
  })
})

describe('nextIncomplete', () => {
  it('skips completed items and wraps back to unfinished ones', () => {
    const ids = [42, 7, 11, 2]
    expect(nextIncomplete(ids, 0, new Set([7, 11]))).toBe(3)
    expect(nextIncomplete(ids, 3, new Set([42]))).toBe(1)
    expect(nextIncomplete(ids, 1, new Set([42, 11, 2]))).toBe(-1)
    expect(nextIncomplete([7], 0, new Set())).toBe(-1)
  })
})
