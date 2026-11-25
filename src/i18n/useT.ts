import { useMemo } from 'react'
import { useAppStore } from '../stores/useAppStore'
import type { Locale } from '../types'
import { t, type MessageKey, type MessageParams } from './index'

// 组件里用 t 的同时订阅语言，切换后自动重渲染
export function useT() {
  const locale = useAppStore((state) => state.settings.locale)
  return useMemo(() => (key: MessageKey, params?: MessageParams) => t(key, params), [locale])
}

export function useLocale(): Locale {
  return useAppStore((state) => state.settings.locale)
}
