import { output, report } from './evidence.ts'
import { completedCheck, findings, gaps, project, settled, testerProof } from './decision.ts'
import { enforceRules, validatePlan } from './plan.ts'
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
  missingRequirements,
  type Repo,
  type Check,
} from './repo.ts'

export function assignment(d: Data, id: string) {
  const g = d.goals.find((g) => !g.closed && g.tasks.some((t) => t.id === id))
  ensure(g, 'No open goal for this session')
  const t = g.tasks.find((t) => t.id === id)!
  return { g, t }
}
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
    ensure(g.writeRepos, 'Legacy grant: pause and cancel, then open a fresh goal')
    ensure(this.policy(g.repos) === g.policy, 'Policy changed; pause and create a fresh goal')
  }
  candidate(g: Goal) {
    return fingerprint(
      g.repos.map((n) => this.repo(n)),
      !g.writeRepos,
    )
  }
  view(g: Goal, cache?: Map<string, string>): View {
    const key = JSON.stringify([g.repos, !!g.writeRepos])
    let candidate = cache?.get(key)
    try {
      candidate ??= this.candidate(g)
      cache?.set(key, candidate)
    } catch {
      return project(g, '', 'Không thể đối chiếu checkout: ' + g.repos.join(', '))
    }
    return project(g, candidate)
  }
  ensureIdle(d: Data, g: Goal) {
    ensure(
      !g.repos.some((n) => this.busy.has(n)) &&
        !d.goals.some((x) => x.run && x.repos.some((n) => g.repos.includes(n))),
      'Verification running or interrupted; reconcile first',
    )
  }
  unchanged(g: Goal) {
    for (const name of g.writeRepos ?? [])
      ensure(
        g.workspaceState?.[name] === fingerprint([this.repo(name)]),
        'Checkout changed outside Flow: ' + name,
      )
  }
  open(session: Session, input: GoalInput, source?: Goal['source'] | null) {
    const repos = [...new Set(input.repos)]
    ensure(repos.length === input.repos.length, 'Duplicate repo')
    if (session.role === 'lead')
      ensure(repos.length === 1 && repos[0] === session.repo, 'Lead owns its checkout only')
    const { risk, writeRepos, approvals, requiredProofs } = validatePlan(
      input,
      repos.map((n) => this.repo(n)),
      source?.text,
    )
    const autonomous = repos.every((n) => this.repo(n).autonomous === true)
    const approval = input.changes || !!input.design || !!input.continueFrom
    const explicitApproval =
      !!approvals.length || !!input.continueFrom || source === null || (repos.length > 1 && input.changes)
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
    const now = Date.now()
    const g: Goal = {
      ...input,
      writeRepos,
      source: source ?? undefined,
      approvals,
      controlledChecks: approvals,
      requiredProofs,
      edits: [],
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
          write: session.role === 'lead' && writeRepos.includes(session.repo),
          state: 'active',
          started: now,
          updated: now,
          turns: 0,
          tokens: null,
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
      const turn = d.turns?.findLast((t) => t.agent === session.id && !t.ended)
      if (source)
        ensure(turn?.id === source.turnId, 'The source turn changed; inspect the latest user request')
      if (turn) {
        ensure(!turn.goal, 'Open one goal per turn')
        turn.goal = g.id
        g.tasks[0].turns = 1
      }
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
    this.ensureIdle(d, g)
    g.workspaceState = Object.fromEntries(g.writeRepos!.map((name) => [name, fingerprint([this.repo(name)])]))
    g.protectedFiles = Object.fromEntries(g.repos.map((n) => [n, changes(this.repo(n))]))
    if (g.continueFrom) {
      const prior = d.goals.find((p) => p.id === g.continueFrom)
      ensure(
        prior?.closed &&
          !prior.rejected &&
          !prior.run &&
          prior.root === g.root &&
          prior.policy === g.policy &&
          prior.decision === this.candidate(g) &&
          prior.edits &&
          prior.writeRepos &&
          g.writeRepos!.every((n) => prior.writeRepos!.includes(n)) &&
          (prior.risk !== 'critical' || g.risk === 'critical') &&
          !d.goals.some((p) => p.id !== g.id && p.continueFrom === prior.id && p.approved && !p.rejected),
        'Cannot continue an unrelated, changed or superseded delivery',
      )
      this.unchanged(prior)
      ensure(
        prior.design === g.design &&
          prior.criteria.every((c) =>
            g.criteria.some(
              (x) =>
                x.proof === c.proof &&
                x.kind === c.kind &&
                x.outcome === c.outcome &&
                c.assertions?.every((id) => x.assertions?.includes(id)) !== false,
            ),
          ),
        'Keep prior acceptance criteria and design when continuing',
      )
      for (const name of g.writeRepos!) {
        const owned = new Set(prior.edits.filter((e) => e.repo === name).map((e) => e.path))
        g.protectedFiles[name] = g.protectedFiles[name].filter((path) => !owned.has(path))
      }
      g.edits = prior.edits.filter((e) => g.writeRepos!.includes(e.repo))
    }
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
          g.writeRepos?.includes(job.repo) &&
          this.repo(job.repo).writable.length,
        'No write grant',
      )
    if (job.role === 'tester' || job.role === 'reviewer')
      ensure(
        !g.tasks.some((x) => x.role === 'engineer' && x.write && !settled(x)),
        'Wait for the writer to hand back the integrated version',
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
      tokens: null,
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
      this.ensureIdle(d, g)
      ensure(g.writeRepos?.includes(t.repo), 'Read/check only repo')
      this.unchanged(g)
      const r = this.repo(t.repo)
      enforceRules(g, r, g.source?.text, path)
      const edit = editFile(r, path, before, after, g.protectedFiles[t.repo])
      g.edits!.push({ ...edit, repo: t.repo, by: id })
      g.workspaceState![t.repo] = fingerprint([r])
      t.updated = Date.now()
    })
  }
  async design(id: string, signal: AbortSignal) {
    const { g, t } = active(this.store.read(), id)
    this.guard(g)
    const cached = g.evidence.find((e) => e.kind === 'design' && e.pass)
    if (cached && !g.interrupted?.includes(cached.repo + '/figma')) return { receipt: cached }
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
    const candidate = this.candidate(g)
    const reusable = !g.interrupted?.includes(r.name + '/' + name)
      ? g.evidence.findLast((e) => e.repo === r.name && e.check === name && e.candidate === candidate)
      : undefined
    if (
      reusable?.by === id &&
      reusable.criteria?.includes(n) &&
      reusable.criterion !== n &&
      (reusable.pass || reusable.pending)
    )
      return { receipt: reusable, tail: '' }
    return this.run(id, c, n, signal)
  }
  private async run(id: string, c: Check, n: number, signal: AbortSignal) {
    const { g, t } = active(this.store.read(), id),
      r = this.repo(t.repo),
      name = c.name
    const missing = missingRequirements(r, c)
    const candidate = this.candidate(g)
    if (t.role === 'tester') ensure(t.candidate === candidate, 'Stale assignment; request fresh tester')
    const attempts = g.evidence.filter(
      (e) =>
        e.by === id &&
        e.candidate === candidate &&
        (n === 0 ? e.kind === 'design' : e.check === name && e.repo === t.repo),
    )
    ensure(attempts.length < 3, 'Same check tried three times on this candidate')
    const proof = r.name + '/' + name
    const criteria = n === 0 ? [0] : g.criteria.flatMap((x, i) => (x.proof === proof ? [i + 1] : []))
    if (missing.length) {
      const reason = 'Environment not ready: ' + missing.join(', ')
      this.store.change((d) => {
        this.ensureIdle(d, g)
        const { g: current, t: owner } = active(d, id)
        current.interrupted = [...new Set([...(current.interrupted ?? []), proof])]
        owner.notice = reason
      })
      throw new Error(reason)
    }
    const runId = randomUUID()
    this.store.change((d) => {
      this.ensureIdle(d, g)
      const current = active(d, id).g
      if (c.approval) {
        ensure(
          (!current.approvalVersions?.[proof] || current.approvalVersions[proof] === candidate) &&
            current.approvals?.includes(proof),
          'One-run approval required: ' + proof,
        )
        current.approvals = current.approvals!.filter((x) => x !== proof)
      }
      current.interrupted = [...new Set([...(current.interrupted ?? []), proof])]
      current.run = { id: runId, by: id, proof, started: Date.now() }
    })
    const controller = new AbortController()
    g.repos.forEach((k) => this.busy.set(k, { goal: g.id, controller }))
    try {
      const artifacts = c.report ? output(this.store) : undefined
      const env: Record<string, string> = {
        FLOW_RUN_ID: runId,
        FLOW_CANDIDATE: candidate,
        FLOW_REPO: r.name,
        FLOW_CHECK: c.name,
      }
      if (artifacts) env.FLOW_OUTPUT = artifacts.dir
      if (n === 0) env.FLOW_DESIGN = g.design!
      for (const repo of c.requires ?? []) env['FLOW_DEP_' + repo.toUpperCase()] = this.repo(repo).path
      const combined = AbortSignal.any([signal, controller.signal])
      const { tail, ...result } = await runCheck(r, c, combined, env)
      combined.throwIfAborted()
      let bundle: Report | undefined
      let failure: Evidence['failure'] = result.pass
        ? undefined
        : result.exit === null || result.exit === 75
          ? 'environment'
          : 'unverified'
      if (artifacts) {
        try {
          bundle = report(artifacts.root, artifacts.id)
          ensure((c.report === 'visual') === !!bundle.visual, 'Unexpected report kind')
          ensure(!bundle.observations || c.assertions, 'Unexpected observations from unregistered runner')
          if (c.assertions) {
            ensure(
              bundle.runId === runId &&
                bundle.candidate === candidate &&
                bundle.observations &&
                new Set(bundle.observations.map((o) => o.id)).size === bundle.observations.length &&
                bundle.observations.every((o) => c.assertions!.includes(o.id)),
              'Mismatched observation report',
            )
            if (bundle.observations.some((o) => o.status === 'fail')) failure = 'product'
            else if (
              criteria.some((i) =>
                g.criteria[i - 1].assertions!.some(
                  (id) => !bundle?.observations?.some((o) => o.id === id && o.status === 'pass'),
                ),
              )
            )
              failure = 'unverified'
            if (failure) result.pass = false
          }
          if (c.report === 'design')
            ensure(
              bundle.pictures.some((x) => x.type === 'design'),
              'Missing design image',
            )
        } catch {
          result.pass = false
          bundle = undefined
          failure ??= 'unverified'
        }
      }
      // Explicit visual feedback cannot be cleared by an automatic baseline match.
      const rejected = g.evidence.some((e) => e.repo === r.name && e.check === name && e.feedback)
      const pending = result.pass && !!bundle?.visual && (!bundle.visual.match || rejected)
      const receipt = this.store.change((d) => {
        const { g: current, t: owner } = active(d, id)
        ensure(
          current.run?.id === runId && g.id === current.id && candidate === this.candidate(current),
          'Code changed during check; no usable result',
        )
        const e: Evidence = {
          ...result,
          criteria,
          failure,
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
        if (
          current.feedback &&
          !current.evidence.some(
            (old, index) =>
              old.feedback &&
              !current.evidence
                .slice(index + 1)
                .some(
                  (newer) =>
                    newer.repo === old.repo &&
                    newer.check === old.check &&
                    newer.candidate === candidate &&
                    (newer.pass || newer.pending),
                ),
          )
        )
          delete current.feedback
        current.interrupted = current.interrupted?.filter((x) => x !== proof)
        delete current.run
        if (owner.notice?.startsWith('Environment not ready:')) delete owner.notice
        owner.updated = e.at
        return e
      })
      return { receipt, tail }
    } finally {
      g.repos.forEach((k) => this.busy.delete(k))
      if (this.store.read().goals.some((x) => x.run?.id === runId))
        this.store.change((d) => {
          const current = d.goals.find((x) => x.run?.id === runId)
          if (current) delete current.run
        })
    }
  }
  finish(
    id: string,
    status: 'done' | 'blocked' | 'changes',
    report: string,
    resolves: string[] = [],
    stale = false,
  ) {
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
      if (t.role === 'tester' && status === 'done') {
        const independent =
          g.risk === 'critical' ||
          g.tasks.some((x) => x.role === 'tester' && x.repo === t.repo && x.verdict === 'changes')
        ensure(
          independent
            ? testerProof(g, t, candidate, !!g.autonomous)
            : g.evidence.some(
                (e) =>
                  e.by === id && e.check && completedCheck(e, !!g.autonomous) && e.candidate === candidate,
              ),
          'Tester must directly verify every required behavior on this version',
        )
      }
      const open = findings(g)
      ensure(
        resolves.every(
          (key) =>
            status === 'done' &&
            open.some((x) => x.id === key && x.repo === t.repo && x.role === t.role && x.id !== id),
        ),
        'Only the same independent role can resolve an open finding',
      )
      if (t.role === 'tester' && resolves.length) {
        const last = g.tasks.filter((x) => resolves.includes(x.id))
        ensure(
          last.every((x) => g.tasks.indexOf(x) < g.tasks.indexOf(t)),
          'Assign a fresh tester after the objection',
        )
      }
      if (!t.parent && status === 'done') {
        this.ensureIdle(d, g)
        this.unchanged(g)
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
      t.sequence = 1 + Math.max(0, ...g.tasks.map((x) => x.sequence ?? 0))
      t.verdict = status
      t.resolves = resolves
      t.staleAssignment = stale && status === 'blocked' && !!t.candidate && t.candidate !== candidate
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
