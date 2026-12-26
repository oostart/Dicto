import { useT } from '../../i18n/useT'
import { useAppStore } from '../../stores/useAppStore'
import { formatShortcut } from '../../utils/shortcuts'

export default function DictationFooter() {
  const t = useT()
  const shortcuts = useAppStore((state) => state.settings.shortcuts)
  return (
    <aside className="flex shrink-0 flex-wrap justify-center gap-4 text-xs text-muted">
      <Shortcut keys={formatShortcut(shortcuts.practiceReplay)} label={t('practice.replay')} />
      <Shortcut keys={formatShortcut(shortcuts.practicePlayPause)} label={t('practice.playPause')} />
      <Shortcut keys={`${formatShortcut(shortcuts.practiceSeekBackward)} / ${formatShortcut(shortcuts.practiceSeekForward)}`} label={t('practice.seek3')} />
      <Shortcut keys={formatShortcut(shortcuts.practiceHint)} label={t('practice.hint')} />
      <Shortcut keys={formatShortcut(shortcuts.practiceFinish)} label={t('practice.finish')} />
      <Shortcut keys={formatShortcut(shortcuts.practiceExit)} label={t('practice.exitShort')} />
    </aside>
  )
}

function Shortcut({ keys, label }: { keys: string; label: string }) {
  return <span className="flex items-center gap-1.5"><kbd className="rounded border border-line bg-sheet px-1.5 py-1 font-sans text-xs text-ink">{keys}</kbd>{label}</span>
}
