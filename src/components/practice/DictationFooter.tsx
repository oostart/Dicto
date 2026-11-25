import { Keyboard } from 'lucide-react'
import { useT } from '../../i18n/useT'

// 练习页底部快捷键说明
export default function DictationFooter() {
  const t = useT()
  return (
    <footer className="flex shrink-0 items-center justify-center gap-5 text-[10px] text-white/50">
      <span className="flex items-center gap-1.5"><Keyboard size={13} />{t('practice.imeHint')}</span>
      <Shortcut keys="Tab" label={t('practice.replay')} />
      <Shortcut keys="Ctrl + Space" label={t('practice.playPause')} />
      <Shortcut keys="Ctrl + ← / →" label={t('practice.seek3')} />
      <Shortcut keys="Alt + H" label={t('practice.hint')} />
      <Shortcut keys="Ctrl + Enter" label={t('practice.finish')} />
      <Shortcut keys="Esc" label={t('practice.exitShort')} />
    </footer>
  )
}

function Shortcut({ keys, label }: { keys: string; label: string }) {
  return <span className="flex items-center gap-1.5"><kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-1 font-sans text-[9px] text-white/70 shadow-sm">{keys}</kbd>{label}</span>
}
