import { output, report } from './evidence.ts'
import { randomUUID } from 'node:crypto'
import type {
  Data,
  Delegation,
  Goal,
  GoalInput,
  Session,
  Task,
  View,
  Evidence,
  Report,
} from '../shared/model.ts'
import {
  Store,
  changes,
  editFile,
  fingerprint,
  hash,
  requireThat as ensure,
  runCheck,
  type Repo,
  type Check,
} from './repo.ts'

export function assignment(d: Data, id: string) {
  const g = d.goals.find((g) => !g.closed && g.tasks.some((t) => t.id === id))
  ensure(g, 'No open goal for this session')
  const t = g.tasks.find((t) => t.id === id)!
  return { g, t }
}
const settled = (t: Task) => t.state === 'reported' || t.state === 'revoked'
function active(d: Data, id: string) {
  const { g, t } = assignment(d, id)
  ensure(
    !g.paused && !settled(t) && !['creating', 'blocked'].includes(t.state),
    'Paused, blocked or closed assignment',
  )
  if (t.parent)
    ensure(
      g.tasks.some((p) => p.id === t.parent && !settled(p)),
      'Parent revoked',
    )
  ensure(g.approved, 'Awaiting human approval in Flow panel')
  return { g, t }
}
// A clean capture may still need a person's judgement. Never turn it into a pass.
function completedCheck(e: Evidence, defer: boolean) {
  return e.pass || (defer && e.pending && e.exit === 0 && !!e.report?.visual)
}
export function gaps(g: Goal, candidate: string, defer = false) {
  const missing: string[] = []
  if (g.paused || !g.approved) missing.push('Đang dừng hoặc chờ duyệt')
  if (g.tasks.some((t) => t.parent && !settled(t))) missing.push('Còn việc chưa bàn giao')
  if (g.design && !g.evidence.some((e) => e.kind === 'design' && e.pass)) missing.push('Chưa đọc frame Figma')
  const proof = g.evidence.filter((e) => e.candidate === candidate)
  for (const [i, c] of g.criteria.entries()) {
    if (defer && c.kind === 'manual') continue
    const latest = proof.findLast((e) => e.criterion === i + 1)
    if (!latest || !completedCheck(latest, defer) || latest.kind !== c.kind)
      missing.push(`${i + 1}. ${c.outcome}`)
  }
  // A failed required check cannot be hidden by running an unrelated green check.
  const byCheck = new Map(proof.filter((e) => e.check).map((e) => [e.repo + ':' + e.check, e]))
  for (const [name, e] of byCheck)
    if (!completedCheck(e, defer))
      missing.push(
        (e.pending ? (g.autonomous ? 'Ảnh chưa xác nhận: ' : 'Chờ duyệt ảnh: ') : 'Kiểm tra chưa đạt: ') +
          name,
      )
  for (const repo of g.repos) {
    const review = proof.findLast((e) => e.repo === repo && e.kind === 'review')
    if (!review && g.evidence.some((e) => e.repo === repo && e.kind === 'review' && !e.pass))
      missing.push('Cần review lại: ' + repo)
    if (review && !review.pass) missing.push('Reviewer yêu cầu sửa: ' + repo)
  }
  if (g.risk === 'critical') {
    for (const repo of g.repos) {
      if (!proof.findLast((e) => e.repo === repo && e.kind === 'review')?.pass)
        missing.push('Cần review: ' + repo)
      if (
        !proof.some(
          (e) =>
            e.repo === repo &&
            completedCheck(e, defer) &&
            e.check &&
            g.tasks.some(
              (t) =>
                t.id === e.by && t.role === 'tester' && t.state === 'reported' && t.candidate === candidate,
            ),
        )
      )
        missing.push('Cần kiểm thử độc lập: ' + repo)
    }
  }
  return missing
}
export class Flow {
  repos: Repo[]
  store: Store
  busy = new Map<string, { goal: string; controller: AbortController }>()
  constructor(repos: Repo[], store: Store) {
    this.repos = repos
    this.store = store
  }
  repo(name: string) {
    const r = this.repos.find((r) => r.name === name)
    ensure(r, 'Unknown repo: ' + name)
    return r
  }
  policy(names: string[]) {
    return hash(JSON.stringify(names.map((name) => this.repo(name))))
  }
  guard(g: Goal) {
    ensure(this.policy(g.repos) === g.policy, 'Policy changed; pause and create a fresh goal')
  }
  candidate(g: Goal) {
    return fingerprint(g.repos.map((n) => this.repo(n)))
  }
  view(g: Goal): View {
    const candidate = this.candidate(g)
    const health = g.tasks
      .filter((t) => t.notice || (!settled(t) && (t.state === 'blocked' || Date.now() - t.updated > 900000)))
      .map(
        (t) =>
          `${t.role} · ${t.repo}: ${t.notice || t.report || '15 phút không có tín hiệu; đối chiếu trước khi giao lại'}`,
      )
    return {
      ...g,
      candidate,
      gaps: gaps(g, candidate),
      health,
      stale: !!g.closed && !g.rejected && g.decision !== candidate,
    }
  }
  open(session: Session, input: GoalInput) {
    const repos = [...new Set(input.repos)]
    ensure(repos.length === input.repos.length, 'Duplicate repo')
    ensure(
      !input.changes || repos.some((n) => this.repo(n).writable.length),
      'No writable paths approved in repos.json',
    )
    if (session.role === 'lead')
      ensure(repos.length === 1 && repos[0] === session.repo, 'Lead owns its checkout only')
    const risk = repos.some((n) => this.repo(n).critical) ? 'critical' : input.risk
    const autonomous = repos.every((n) => this.repo(n).autonomous === true)
    const approval = input.changes || !!input.design
    let explicitApproval = false
    if (input.design) {
      ensure(
        repos.includes(session.repo) && this.repo(session.repo).designReader,
        'Open from a UI repo with a Figma reader in scope',
      )
      ensure(
        input.criteria.some((c) => c.kind === 'manual'),
        'Figma fidelity requires one human criterion',
      )
      if (input.changes)
        ensure(
          input.criteria.some(
            (c) =>
              c.proof.startsWith(session.repo + '/') &&
              this.repo(session.repo).checks.some(
                (x) => x.report === 'visual' && c.proof === session.repo + '/' + x.name,
              ),
          ),
          'Figma edits require an approved visual check in the UI repo',
        )
    }
    for (const c of input.criteria) {
      if (c.kind === 'manual') ensure(c.proof === 'human', 'Manual proof must be human')
      else {
        const check = repos.flatMap((n) =>
          this.repo(n).checks.filter((x) => c.proof === n + '/' + x.name && x.kind === c.kind),
        )[0]
        ensure(check, 'Choose an approved repo/check for ' + c.outcome)
        ensure(
          check.requires?.every((name) => repos.includes(name)) ?? true,
          'Include dependent repos in goal: ' + check.requires?.join(', '),
        )
        explicitApproval ||= !!check.approval
      }
    }
    if (risk === 'critical')
      for (const name of repos)
        ensure(
          input.criteria.some((c) => c.proof.startsWith(name + '/')),
          'Critical work requires a check per repo',
        )
    const now = Date.now()
    const g: Goal = {
      ...input,
      repos,
      risk,
      policy: this.policy(repos),
      protectedFiles: {},
      id: randomUUID(),
      root: session.id,
      created: now,
      autonomous,
      approved: !approval && !explicitApproval,
      paused: false,
      evidence: [],
      tasks: [
        {
          ...session,
          outcome: input.request,
          write: session.role === 'lead' && input.changes,
          state: 'active',
          started: now,
          updated: now,
          turns: 0,
          tokens: 0,
          failures: 0,
        },
      ],
    }
    this.candidate(g)
    return this.store.change((d) => {
      ensure(
        d.sessions.some((s) => s.id === session.id) &&
          !d.goals.some((v) => !v.closed && v.tasks.some((t) => t.id === session.id)),
        'Session already owns a goal',
      )
      if (autonomous && approval && !explicitApproval) this.approve(d, g)
      d.goals.unshift(g)
      return g
    })
  }
  approve(d: Data, g: Goal) {
    this.guard(g)
    ensure(
      !g.changes ||
        !d.goals.some(
          (x) => !x.closed && x.approved && x.changes && g.repos.some((n) => x.repos.includes(n)),
        ),
      'Another goal owns this checkout',
    )
    ensure(!g.approved && !g.closed && !g.paused, 'Not awaiting approval')
    for (const name of g.repos) ensure(!this.busy.has(name), 'Verification still running')
    g.protectedFiles = Object.fromEntries(g.repos.map((n) => [n, changes(this.repo(n))]))
    g.approved = true
  }
  validateDelegation(d: Data, id: string, job: Delegation) {
    const { g, t } = active(d, id)
    this.guard(g)
    const allowed =
      t.role === 'supervisor'
        ? ['lead', 'scout']
        : t.role === 'lead'
          ? ['engineer', 'reviewer', 'scout', 'tester']
          : []
    ensure(
      allowed.includes(job.role) &&
        g.repos.includes(job.repo) &&
        (t.role === 'supervisor' || t.repo === job.repo),
      'Invalid route',
    )
    if (job.write)
      ensure(
        !g.tasks.some(
          (x) => x.repo === job.repo && x.write && x.id !== id && x.role === 'engineer' && !settled(x),
        ),
        'Writer still active',
      )
    if (job.write)
      ensure(
        g.changes &&
          (t.role === 'supervisor' || t.write) &&
          ['engineer', 'lead'].includes(job.role) &&
          this.repo(job.repo).writable.length,
        'No write grant',
      )
    const previous = g.tasks.filter((x) => x.parent === id && x.role === job.role && x.repo === job.repo)
    ensure(!previous.some((x) => !settled(x)), 'Already delegated; inspect existing agent')
    ensure(previous.length < 3 && g.tasks.length < 32, 'Team or rework limit reached; stop and escalate')
    return { g, t }
  }
  reserve(d: Data, id: string, job: Delegation, workspace: string): Task {
    const { g, t } = this.validateDelegation(d, id, job)
    const now = Date.now()
    const child: Task = {
      ...job,
      workspace,
      id: randomUUID(),
      parent: id,
      started: now,
      updated: now,
      state: 'creating',
      turns: 0,
      tokens: 0,
      failures: 0,
    }
    if (['reviewer', 'tester'].includes(child.role)) child.candidate = this.candidate(g)
    g.tasks.push(child)
    t.state = 'waiting'
    t.updated = now
    return child
  }
  edit(id: string, path: string, before: string, after: string) {
    return this.store.change((d) => {
      const { g, t } = active(d, id)
      this.guard(g)
      ensure(
        !g.design || g.evidence.some((e) => e.kind === 'design' && e.pass),
        'Read the approved Figma design first',
      )
      ensure(g.changes && t.write && !this.busy.has(t.repo), 'No write permission or checks running')
      ensure(
        !g.tasks.some((x) => x.parent === id && x.write && !settled(x)),
        'Writer delegated; wait for handback',
      )
      ensure(
        !d.goals.some(
          (x) => !x.closed && x.id !== g.id && x.approved && x.changes && x.repos.includes(t.repo),
        ),
        'Another goal owns this checkout',
      )
      editFile(this.repo(t.repo), path, before, after, g.protectedFiles[t.repo])
      t.updated = Date.now()
    })
  }
  async design(id: string, signal: AbortSignal) {
    const { g, t } = active(this.store.read(), id)
    this.guard(g)
    const cached = g.evidence.find((e) => e.kind === 'design' && e.pass)
    if (cached) return { receipt: cached }
    const r = this.repo(t.repo)
    ensure(g.design && r.designReader, 'No approved Figma link or reader')
    const c: Check = {
      name: 'figma',
      kind: 'check',
      argv: r.designReader,
      timeout: 60,
      report: 'design',
      marker: 'FLOW:design:OK',
    }
    return this.run(id, c, 0, signal)
  }
  async check(id: string, name: string, n: number, signal: AbortSignal) {
    const { g, t } = active(this.store.read(), id)
    this.guard(g)
    const r = this.repo(t.repo),
      c = r.checks.find((c) => c.name === name)
    ensure(
      c && g.repos.includes(r.name) && t.role !== 'scout' && t.role !== 'reviewer',
      'Check not available',
    )
    ensure(
      g.criteria[n - 1]?.kind === c.kind && g.criteria[n - 1].proof === r.name + '/' + name,
      'Wrong proof kind for this criterion',
    )
    return this.run(id, c, n, signal)
  }
  private async run(id: string, c: Check, n: number, signal: AbortSignal) {
    const { g, t } = active(this.store.read(), id),
      r = this.repo(t.repo),
      name = c.name
    ensure(!g.repos.some((k) => this.busy.has(k)), 'Overlapping verification')
    const candidate = this.candidate(g)
    if (t.role === 'tester') ensure(t.candidate === candidate, 'Stale assignment; request fresh tester')
    const attempts = g.evidence.filter(
      (e) =>
        e.by === id &&
        e.candidate === candidate &&
        (n === 0 ? e.kind === 'design' : e.check === name && e.criterion === n),
    )
    ensure(attempts.length < 3, 'Same check tried three times on this candidate')
    const controller = new AbortController()
    g.repos.forEach((k) => this.busy.set(k, { goal: g.id, controller }))
    try {
      const artifacts = c.report ? output(this.store) : undefined
      const env: Record<string, string> = { FLOW_CANDIDATE: candidate, FLOW_REPO: r.name, FLOW_CHECK: c.name }
      if (artifacts) env.FLOW_OUTPUT = artifacts.dir
      if (n === 0) env.FLOW_DESIGN = g.design!
      for (const repo of c.requires ?? []) env['FLOW_DEP_' + repo.toUpperCase()] = this.repo(repo).path
      const combined = AbortSignal.any([signal, controller.signal])
      const { tail, ...result } = await runCheck(r, c, combined, env)
      combined.throwIfAborted()
      let bundle: Report | undefined
      if (artifacts) {
        try {
          bundle = report(artifacts.root, artifacts.id)
          ensure((c.report === 'visual') === !!bundle.visual, 'Unexpected report kind')
          if (c.report === 'design')
            ensure(
              bundle.pictures.some((x) => x.type === 'design'),
              'Missing design image',
            )
        } catch {
          result.pass = false
          bundle = undefined
        }
      }
      const pending = result.pass && !!bundle?.visual && !bundle.visual.match
      const receipt = this.store.change((d) => {
        const { g: current, t: owner } = active(d, id)
        ensure(
          g.id === current.id && candidate === this.candidate(current),
          'Code changed during check; no usable result',
        )
        const e: Evidence = {
          ...result,
          pass: result.pass && !pending,
          report: bundle,
          pending,
          at: Date.now(),
          by: id,
          repo: r.name,
          candidate,
          criterion: n,
          kind: n === 0 ? 'design' : c.kind,
          check: n === 0 ? undefined : name,
          result: `${name}: ${pending ? (g.autonomous ? 'Ảnh để xem sau' : 'Chờ duyệt ảnh') : result.pass ? 'PASS' : 'FAIL / thiếu bằng chứng'} (exit ${result.exit})${bundle ? ' · ' + bundle.summary : ''}`,
        }
        current.evidence.push(e)
        owner.updated = e.at
        return e
      })
      return { receipt, tail }
    } finally {
      g.repos.forEach((k) => this.busy.delete(k))
    }
  }
  finish(id: string, status: 'done' | 'blocked' | 'changes', report: string) {
    return this.store.change((d) => {
      const { g, t } = active(d, id)
      this.guard(g)
      ensure(
        (t.role === 'reviewer' || !g.repos.some((n) => this.busy.has(n))) &&
          !g.tasks.some(
            (x) => x.parent === id && !settled(x) && !(status === 'blocked' && x.state === 'blocked'),
          ),
        'Pending work',
      )
      const candidate = this.candidate(g)
      ensure(
        !t.candidate || t.candidate === candidate || status === 'blocked',
        'Candidate changed; report blocked',
      )
      if (t.role === 'tester' && status === 'done')
        ensure(
          g.evidence.some(
            (e) => e.by === id && e.check && completedCheck(e, !!g.autonomous) && e.candidate === candidate,
          ),
          'Tester must run a passing check',
        )
      if (!t.parent && status === 'done') {
        const missing = gaps(g, candidate, !!g.autonomous)
        ensure(!missing.length, missing.join('; '))
        g.reviewLater = !!g.autonomous && gaps(g, candidate).length > 0
        g.closed = Date.now()
        g.decision = candidate
      }
      if (t.role === 'reviewer' && status !== 'blocked')
        g.evidence.push({
          by: id,
          repo: t.repo,
          criterion: 0,
          kind: 'review',
          candidate,
          at: Date.now(),
          pass: status === 'done',
          result: report,
        })
      t.report = report
      t.updated = Date.now()
      t.state = status === 'blocked' || (!t.parent && status !== 'done') ? 'blocked' : 'reported'
      if (t.parent) {
        const parent = g.tasks.find((x) => x.id === t.parent)!
        if (parent.state === 'waiting') parent.state = 'active'
        t.notice = 'Đang chuyển kết quả; không gửi lại tự động'
      }
      return t
    })
  }
}
