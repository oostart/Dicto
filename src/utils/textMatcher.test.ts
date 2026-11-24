import { describe, expect, it } from 'vitest'
import { isWordPrefix, stripPunctuation, tokenize, wordsEquivalent } from './textMatcher'

describe('textMatcher', () => {
  it('strips punctuation while preserving apostrophes', () => {
    expect(stripPunctuation('“Don’t,”')).toBe("Don't")
    expect(stripPunctuation('hello!')).toBe('hello')
  })

  it('ignores empty punctuation tokens', () => {
    expect(tokenize('Hello, ... world!').map((word) => word.clean)).toEqual(['Hello', 'world'])
  })

  it('matches case and contractions', () => {
    expect(wordsEquivalent('do not', "don't")).toBe(true)
    expect(wordsEquivalent('I am', "I'm")).toBe(true)
    expect(wordsEquivalent('Hello', 'hello')).toBe(true)
    expect(wordsEquivalent('Hello', 'hello', true)).toBe(false)
  })

  it('validates prefixes against expanded spellings', () => {
    expect(isWordPrefix('do', "don't")).toBe(true)
    expect(isWordPrefix('dox', "don't")).toBe(false)
  })
})
