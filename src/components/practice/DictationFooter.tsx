import { Keyboard } from 'lucide-react'

// 练习页底部快捷键说明
export default function DictationFooter() {
  return (
    <footer className="flex shrink-0 items-center justify-center gap-5 text-[10px] text-white/50">
      <span className="flex items-center gap-1.5"><Keyboard size={13} />注意输入法</span>
      <Shortcut keys="Tab" label="重播" />
      <Shortcut keys="Ctrl + Space" label="播放 / 暂停" />
      <Shortcut keys="Ctrl + ← / →" label="前后 3 秒" />
      <Shortcut keys="Alt + H" label="提示" />
      <Shortcut keys="Ctrl + Enter" label="记录并结束" />
      <Shortcut keys="Esc" label="退出练习" />
    </footer>
  )
}

function Shortcut({ keys, label }: { keys: string; label: string }) {
  return <span className="flex items-center gap-1.5"><kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-1 font-sans text-[9px] text-white/70 shadow-sm">{keys}</kbd>{label}</span>
}
