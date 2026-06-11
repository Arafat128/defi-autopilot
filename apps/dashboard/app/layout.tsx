import type { Metadata } from 'next'
import './globals.css'
import { WaaPProvider } from '@/waap.context'
import Nav from '@/components/Nav'

export const metadata: Metadata = {
  title: 'DeFi Autopilot',
  description: 'Local-first DeFi agent on WaaP (Wallet as a Protocol)',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <WaaPProvider>
          <div className="mx-auto max-w-5xl px-4">
            <Nav />
            <main className="py-6">{children}</main>
          </div>
        </WaaPProvider>
      </body>
    </html>
  )
}
