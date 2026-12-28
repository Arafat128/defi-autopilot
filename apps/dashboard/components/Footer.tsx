export default function Footer() {
  return (
    <footer className="site-footer">
      <div>
        <h2 className="font-mono-detail text-xs uppercase tracking-[0.1em] text-[color:var(--ink)]">
          QMS Recurring Agent
        </h2>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-[color:var(--muted)]">
          Non-custodial recurring DCA swaps and scheduled transfers on QMS Testnet 2. Plans stay private to the
          connected wallet.
        </p>
      </div>
      <div>
        <h2 className="font-mono-detail text-xs uppercase tracking-[0.1em] text-[color:var(--ink)]">Product</h2>
        <a href="https://qms-recurring-agent.vercel.app" target="_blank" rel="noopener noreferrer">
          Public site ↗
        </a>
        <a
          href="https://testnet.qmsscan.io/address/0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf"
          target="_blank"
          rel="noopener noreferrer"
        >
          RecurringVault on Explorer ↗
        </a>
      </div>
      <div>
        <h2 className="font-mono-detail text-xs uppercase tracking-[0.1em] text-[color:var(--ink)]">Community</h2>
        <a href="https://t.me/qmsrecurringagent" target="_blank" rel="noopener noreferrer">
          Telegram Channel ↗
        </a>
        <a href="https://t.me/qmsrecurringagent_chat" target="_blank" rel="noopener noreferrer">
          Telegram Community ↗
        </a>
      </div>
      <div className="foot-meta">
        <span>QMS Recurring Agent · QMS Testnet 2</span>
        <span>Chain ID 19480 · Non-custodial</span>
      </div>
    </footer>
  )
}
