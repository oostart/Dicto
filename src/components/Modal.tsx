import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useT } from '../i18n/useT'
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
  const t = useT()
  const id = useId()
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} className={`panel w-full ${width} shadow-xl`}
      onCancel={event => { event.preventDefault(); if (!closeDisabled) onClose?.() }}
      onMouseDown={event => {
        if (closeDisabled || event.target !== event.currentTarget) return
        const r = event.currentTarget.getBoundingClientRect()
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose?.()
      }}>
      <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
        <div className="min-w-0 break-words"><h2 id={id} className="text-lg font-semibold">{title}</h2>
          {description && <p className="mt-1 text-sm leading-6 text-muted">{description}</p>}</div>
        {onClose && <button title={t('common.close')} className="icon-btn -mr-2 -mt-1" disabled={closeDisabled} onClick={onClose}><X size={18} /></button>}
      </header>
      {children}
    </dialog>
  )
}
