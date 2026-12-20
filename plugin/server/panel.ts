import { gaps } from './flow.ts'
import { approveVisual } from './evidence.ts'
import { randomUUID } from 'node:crypto'
import type { PaseoApi } from '@getpaseo/client'
import type { z } from 'zod'
import type { controls, Board, Task } from '../shared/model.ts'
import { Host } from './host.ts'
import { requireThat as ensure } from './repo.ts'

export async function dispatch(host: Host, p: PaseoApi, cmd: z.infer<typeof controls>) {
  const flow = host.flow,
    store = flow.store,
    workspace = cmd.workspace
  const repo = await host.place(p, workspace)
  let agent: string | undefined
  const action = cmd.action
  if (action === 'lead' || action === 'supervisor') agent = (await host.start(p, workspace, action)).id
  else if (action !== 'board') {
    const g = store.read().goals.find((g) => g.id === cmd.goal)
    ensure(g && g.tasks[0].workspace === workspace, 'Open the owner workspace')
    const root = g.tasks[0]
    if (action === 'archive') {
      const t = g.tasks.find((t) => t.id === cmd.task)
      ensure(
        g.closed && t?.parent && (t.state === 'reported' || t.state === 'revoked'),
        'Only a closed child session can be archived',
      )
      const health = await host.health(p, t)
      ensure(health.status === 'idle' && !health.running && !health.queued, 'Agent still busy')
      await p.agents.ref(t.id).archive()
    } else {
      const reviewing = action === 'baseline' || action === 'confirm'
      ensure(!g.closed || (reviewing && g.reviewLater), 'Goal closed')
      let replacement: Awaited<ReturnType<Host['start']>> | undefined
      if (action === 'takeover') {
        ensure(
          g.paused && !g.repos.some((n) => flow.busy.has(n)),
          'Pause and let checks settle before takeover',
        )
        replacement = await host.start(p, workspace, root.role === 'supervisor' ? 'supervisor' : 'lead')
        agent = replacement.id
      }
      const wake = store.change((d) => {
        const current = d.goals.find((x) => x.id === g.id)!
        ensure(
          current.root === g.root &&
            (!current.closed || (reviewing && current.reviewLater && current.decision === cmd.candidate)),
          'Goal changed',
        )
        if (reviewing) flow.guard(current)
        const t = current.tasks[0]
        if (action === 'pause') {
          current.paused = true
          for (const n of current.repos) {
            const check = flow.busy.get(n)
            if (check?.goal === current.id) check.controller.abort()
          }
          return
        }
        if (action === 'cancel') {
          ensure(
            current.paused && !current.repos.some((n) => flow.busy.has(n)),
            'Pause and wait for checks before closing',
          )
          current.closed = Date.now()
          current.rejected = true
          for (const a of current.tasks) if (a.state !== 'reported') a.state = 'revoked'
          return
        }
        if (action === 'takeover' && replacement) {
          ensure(current.paused, 'Pause first')
          for (const a of current.tasks) if (a.state !== 'reported') a.state = 'revoked'
          const now = Date.now()
          const owner: Task = {
            ...replacement,
            outcome: current.request,
            write: t.write,
            state: 'active',
            started: now,
            updated: now,
            turns: 0,
            failures: 0,
            tokens: 0,
          }
          current.root = owner.id
          current.tasks.unshift(owner)
          return
        }
        if (action === 'approve') {
          ensure(cmd.candidate === flow.candidate(current), 'Candidate changed; refresh')
          flow.approve(d, current)
        }
        if (action === 'baseline') {
          ensure(
            cmd.note && cmd.bundle && cmd.candidate === flow.candidate(current),
            'Confirm this exact candidate with a note',
          )
          const by = approveVisual(store, current, cmd.bundle, cmd.candidate, cmd.note)
          const waiting = current.tasks.find(
            (x) => x.id === by && (x.state === 'active' || x.state === 'waiting'),
          )
          if (waiting && !current.autonomous) return waiting
        }
        if (action === 'confirm') {
          const n = cmd.criterion!
          if (current.design)
            for (const [i, criterion] of current.criteria.entries()) {
              const [repo, check] = criterion.proof.split('/')
              if (
                criterion.kind === 'check' &&
                flow.repo(repo).checks.some((c) => c.name === check && c.report === 'visual')
              )
                ensure(
                  current.evidence.findLast((e) => e.candidate === cmd.candidate && e.criterion === i + 1)
                    ?.pass,
                  'Review the browser evidence first',
                )
            }
          ensure(
            !current.paused &&
              current.approved &&
              cmd.note &&
              cmd.candidate === flow.candidate(current) &&
              current.criteria[n - 1]?.kind === 'manual' &&
              (!current.design || current.evidence.some((e) => e.kind === 'design' && e.pass)),
            'Need manual evidence for this exact version',
          )
          current.evidence.push({
            criterion: n,
            repo: t.repo,
            kind: 'manual',
            candidate: cmd.candidate,
            at: Date.now(),
            pass: true,
            result: cmd.note,
            by: 'human',
          })
        }
        if (reviewing && current.autonomous) {
          // A later human decision records evidence; it must not wake an old chat.
          if (current.closed) current.reviewLater = gaps(current, cmd.candidate!).length > 0
          return
        }
        if (action === 'resume' && !current.approved) {
          current.paused = false
          return
        }
        if (action === 'resume') {
          ensure(
            current.paused && current.approved && !current.repos.some((n) => flow.busy.has(n)),
            'Pause and wait for checks before resuming',
          )
          current.paused = false
          for (const x of current.tasks.slice(1)) {
            if (
              x.state === 'blocked' ||
              current.tasks.some((p) => p.id === x.parent && p.state === 'revoked')
            )
              x.state = 'revoked'
          }
        }
        if (t.state === 'blocked' || t.state === 'revoked') t.state = 'active'
        return t
      })
      if (wake) {
        try {
          await host.verify(p, wake)
          await p.agents
            .ref(wake.id)
            .send(`Flow: ${action}. Read flow_status; continue within the approved scope.`, {
              messageId: randomUUID(),
              activeTurnBehavior: 'queue',
            })
        } catch {
          throw new Error(
            'Decision saved. Delivery unconfirmed; refresh and inspect owner before continuing.',
          )
        }
      }
    }
  }
  const d = store.read()
  const views = d.goals
    .filter((g) => g.tasks.some((t) => t.workspace === workspace))
    .filter((g, i) => !g.closed || g.reviewLater || i < 10)
    .map((g) => flow.view(g))
  if (action === 'board')
    for (const v of views.filter((v) => !v.closed)) {
      await Promise.all(
        v.tasks
          .filter((t) => ['queued', 'creating', 'blocked', 'waiting', 'active'].includes(t.state))
          .map(async (t) => {
            try {
              const state = await host.health(p, t)
              if (state.held || state.queued)
                v.health.push(
                  `${t.role} · ${t.repo}: ${state.queued} tin ${state.held ? 'bị giữ' : 'đang chờ'}`,
                )
              if (state.status === 'idle' && t.state === 'queued')
                v.health.push(`${t.role}: chưa xác nhận nhận việc`)
            } catch {
              v.health.push(`${t.role} · ${t.repo}: kiểm tra phiên, model và hàng đợi`)
            }
          }),
      )
    }
  const board: Board = {
    repo: repo.name,
    grants: flow.repos.map((r) => r.name + ': ' + (r.writable.join(', ') || 'chỉ đọc')),
    repos: flow.repos.map((r) => r.name),
    checks: flow.repos.flatMap((r) => r.checks.map((c) => `${r.name}/${c.name} (${c.kind})`)),
    sessions: d.sessions
      .filter((s) => s.workspace === workspace && !d.goals.some((g) => g.tasks.some((t) => t.id === s.id)))
      .slice(-6),
    goals: views,
  }
  return { agent, board }
}
