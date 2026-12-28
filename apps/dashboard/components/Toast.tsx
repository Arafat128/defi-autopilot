'use client'

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'

export default function Toast({ message }: { message: string }) {
  const reduce = useReducedMotion()
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          key={message}
          className="glass-toast"
          initial={reduce ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }}
          transition={{ duration: reduce ? 0 : 0.45, ease: 'easeOut' }}
        >
          {message}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
