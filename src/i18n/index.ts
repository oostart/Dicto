import type { Locale } from '../types'
import { en } from './en'
import { zh } from './zh'

export type MessageKey = keyof typeof en
export type MessageParams = Record<string, string | number>

let current: Locale = 'en'

export function setLocale(locale: Locale) {
  current = locale
}

export function getLocale(): Locale {
  return current
}

export function t(key: MessageKey, params?: MessageParams): string {
  const dict: Record<MessageKey, string> = current === 'zh' ? zh : en
  let text = dict[key] ?? en[key] ?? key
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}
