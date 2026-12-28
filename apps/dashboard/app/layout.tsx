import type { Metadata } from 'next'
import { IBM_Plex_Mono, Instrument_Sans, Instrument_Serif } from 'next/font/google'
import './globals.css'
import { WalletProvider } from '@/lib/wallet'
import Footer from '@/components/Footer'

const serif = Instrument_Serif({
  weight: '400',
  style: ['normal', 'italic'],
  subsets: ['latin'],
  variable: '--font-serif',
})
const sans = Instrument_Sans({ subsets: ['latin'], variable: '--font-sans' })
const mono = IBM_Plex_Mono({
  weight: ['400', '500'],
  subsets: ['latin'],
  variable: '--font-mono',
})

export const metadata: Metadata = {
  title: 'QMS Recurring Agent — Post-Quantum DeFi Autopilot',
  description:
    'Non-custodial recurring DCA swaps and scheduled transfers on QMS Testnet 2, built for post-quantum smart accounts and EOAs.',
  icons: {
    icon: [{ url: '/favicon.svg', type: 'image/svg+xml' }],
    shortcut: '/favicon.svg',
    apple: '/logo-mark.svg',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <WalletProvider>
          <div className="mx-auto max-w-[1280px] px-4 pb-10 sm:px-7 lg:px-[72px]">
            {children}
            <Footer />
          </div>
        </WalletProvider>
      </body>
    </html>
  )
}
