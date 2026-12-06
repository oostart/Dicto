import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SHORTCUTS,
  formatShortcut,
  hasShortcutConflict,
  isModifierOnlyShortcut,
  matchesShortcut,
  normalizeShortcuts,
  shortcutFromEvent,
} from './shortcuts'

function key(code: string, modifiers: Partial<Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>> = {}) {
  return {
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...modifiers,
  } as KeyboardEvent
}

describe('shortcuts', () => {
  it('keeps practice Ctrl+Space, defaults editor playback to Space and fills old settings', () => {
    expect(DEFAULT_SHORTCUTS.practicePlayPause).toBe('Ctrl+Space')
    expect(DEFAULT_SHORTCUTS.editorPlayPause).toBe('Space')
    expect(DEFAULT_SHORTCUTS.editorUndo).toBe('Ctrl+Z')
    expect(normalizeShortcuts({ practicePlayPause: 'AltLeft' })).toEqual({
      ...DEFAULT_SHORTCUTS,
      practicePlayPause: 'AltLeft',
    })
  })

  it('migrates the legacy idle playback binding and drops its old field', () => {
    const migrated = normalizeShortcuts({ editorPlayPause: 'Ctrl+Space', editorPlayPauseIdle: 'Alt+KeyP' })
    expect(migrated.editorPlayPause).toBe('Alt+KeyP')
    expect('editorPlayPauseIdle' in migrated).toBe(false)
  })

  it('records and formats letters, Space, arrows and combinations', () => {
    expect(shortcutFromEvent(key('KeyH', { altKey: true }))).toBe('Alt+KeyH')
    expect(shortcutFromEvent(key('Space', { ctrlKey: true }))).toBe('Ctrl+Space')
    expect(shortcutFromEvent(key('ArrowLeft', { shiftKey: true }))).toBe('Shift+ArrowLeft')
    expect(matchesShortcut(key('KeyZ', { ctrlKey: true }), DEFAULT_SHORTCUTS.editorUndo)).toBe(true)
    expect(formatShortcut('Alt+H')).toBe('Alt + H')
    expect(formatShortcut('Shift+ArrowLeft')).toBe('Shift + ←')
  })

  it('distinguishes left and right modifier keys', () => {
    expect(shortcutFromEvent(key('AltLeft', { altKey: true }))).toBe('AltLeft')
    expect(shortcutFromEvent(key('AltRight', { altKey: true }))).toBe('AltRight')
    expect(isModifierOnlyShortcut('AltLeft')).toBe(true)
    expect(isModifierOnlyShortcut('Alt+H')).toBe(false)
    expect(formatShortcut('AltLeft')).toBe('Left Alt')
  })

  it('requires exact modifiers when matching', () => {
    expect(matchesShortcut(key('Space', { ctrlKey: true }), 'Ctrl+Space')).toBe(true)
    expect(matchesShortcut(key('Space'), 'Ctrl+Space')).toBe(false)
    expect(matchesShortcut(key('Space', { ctrlKey: true, altKey: true }), 'Ctrl+Space')).toBe(false)
    expect(matchesShortcut(key('AltRight', { altKey: true }), 'AltLeft')).toBe(false)
  })

  it('detects conflicts within a page but not across pages', () => {
    expect(hasShortcutConflict({ ...DEFAULT_SHORTCUTS, practiceHint: 'Ctrl+Space' }, 'practice')).toBe(true)
    expect(hasShortcutConflict(DEFAULT_SHORTCUTS, 'practice')).toBe(false)
    expect(hasShortcutConflict({ ...DEFAULT_SHORTCUTS, editorPlayPause: 'Ctrl+Space' }, 'practice')).toBe(false)
    expect(hasShortcutConflict({ ...DEFAULT_SHORTCUTS, editorPlayPause: 'Ctrl+Z' }, 'editor')).toBe(true)
    expect(hasShortcutConflict(DEFAULT_SHORTCUTS, 'editor')).toBe(false)
  })
})
