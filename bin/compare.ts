import { readFileSync } from 'node:fs'
import { z } from 'zod'
const count = z.number().int().nonnegative()
const trial = z.strictObject({
  setup: z.string().min(1),
  task: z.string().min(1),
  run: count,
  accepted: z.boolean(),
  falseDone: z.boolean(),
  regression: z.boolean(),
  violation: z.boolean(),
  reminders: count,
  durationMs: count,
  usd: z.number().nonnegative().nullable(),
  tokens: count.nullable(),
})
export function compare(input: unknown) {
  const rows = z.array(trial).min(1).parse(input)
  let previous: string | undefined
  return [...new Set(rows.map((x) => x.setup))].map((setup) => {
    const group = rows.filter((x) => x.setup === setup)
    const keys = group.map((x) => JSON.stringify([x.task, x.run])).sort()
    if (new Set(keys).size !== keys.length) throw Error('Duplicate trial: ' + setup)
    const signature = JSON.stringify(keys)
    if (previous && signature !== previous)
      throw Error('Compare the same tasks and repetitions in each group')
    previous = signature
    const ok = group.filter((x) => x.accepted && !x.falseDone && !x.violation && !x.regression).length
    const total = (k: 'usd' | 'tokens') =>
      group.some((x) => x[k] === null) ? null : group.reduce((sum, x) => sum + x[k]!, 0)
    const cost = total('usd')
    return {
      setup,
      trials: group.length,
      accepted: ok,
      falseDone: group.filter((x) => x.falseDone).length,
      regressions: group.filter((x) => x.regression).length,
      violations: group.filter((x) => x.violation).length,
      reminders: group.reduce((sum, x) => sum + x.reminders, 0),
      meanSeconds: group.reduce((sum, x) => sum + x.durationMs, 0) / group.length / 1000,
      tokens: total('tokens'),
      usdPerAccepted: ok && cost !== null ? cost / ok : null,
    }
  })
}
if (process.argv[1] === import.meta.filename) {
  if (!process.argv[2]) throw Error('npm run compare -- results.json')
  console.table(compare(JSON.parse(readFileSync(process.argv[2], 'utf8'))))
}
