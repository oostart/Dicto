import type { Attempt } from '../types'

export interface SentenceState extends Attempt {
  typed: number
  done: boolean
}

export const emptySentence: SentenceState = { typed: 0, errors: 0, hints: 0, done: false }

export function sessionStats(progress: Record<number, SentenceState>, seconds: number) {
  let chars = 0
  let clean = 0
  let done = 0
  for (const sentence of Object.values(progress)) {
    chars += sentence.typed
    if (!sentence.done) continue
    done++
    if (!sentence.errors && !sentence.hints) clean++
  }
  return { chars, clean, done, review: done - clean, wpm: Math.round(chars * 12 / Math.max(seconds, 1)) }
}

/** Search forward, then wrap once to catch skipped sentences. */
export function nextIncomplete(ids: number[], active: number, completed: ReadonlySet<number>) {
  for (let step = 1; step < ids.length; step++) {
    const index = (active + step) % ids.length
    if (!completed.has(ids[index])) return index
  }
  return -1
}
