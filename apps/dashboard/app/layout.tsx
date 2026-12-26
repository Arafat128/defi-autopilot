import type { Metadata } from 'next'
import { Instrument_Serif, Inter } from 'next/font/google'
import './globals.css'
import { WalletProvider } from '@/lib/wallet'

const serif = Instrument_Serif({
  weight: '400',
  style: ['normal', 'italic'],
  subsets: ['latin'],
  variable: '--font-serif',
})
const sans = Inter({ subsets: ['latin'], variable: '--font-sans' })

export const metadata: Metadata = {
  title: 'QMS Recurring Agent — Post-Quantum DeFi Autopilot',
  description:
    'Non-custodial recurring DCA swaps and scheduled transfers on QMS Testnet 2, built for post-quantum smart accounts and EOAs.',
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/favicon.svg',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>
        <div className="fixed inset-0 -z-10 overflow-hidden" aria-hidden>
          <div className="animate-kenburns absolute inset-0 bg-[url('/humn.jpeg')] bg-cover bg-center bg-fixed" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/45 to-black/75" />
        </div>
        <WalletProvider>
          <div className="mx-auto max-w-5xl px-4 pb-16">{children}</div>
        </WalletProvider>
      </body>
    </html>
  )
}
