import type { PaseoApi } from '@getpaseo/client'
import type { AgentToolContext, PluginNotifications } from '@getpaseo/plugin/server'
import { realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { models, thinking, type Task, type Session, type Data, type Delegation } from '../shared/model.ts'
import { Flow, assignment } from './flow.ts'
import { requireThat as ensure } from './repo.ts'
import { prompt } from './pi.ts'

export function lookup(d: Data, id: string) {
  return d.sessions.find((s) => s.id === id) ?? d.goals.flatMap((g) => g.tasks).find((t) => t.id === id)
}
export class Host {
  flow: Flow
  notifications?: PluginNotifications
  watches = new Map<string, ReturnType<typeof setTimeout>>()
  constructor(flow: Flow, notifications?: PluginNotifications) {
    this.flow = flow
    this.notifications = notifications
    for (const g of flow.store.read().goals)
      if (!g.closed && !g.paused) {
        for (const task of g.tasks)
          if (['active', 'queued', 'creating', 'waiting'].includes(task.state)) this.watch(task)
        if (g.run)
          void this.alert(g.tasks[0], 'Có lượt kiểm bị gián đoạn. Dừng và đối chiếu trước khi tiếp tục.')
      }
  }
  async alert(t: Task, body: string) {
    await this.notifications
      ?.send({
        title: `Paseo Flow · ${t.role} · ${t.repo}`,
        body,
        key: 'flow-' + t.id,
        open: { type: 'agent', agentId: t.id },
      })
      .catch(() => {})
  }
  watch(task: Task) {
    clearTimeout(this.watches.get(task.id))
    const timer = setTimeout(
      () => {
        this.watches.delete(task.id)
        const g = this.flow.store
          .read()
          .goals.find((g) => !g.closed && !g.paused && g.tasks.some((t) => t.id === task.id))
        const current = g?.tasks.find((t) => t.id === task.id)
        if (!current || !['active', 'queued', 'creating', 'waiting'].includes(current.state)) return
        if (Date.now() - current.updated < 900000) {
          this.watch(current)
          return
        }
        void this.alert(
          current,
          '15 phút chưa có kết quả mới. Kiểm tra hoạt động và hàng đợi; chưa giao lại.',
        )
      },
      Math.max(1000, task.updated + 900000 - Date.now()),
    )
    timer.unref()
    this.watches.set(task.id, timer)
  }
  dispose() {
    for (const timer of this.watches.values()) clearTimeout(timer)
    this.watches.clear()
  }

  async source(p: PaseoApi, id: string, turnId: string) {
    const timeline = await p.agents
      .ref(id)
      .timeline.refetch({ direction: 'tail', limit: 1, wholeTurns: true })
      .catch(() => null)
    const entries = timeline?.entries.filter((x) => x.turnId === turnId && x.item.type === 'user_message')
    if (entries?.length !== 1) return
    const item = entries[0].item
    if (item.type !== 'user_message' || item.text.startsWith('Flow:') || item.text.length > 4000) return
    // Provenance for planning only, never authority to grant access.
    return {
      turnId,
      messageId: item.messageId ?? item.clientMessageId,
      text: item.text.replace(/([?&]t=)[^&\s]+/g, '$1[redacted]'),
    }
  }
  async place(p: PaseoApi, workspace: string) {
    const ws = await p.workspaces.ref(workspace).refresh()
    ensure(
      ws &&
        ws.id === workspace &&
        !ws.archivingAt &&
        ws.workspaceDirectory &&
        (!ws.setupStatus || ws.setupStatus === 'completed'),
      'Open the local trusted checkout in Paseo first',
    )
    const path = realpathSync(ws.workspaceDirectory)
    const repo = this.flow.repos.find((r) => r.path === path)
    ensure(repo, 'Workspace not in Flow policy')
    return repo
  }
  async verify(p: PaseoApi, t: Session | Task) {
    const a = (await p.agents.ref(t.id).refresh())?.agent
    ensure(
      a &&
        a.id === t.id &&
        !a.archivedAt &&
        a.workspaceId === t.workspace &&
        realpathSync(a.cwd) === this.flow.repo(t.repo).path &&
        a.provider === 'pi' &&
        a.metadata?.['flow.role'] === t.role &&
        a.model === models[t.role] &&
        (a.effectiveThinkingOptionId ?? a.thinkingOptionId) === thinking(t.role) &&
        (!a.runtimeInfo?.model || a.runtimeInfo.model === models[t.role]) &&
        (!a.runtimeInfo?.thinkingOptionId || a.runtimeInfo.thinkingOptionId === thinking(t.role)),
      'No matching active Paseo session, model or workspace. Stop and inspect.',
    )
    return a
  }
  async create(p: PaseoApi, t: Session | Task) {
    const repo = await this.place(p, t.workspace)
    ensure(repo.name === t.repo, 'Checkout changed')
    const parent = 'parent' in t ? t.parent : undefined
    const handle = await p.workspaces.ref(t.workspace).agents.create({
      agentId: t.id,
      parent,
      config: {
        provider: 'pi/' + models[t.role],
        thinkingOptionId: thinking(t.role),
        systemPrompt: prompt(t.role),
      },
      title: `Flow · ${t.role} · ${repo.name}`,
      metadata: { 'flow.role': t.role },
      labels: { 'flow.role': t.role },
    })
    ensure(handle.id === t.id, 'Unexpected agent ID')
    await this.verify(p, t)
  }
  async start(p: PaseoApi, workspace: string, role: Session['role']) {
    const repo = await this.place(p, workspace)
    const s: Session = { id: randomUUID(), repo: repo.name, workspace, role }
    this.flow.store.change((d) => d.sessions.push(s))
    try {
      await this.create(p, s)
    } catch (e) {
      this.flow.store.change((d) => {
        d.sessions = d.sessions.filter((x) => x.id !== s.id)
      })
      throw e
    }
    return s
  }
  async send(p: PaseoApi, t: Task, from: string, message: string) {
    await this.verify(p, t)
    const input = randomUUID()
    this.flow.store.change((d) => {
      const { g, t: current } = assignment(d, t.id)
      ensure(!g.paused && !['reported', 'revoked', 'blocked'].includes(current.state), 'Inactive assignment')
      const sender = g.tasks.find((x) => x.id === from)
      ensure(
        sender &&
          ((current.parent === sender.id && ['waiting', 'active', 'queued'].includes(sender.state)) ||
            (sender.parent === current.id && ['reported', 'blocked'].includes(sender.state))),
        'Invalid sender or revoked assignment',
      )
      current.input = input
      current.state = 'queued'
      current.updated = Date.now()
    })
    this.watch(t)
    await p.agents
      .ref(t.id)
      .send(message, { sourceAgentId: from, activeTurnBehavior: 'queue', messageId: input })
  }
  async delegate(ctx: AgentToolContext, job: Delegation) {
    const p = ctx.paseo,
      id = ctx.agent.id,
      f = this.flow
    const r = f.repo(job.repo)
    const ws = (await p.workspaces.list()).entries.find((w) => w.workspaceDirectory === r.path)
    ensure(!ws?.archivingAt, 'Workspace is being archived')
    let workspace = ws?.id
    if (!workspace) {
      const { g, t } = f.validateDelegation(f.store.read(), id, job)
      ensure(
        g.autonomous && t.role === 'supervisor' && realpathSync(r.path) === r.path,
        'No open workspace for ' + r.name,
      )
      workspace = (await p.workspaces.open(r.path)).id
      ensure((await this.place(p, workspace)).name === r.name, 'Unexpected checkout')
    }
    const { g } = assignment(f.store.read(), id)
    const old = g.tasks.findLast((x) => x.parent === id && x.repo === job.repo && x.role === job.role)
    const stale =
      old?.staleAssignment &&
      old.state === 'blocked' &&
      !old.write &&
      !job.write &&
      !old.replaces &&
      (job.role === 'tester' || job.role === 'reviewer')
        ? old
        : undefined
    if (stale) {
      const health = await this.health(p, stale)
      ensure(
        health.status === 'idle' && !health.running && !health.queued && !health.held,
        'Old assignment still active; do not duplicate',
      )
    }
    const child = f.store.change((d) => {
      if (stale) {
        const { g: current, t } = assignment(d, stale.id)
        f.ensureIdle(d, current)
        ensure(
          current.id === g.id &&
            t.state === 'blocked' &&
            t.staleAssignment &&
            !t.write &&
            t.updated === stale.updated &&
            current.tasks.every((x) => x.replaces !== t.id),
          'Stale assignment already handled',
        )
        t.state = 'revoked'
      }
      const next = f.reserve(d, id, job, workspace)
      if (stale) next.replaces = stale.id
      return next
    })
    try {
      await this.create(p, child)
      const { g } = assignment(f.store.read(), child.id)
      await this.send(
        p,
        child,
        id,
        `Flow assignment: ${child.outcome}\nGoal: ${g.request}\nInspect flow_status, then act within your scope.`,
      )
      return { agent: child.id, state: assignment(f.store.read(), child.id).t.state }
    } catch (e) {
      f.store.change((d) => {
        const t = assignment(d, child.id).t
        if (['creating', 'queued'].includes(t.state)) {
          t.state = 'blocked'
          t.report = 'Unconfirmed delivery; inspect agent and queue before recovery.'
        }
      })
      throw e
    }
  }
  async notify(p: PaseoApi, t: Task) {
    if (!t.parent) return
    const g = this.flow.store.read().goals.find((g) => !g.closed && g.tasks.some((x) => x.id === t.id))
    const parent = g?.tasks.find((x) => x.id === t.parent)
    if (!g || !parent || g.paused || ['blocked', 'revoked', 'reported'].includes(parent.state)) return
    const mark = (warning?: string) =>
      this.flow.store.change((d) => {
        const task = d.goals.find((x) => x.id === g.id)?.tasks.find((x) => x.id === t.id)
        if (task) task.notice = warning
      })
    try {
      await this.send(
        p,
        parent,
        t.id,
        `Flow: ${t.role} · ${t.repo} · ${t.state}. Read flow_status for the handback. Verify evidence; do not acknowledge the child.`,
      )
      mark()
    } catch {
      mark('Không xác nhận được thông báo. Kiểm tra phiên cha, không gửi lặp.')
      await this.alert(parent, 'Chưa xác nhận nhận bàn giao. Kiểm tra bảng Flow và hàng đợi.')
    }
  }
  async identify(ctx: AgentToolContext) {
    const t = lookup(this.flow.store.read(), ctx.agent.id)
    ensure(t && ctx.agent.workspaceId === t.workspace && ctx.agent.provider === 'pi', 'Not managed')
    await this.verify(ctx.paseo, t)
    return t
  }
  async health(p: PaseoApi, task: Task) {
    const a = await this.verify(p, task)
    const queue = await p.agents.ref(task.id).queue.list({ timeout: 3000 })
    return {
      status: a.status,
      queued: queue.items.length,
      held: queue.items.some((item) => item.held),
      model: a.model,
      usage: a.lastUsage,
      archived: a.archivedAt,
      running: !!a.activeTurn || !!a.backgroundWork?.count,
    }
  }
}
