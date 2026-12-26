import { expect, it, vi } from 'vitest'
import { formatTime, formatTimePrecise, formatRelativeDate } from './format'
import { t } from '../i18n'

it('shows exact centiseconds and carries rounding into the next minute', () => {
  expect(formatTimePrecise(2.9)).toBe('00:02.90')
  expect(formatTimePrecise(10.95)).toBe('00:10.95')
  expect(formatTimePrecise(3599.999)).toBe('1:00:00.00')
  expect(formatTime(3.3, true)).toBe('00:03.3')
})

it('switches to yesterday at local midnight', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date(2026, 0, 5, 0, 1))
    expect(formatRelativeDate(new Date(2026, 0, 4, 23, 59).toISOString())).toBe(t('common.practicedYesterday'))
  } finally {
    vi.useRealTimers()
  }
})
