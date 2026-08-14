import { useEffect, useRef, type ReactNode } from 'react'

/**
 * Een dialoogvenster op basis van het element dat de browser er al voor heeft.
 * Dat regelt de focusval, Escape en de achtergrond zonder eigen code.
 */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    ref.current?.showModal()
  }, [])

  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose}>
      <div className="dialog-kop">
        <h2>{title}</h2>
        <button className="link" onClick={onClose} aria-label="Sluiten">
          sluiten
        </button>
      </div>
      <div className="dialog-inhoud">{children}</div>
    </dialog>
  )
}
