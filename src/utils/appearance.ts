export const themes = ['system', 'light', 'dark'] as const
export type Theme = typeof themes[number]

export function currentTheme(): Theme {
  const theme = localStorage.getItem('dicto.theme')
  return theme === 'light' || theme === 'dark' ? theme : 'system'
}

export function applyTheme(theme: Theme) {
  document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme
}

export function soundsEnabled() {
  return localStorage.getItem('dicto.sounds') === 'on'
}

export function saveAppearance(theme: Theme, sound: boolean) {
  localStorage.setItem('dicto.theme', theme)
  localStorage.setItem('dicto.sounds', sound ? 'on' : 'off')
  applyTheme(theme)
}
