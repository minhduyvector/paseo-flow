import { randomUUID } from 'node:crypto'
import type { Data, Turn } from '../shared/model.ts'
import type { AgentUsage } from '@getpaseo/protocol/agent-types'

// Pi publishes session totals, sometimes after turn_completed. Only estimate a delta
// between monotonic samples on the same session; never sum lastUsage snapshots.
export function beginTurn(d: Data, agent: string, id: string | null) {
  const turns = (d.turns ??= [])
  if (turns.some((x) => x.agent === agent && (id ? x.id === id : x.anonymous && !x.ended))) return
  const goal = d.goals.find((g) => !g.closed && !g.paused && g.tasks.some((t) => t.id === agent))
  const task = goal?.tasks.find((t) => t.id === agent)
  const turn: Turn = { agent, id: id ?? randomUUID(), anonymous: !id }
  turns.push(turn)
  if (task && !['reported', 'revoked', 'blocked'].includes(task.state)) {
    turn.goal = goal!.id
    task.turns++
    task.updated = Date.now()
    if (task.state === 'queued') task.state = 'active'
  }
}
export function endTurn(d: Data, agent: string, id: string | null, usage?: AgentUsage, scope?: string) {
  const turns = d.turns?.filter((x) => x.agent === agent) ?? []
  const turn = turns.find((x) => (id ? x.id === id : x.anonymous && !x.ended))
  if (!turn || turn.ended) return
  turn.ended = true
  if (turn !== turns.at(-1)) return
  const previous = turns.at(-2)
  const goal = d.goals.find((g) => g.id === turn.goal)
  const task = goal?.tasks.find((t) => t.id === agent)
  if (usage && !turn.anonymous) {
    turn.scope = scope
    const total =
      usage.inputTokens != null && usage.outputTokens != null
        ? usage.inputTokens + usage.outputTokens
        : undefined
    turn.totalTokens = total
    turn.totalCost = usage.totalCostUsd
    const base = previous ? previous.totalTokens : 0
    const cost = previous ? previous.totalCost : 0
    if ((!previous || previous.scope === scope) && total != null && base != null && total > base) {
      turn.tokens = total - base
      if (cost != null && usage.totalCostUsd != null && usage.totalCostUsd > cost)
        turn.cost = usage.totalCostUsd - cost
    }
  }
  if (!goal || !task) return
  const samples = turns.filter((x) => x.goal === goal.id)
  task.tokens = samples.every((x) => x.tokens != null) ? samples.reduce((n, x) => n + x.tokens!, 0) : null
  task.cost = samples.every((x) => x.cost != null) ? samples.reduce((n, x) => n + x.cost!, 0) : undefined
  if (!goal.closed && !goal.paused && !['reported', 'revoked', 'blocked'].includes(task.state)) return task
}
