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

export function formatRelativeDate(value?: string | null) {
  if (!value) return '尚未练习'
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`)
  const diff = Date.now() - date.getTime()
  const days = Math.floor(diff / 86_400_000)
  if (days <= 0) return '今天练过'
  if (days === 1) return '昨天练过'
  if (days < 7) return `${days} 天前练过`
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(date)
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
