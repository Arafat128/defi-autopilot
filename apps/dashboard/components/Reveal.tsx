'use client'

// Cinematic scroll/mount reveal: slide up + subtle scale, staggerable via
// `delay`. Deliberately does NOT animate opacity: fading an element (or any
// ancestor of one) with backdrop-filter makes the browser suspend the frosted
// blur until the fade ends — glass cards would flash unblurred for ~1s.
// Transforms don't have that side effect, so blur stays on from frame one.
import { motion, useInView } from 'framer-motion'
import { useRef } from 'react'

export default function Reveal({
  children,
  delay = 0,
  y = 40,
  className,
}: {
  children: React.ReactNode
  delay?: number
  y?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, margin: '-40px' })
  return (
    <motion.div
      ref={ref}
      className={className}
      initial={{ y, scale: 0.98 }}
      animate={inView ? { y: 0, scale: 1 } : undefined}
      transition={{ duration: 0.8, delay, ease: [0.21, 0.6, 0.35, 1] }}
    >
      {children}
    </motion.div>
  )
}
