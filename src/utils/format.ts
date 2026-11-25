import { getLocale, t } from '../i18n'

export function formatTime(seconds: number, withMillis = false) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = Math.floor(seconds % 60)
  const base = hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  return withMillis ? `${base}.${Math.floor((seconds % 1) * 10)}` : base
}

// 精确到 0.01 秒，用于校对页时间轴与检查器
export function formatTimePrecise(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  const head = hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}`
    : String(minutes).padStart(2, '0')
  return `${head}:${String(Math.floor(secs)).padStart(2, '0')}.${String(Math.floor((secs % 1) * 100)).padStart(2, '0')}`
}

export function formatRelativeDate(value?: string | null) {
  if (!value) return t('common.notPracticed')
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`)
  const diff = Date.now() - date.getTime()
  const days = Math.floor(diff / 86_400_000)
  if (days <= 0) return t('common.practicedToday')
  if (days === 1) return t('common.practicedYesterday')
  if (days < 7) return t('common.practicedDaysAgo', { days })
  return new Intl.DateTimeFormat(getLocale() === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric' }).format(date)
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

// 支持 "12.5"（秒）与 "01:12.5"（分:秒）两种输入
export function parseTimeInput(raw: string): number | null {
  const text = raw.trim()
  if (!text) return null
  if (text.includes(':')) {
    const parts = text.split(':').map((part) => Number(part))
    if (parts.some((part) => !Number.isFinite(part) || part < 0)) return null
    return parts.reduce((total, part) => total * 60 + part, 0)
  }
  const value = Number(text)
  return Number.isFinite(value) && value >= 0 ? value : null
}
