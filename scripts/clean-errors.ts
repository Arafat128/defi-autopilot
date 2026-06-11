// One-off maintenance: truncate oversized error messages stored before the
// worker learned to tidy them. Run: npx tsx scripts/clean-errors.ts
import { prisma } from '../packages/core/src/db'

function tidy(s: string | null): string | null {
  if (!s) return s
  const clean = s.replace(/0x[0-9a-fA-F]{120,}/g, '0x…<calldata omitted>…')
  return clean.length > 300 ? clean.slice(0, 300) + ' …' : clean
}

async function main() {
  const rules = await prisma.rule.findMany({ where: { lastError: { not: null } } })
  for (const r of rules) {
    await prisma.rule.update({ where: { id: r.id }, data: { lastError: tidy(r.lastError) } })
  }
  const acts = await prisma.action.findMany({ where: { error: { not: null } } })
  for (const a of acts) {
    await prisma.action.update({ where: { id: a.id }, data: { error: tidy(a.error) } })
  }
  console.log(`cleaned ${rules.length} rules and ${acts.length} actions`)
}

main().finally(() => prisma.$disconnect())
