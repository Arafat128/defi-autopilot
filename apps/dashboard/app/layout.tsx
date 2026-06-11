import type { Metadata } from 'next'
import { Instrument_Serif, Inter } from 'next/font/google'
import './globals.css'
import { WaaPProvider } from '@/waap.context'
import Nav from '@/components/Nav'

const serif = Instrument_Serif({
  weight: '400',
  style: ['normal', 'italic'],
  subsets: ['latin'],
  variable: '--font-serif',
})
const sans = Inter({ subsets: ['latin'], variable: '--font-sans' })

export const metadata: Metadata = {
  title: 'Recurring Agent — DeFi Autopilot',
  description: 'Local-first DeFi agent on WaaP (Wallet as a Protocol)',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>
        {/* lavender field backdrop: slow Ken Burns drift under a dark gradient */}
        <div className="fixed inset-0 -z-10 overflow-hidden" aria-hidden>
          <div className="animate-kenburns absolute inset-0 bg-[url('/humn.jpeg')] bg-cover bg-center bg-fixed" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/40 to-black/70" />
        </div>
        <WaaPProvider>
          <div className="mx-auto max-w-5xl px-4">
            <Nav />
            <main className="py-8">{children}</main>
          </div>
        </WaaPProvider>
      </body>
    </html>
  )
}
