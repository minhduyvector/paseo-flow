import { covers, gaps } from './decision.ts'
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
      const visual = action === 'baseline' || action === 'acceptVisual' || action === 'requestChanges'
      const reviewing = visual || action === 'confirm'
      ensure(!g.closed || (reviewing && g.reviewLater), 'Goal closed')
      let replacement: Awaited<ReturnType<Host['start']>> | undefined
      if (action === 'takeover') {
        ensure(
          g.paused && !g.run && !g.repos.some((n) => flow.busy.has(n)),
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
        if (reviewing || action === 'approveRun' || action === 'resume') flow.guard(current)
        const t = current.tasks[0]
        if (action === 'pause') {
          current.paused = true
          for (const n of current.repos) {
            const check = flow.busy.get(n)
            if (check?.goal === current.id) check.controller.abort()
          }
          return
        }
        if (action === 'reconcile') {
          ensure(
            current.paused &&
              current.run &&
              cmd.task === current.run.id &&
              cmd.note &&
              !current.repos.some((n) => flow.busy.has(n)),
            'Pause, verify no runner remains and confirm the interrupted run ID',
          )
          const runner = current.tasks.find((x) => x.id === current.run?.by)!
          runner.notice = 'Đã đối chiếu lượt bị ngắt ' + current.run.id + ': ' + cmd.note
          delete current.run
          return
        }
        if (action === 'cancel') {
          ensure(
            current.paused && !current.run && !current.repos.some((n) => flow.busy.has(n)),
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
            tokens: null,
          }
          current.root = owner.id
          current.tasks.unshift(owner)
          return
        }
        if (action === 'approve') {
          ensure(cmd.candidate === flow.candidate(current), 'Candidate changed; refresh')
          flow.approve(d, current)
        }
        if (action === 'approveRun') {
          const proof = current.criteria[(cmd.criterion ?? 0) - 1]?.proof
          ensure(
            proof &&
              current.approved &&
              !current.paused &&
              !current.run &&
              cmd.candidate === flow.candidate(current) &&
              (!current.approvals?.includes(proof) ||
                (current.approvalVersions?.[proof] && current.approvalVersions[proof] !== cmd.candidate)),
            'Refresh and approve a single pending runner',
          )
          const [repo, name] = proof.split('/')
          ensure(
            flow.repo(repo).checks.some((c) => c.name === name && c.approval),
            'Approval not required',
          )
          current.approvals = [...new Set([...current.approvals!, proof])]
          current.approvalVersions = { ...current.approvalVersions, [proof]: cmd.candidate }
          return t
        }
        if (visual) {
          ensure(
            cmd.note && cmd.bundle && cmd.candidate === flow.candidate(current),
            'Confirm this exact candidate with a note',
          )
          const by = approveVisual(store, current, cmd.bundle, cmd.candidate, cmd.note, action)
          if (action === 'requestChanges') {
            agent = current.root
            if (current.closed) {
              current.reviewLater = false
              return
            }
            return t
          }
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
                  current.evidence.findLast((e) => e.candidate === cmd.candidate && covers(e, i + 1))?.pass,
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
            current.paused &&
              !current.run &&
              current.approved &&
              !current.repos.some((n) => flow.busy.has(n)),
            'Pause and wait for checks before resuming',
          )
          flow.unchanged(current)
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
      if (action === 'requestChanges')
        await host.alert(root, 'Có phản hồi ảnh. Xem flow_status và sửa trong phạm vi được cấp.')
      if (wake) {
        try {
          await host.verify(p, wake)
          host.watch(wake)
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
  const cache = new Map<string, string>()
  const views = d.goals
    .filter((g) => g.tasks.some((t) => t.workspace === workspace))
    .filter((g, i) => !g.closed || g.reviewLater || i < 10)
    .map((g) => flow.view(g, cache))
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
