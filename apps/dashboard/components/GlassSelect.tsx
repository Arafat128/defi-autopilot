'use client'

// Custom select with a paper-card menu — native <select> popups are
// OS-rendered and can't be themed to match the design system.
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Check } from 'lucide-react'
import TokenIcon from '@/components/TokenIcon'

export interface GlassOption {
  value: string
  label: string
  symbol?: string
}

export default function GlassSelect({
  value,
  onChange,
  options,
  disabled,
  className,
  menuAlign = 'left',
}: {
  value: string
  onChange: (value: string) => void
  options: GlassOption[]
  disabled?: boolean
  className?: string
  menuAlign?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [])

  const selected = options.find((o) => o.value === value)

  return (
    <div ref={ref} className={`relative ${open ? 'glass-select-open' : ''} ${className ?? ''}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="input flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected?.symbol ? <TokenIcon symbol={selected.symbol} size={18} /> : null}
          <span className="truncate">{selected?.label ?? value}</span>
        </span>
        <ChevronDown
          size={14}
          className={`shrink-0 text-[color:var(--muted)] transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        /* outer wrapper owns positioning — .paper-card sets position:relative
           and would override Tailwind's `absolute`, gluing the menu into the
           layout flow (cards visibly stretched open) */
        <div className={`absolute top-full z-30 mt-2 w-max min-w-full max-w-[min(19rem,calc(100vw-2rem))] ${menuAlign === 'right' ? 'right-0' : 'left-0'}`}>
          <div
            className="paper-card max-h-64 overflow-y-auto rounded-2xl bg-[color:var(--paper-2)] p-1.5"
          >
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => {
                  onChange(o.value)
                  setOpen(false)
                }}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-1.5 text-left text-sm transition ${
                  o.value === value ? 'bg-[#efe7d7] text-[color:var(--olive)]' : 'text-[color:var(--body,#4a4338)] hover:bg-[#efe7d7]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {o.symbol ? <TokenIcon symbol={o.symbol} size={18} /> : null}
                  <span className="truncate">{o.label}</span>
                </span>
                {o.value === value && <Check size={13} className="shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
