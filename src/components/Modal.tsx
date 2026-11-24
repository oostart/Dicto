import type { ReactNode } from 'react'
import { X } from 'lucide-react'

interface ModalProps {
  title: string
  description?: string
  children: ReactNode
  onClose?: () => void
  width?: string
  closeDisabled?: boolean
}

export default function Modal({ title, description, children, onClose, width = 'max-w-lg', closeDisabled = false }: ModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111a2d]/35 p-6 backdrop-blur-[3px]" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !closeDisabled) onClose?.()
    }}>
      <section className={`panel w-full ${width} animate-rise overflow-hidden shadow-soft`}>
        <header className="flex items-start justify-between border-b border-[#eceef3] px-6 py-5">
          <div><h2 className="text-lg font-bold text-ink">{title}</h2>{description && <p className="mt-1 text-xs leading-5 text-muted">{description}</p>}</div>
          {onClose && <button className="icon-btn -mr-2 -mt-1" disabled={closeDisabled} onClick={onClose}><X size={18} /></button>}
        </header>
        {children}
      </section>
    </div>
  )
}
