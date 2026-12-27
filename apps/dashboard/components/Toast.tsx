'use client'

// Soft glass toast, bottom-center. No harsh colors — lavender glow only.
import { AnimatePresence, motion } from 'framer-motion'

export default function Toast({ message }: { message: string }) {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          key={message}
          className="glass-toast link-glow"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.45, ease: 'easeOut' }}
        >
          <span className="text-[color:var(--olive)]">✦</span> {message}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
