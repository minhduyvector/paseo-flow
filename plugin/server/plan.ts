import { resolve } from 'node:path'
import type { GoalInput } from '../shared/model.ts'
import { child, requireThat as ensure, type Repo } from './repo.ts'

// A plain check (lint, typecheck, etc.) can supplement a plan, never certify behavior.
export function validatePlan(input: GoalInput, repos: Repo[], source?: string) {
  const writes = input.writeRepos ?? (input.changes && repos.length === 1 ? [repos[0].name] : [])
  ensure(
    input.changes === !!writes.length &&
      new Set(writes).size === writes.length &&
      writes.every((name) => repos.some((r) => r.name === name && r.writable.length)),
    'Specify writable writeRepos for this goal; remaining repos are read/check only',
  )
  const risk = repos.some((r) => r.critical) ? 'critical' : input.risk
  const approvals = new Set<string>(),
    behavior = new Set<string>(),
    requiredProofs = new Set<string>()
  for (const c of input.criteria) {
    if (c.kind === 'manual') {
      ensure(c.proof === 'human' && !c.assertions, 'Manual proof cannot supply machine assertions')
      continue
    }
    const repo = repos.find((r) => c.proof.startsWith(r.name + '/'))
    const check = repo?.checks.find((x) => c.proof === repo.name + '/' + x.name && c.kind === x.kind)
    ensure(repo && check, 'Choose an approved repo/check for ' + c.outcome)
    ensure(
      check.requires?.every((name) => input.repos.includes(name)) ?? true,
      'Include dependent repos in goal: ' + check.requires?.join(', '),
    )
    if (check.approval) approvals.add(c.proof)
    if (check.assertions || c.assertions)
      ensure(
        c.assertions?.length && c.assertions.every((id) => check.assertions?.includes(id)),
        'Select registered observations for ' + c.proof,
      )
    if (check.kind === 'journey' || check.report === 'visual' || check.assertions) {
      requiredProofs.add(c.proof)
      if (check.report !== 'visual' || risk !== 'critical') behavior.add(repo.name)
    }
  }
  ensure(
    requiredProofs.size || input.criteria.some((c) => c.kind === 'manual'),
    'Static checks alone cannot verify an outcome; add a journey, observations or human verification',
  )
  for (const repo of repos) enforceRules({ ...input, risk }, repo, source)
  if (risk === 'critical')
    for (const r of repos)
      ensure(behavior.has(r.name), 'Critical work requires independent behavioral proof per repo: ' + r.name)
  return { risk, writeRepos: writes, approvals: [...approvals], requiredProofs: [...requiredProofs] }
}
export function enforceRules(input: GoalInput, repo: Repo, source?: string, path?: string) {
  const request = [source, input.request, ...input.criteria.map((c) => c.outcome)].join('\n').toLowerCase()
  for (const rule of repo.rules ?? []) {
    if (
      (rule.phrases || rule.paths) &&
      !rule.phrases?.some((p) => request.includes(p.toLowerCase())) &&
      !(path && rule.paths?.some((p) => child(resolve(repo.path, p), resolve(repo.path, path))))
    )
      continue
    ensure(!rule.critical || input.risk === 'critical', 'Replan at critical risk: ' + repo.name)
    const missing = rule.assertions.filter(
      (id) => !input.criteria.some((c) => c.proof.startsWith(repo.name + '/') && c.assertions?.includes(id)),
    )
    ensure(!missing.length, 'Missing required observations in ' + repo.name + ': ' + missing.join(', '))
  }
}
