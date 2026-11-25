import { describe, expect, it } from 'vitest'
import { stripPunctuation, tokenize } from './textMatcher'

describe('textMatcher', () => {
  it('strips punctuation while preserving apostrophes', () => {
    expect(stripPunctuation('“Don’t,”')).toBe("Don't")
    expect(stripPunctuation('hello!')).toBe('hello')
  })

  it('ignores empty punctuation tokens', () => {
    expect(tokenize('Hello, ... world!').map((word) => word.clean)).toEqual(['Hello', 'world'])
  })
})
