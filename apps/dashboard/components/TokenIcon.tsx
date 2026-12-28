import type { ReactNode } from 'react'

const QMS_FAMILY = new Set(['QMS', 'WQMS'])

export function isQmsFamilySymbol(symbol?: string | null): boolean {
  return QMS_FAMILY.has((symbol ?? '').toUpperCase())
}

export default function TokenIcon({
  symbol,
  size = 18,
}: {
  symbol?: string | null
  size?: number
}) {
  const label = (symbol ?? '').toUpperCase()
  if (isQmsFamilySymbol(label)) {
    return (
      <img
        src="/qms-token.png"
        alt=""
        width={size}
        height={size}
        className="inline-block shrink-0 rounded-full"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#efe7d7] font-mono-detail text-[10px] text-[color:var(--olive-deep)]"
      style={{ width: size, height: size }}
    >
      {label.slice(0, 1) || '·'}
    </span>
  )
}

export function TokenAmount({
  symbol,
  children,
}: {
  symbol?: string | null
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <TokenIcon symbol={symbol} size={16} />
      <span>{children}</span>
    </span>
  )
}
