import type { ShortcutAction, ShortcutMap } from '../types'

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  practiceReplay: 'Tab',
  practicePlayPause: 'Ctrl+Space',
  practiceSeekBackward: 'Ctrl+ArrowLeft',
  practiceSeekForward: 'Ctrl+ArrowRight',
  practiceHint: 'Alt+H',
  practiceFinish: 'Ctrl+Enter',
  practiceExit: 'Escape',
  editorPlayPause: 'Space',
  editorReplay: 'Tab',
  editorSeekBackward: 'ArrowLeft',
  editorSeekForward: 'ArrowRight',
  editorSeekBackwardFine: 'Shift+ArrowLeft',
  editorSeekForwardFine: 'Shift+ArrowRight',
  editorUndo: 'Ctrl+Z',
}

const ACTIONS = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]
const MODIFIER_CODES = new Set(['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight'])
const CODE_ALIASES: Record<string, string> = {
  Esc: 'Escape',
  Spacebar: 'Space',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
}

interface ParsedShortcut {
  code: string
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
}

function normalizeCode(value: string) {
  const aliased = CODE_ALIASES[value] ?? value
  if (/^[a-z]$/i.test(aliased)) return `Key${aliased.toUpperCase()}`
  if (/^\d$/.test(aliased)) return `Digit${aliased}`
  return aliased
}

function parseShortcut(binding: string): ParsedShortcut | null {
  const parsed: ParsedShortcut = { code: '', ctrl: false, alt: false, shift: false, meta: false }
  for (const rawPart of binding.split('+')) {
    const part = rawPart.trim()
    if (!part) return null
    const lower = part.toLowerCase()
    if (lower === 'ctrl' || lower === 'control') parsed.ctrl = true
    else if (lower === 'alt') parsed.alt = true
    else if (lower === 'shift') parsed.shift = true
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command') parsed.meta = true
    else {
      if (parsed.code) return null
      parsed.code = normalizeCode(part)
    }
  }
  return parsed.code ? parsed : null
}

function withoutOwnModifier(code: string, event: KeyboardEvent) {
  return {
    ctrl: event.ctrlKey && code !== 'ControlLeft' && code !== 'ControlRight',
    alt: event.altKey && code !== 'AltLeft' && code !== 'AltRight',
    shift: event.shiftKey && code !== 'ShiftLeft' && code !== 'ShiftRight',
    meta: event.metaKey && code !== 'MetaLeft' && code !== 'MetaRight',
  }
}

function serialize(parsed: ParsedShortcut) {
  const modifiers = [
    parsed.ctrl ? 'Ctrl' : '',
    parsed.alt ? 'Alt' : '',
    parsed.shift ? 'Shift' : '',
    parsed.meta ? 'Meta' : '',
  ].filter(Boolean)
  return [...modifiers, parsed.code].join('+')
}

export function shortcutFromEvent(event: KeyboardEvent) {
  if (!event.code || event.code === 'Unidentified') return null
  return serialize({ code: event.code, ...withoutOwnModifier(event.code, event) })
}

export function normalizeShortcut(binding: string) {
  const parsed = parseShortcut(binding)
  return parsed ? serialize(parsed) : null
}

export function matchesShortcut(event: KeyboardEvent, binding: string) {
  const normalized = normalizeShortcut(binding)
  return normalized !== null && shortcutFromEvent(event) === normalized
}

export function isModifierOnlyShortcut(binding: string) {
  const parsed = parseShortcut(binding)
  return Boolean(parsed && MODIFIER_CODES.has(parsed.code) && !parsed.ctrl && !parsed.alt && !parsed.shift && !parsed.meta)
}

const KEY_LABELS: Record<string, string> = {
  Space: 'Space',
  Escape: 'Esc',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt',
  AltRight: 'Right Alt',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  MetaLeft: 'Left Meta',
  MetaRight: 'Right Meta',
}

export function formatShortcut(binding: string) {
  const normalized = normalizeShortcut(binding)
  if (!normalized) return binding
  return normalized.split('+').map((part) => {
    if (part === 'Ctrl' || part === 'Alt' || part === 'Shift' || part === 'Meta') return part
    return KEY_LABELS[part] ?? part.replace(/^Key(?=[A-Z]$)/, '').replace(/^Digit(?=\d$)/, '')
  }).join(' + ')
}

export function normalizeShortcuts(value: unknown): ShortcutMap {
  const shortcuts = { ...DEFAULT_SHORTCUTS }
  if (!value || typeof value !== 'object') return shortcuts
  const input = value as Record<string, unknown>
  for (const action of ACTIONS) {
    const binding = input[action]
    if (typeof binding !== 'string') continue
    const normalized = normalizeShortcut(binding)
    if (normalized) shortcuts[action] = normalized
  }
  // 旧版校对页有两个播放键，保留原非输入状态播放键的用户自定义值
  if (typeof input.editorPlayPauseIdle === 'string') {
    const legacyIdle = normalizeShortcut(input.editorPlayPauseIdle)
    if (legacyIdle) shortcuts.editorPlayPause = legacyIdle
  }
  return shortcuts
}

export function hasShortcutConflict(shortcuts: ShortcutMap, group: 'practice' | 'editor') {
  const seen = new Set<string>()
  for (const action of ACTIONS) {
    if (!action.startsWith(group)) continue
    const binding = normalizeShortcut(shortcuts[action])
    if (!binding) continue
    if (seen.has(binding)) return true
    seen.add(binding)
  }
  return false
}
