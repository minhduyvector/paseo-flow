import { isAbsolute, join } from 'node:path'
import { existsSync, realpathSync } from 'node:fs'
import type { PluginServerContext } from '@getpaseo/plugin/server'
import { models, thinking, type Session } from './shared/model.ts'
import { picture } from './server/evidence.ts'
import { panel, imageRpc } from './shared/rpc.ts'
import { Host, lookup } from './server/host.ts'
import { Flow } from './server/flow.ts'
import { Store, loadRepos, requireThat as ensure } from './server/repo.ts'
import { profiles, profilePrefix } from './server/profiles.ts'
import { installGuard, providerExtensions, wrap, prompt } from './server/pi.ts'
import { tools } from './server/tools.ts'
import { dispatch } from './server/panel.ts'

export default function contribute(server: PluginServerContext) {
  const home = process.env.PASEO_HOME
  const dir = home && isAbsolute(home) ? join(realpathSync(home), 'paseo-flow') : undefined
  let host: Host | undefined
  function runtime() {
    ensure(
      dir && existsSync(join(dir, 'repos.json')),
      'Configure PASEO_HOME/paseo-flow/repos.json, then reload Flow',
    )
    return (host ??= new Host(new Flow(loadRepos(dir), new Store(dir)), server.notifications))
  }
  server.handle(panel, (cmd, { paseo }) => dispatch(runtime(), paseo, cmd))
  server.handle(imageRpc, async (input, { paseo }) => {
    const h = runtime()
    await h.place(paseo, input.workspace)
    const store = h.flow.store
    const g = store
      .read()
      .goals.find((g) => g.id === input.goal && g.tasks.some((t) => t.workspace === input.workspace))
    ensure(g, 'Goal outside workspace')
    return picture(store, g, input.bundle, input.file).toString('base64')
  })
  const off = [
    server.addHook('agent.create.before', async ({ request }) => {
      const { config, metadata, workspaceId } = request
      const marker = config.systemPrompt?.trim()
      const profile = profiles.find((p) => p.systemPrompt === marker)
      ensure(
        !metadata?.['flow.profile'] && (!marker?.startsWith(profilePrefix) || profile),
        'Invalid Flow profile',
      )
      const role = profile?.id.slice('paseo-flow-'.length) ?? metadata?.['flow.role']
      if (!role) return
      ensure(
        typeof role === 'string' &&
          Object.hasOwn(models, role) &&
          config.provider === 'pi' &&
          config.model === models[role as keyof typeof models] &&
          config.thinkingOptionId === thinking(role as keyof typeof models),
        'Flow model mismatch',
      )
      if (profile) {
        ensure(
          workspaceId && !metadata?.['flow.role'] && (role === 'lead' || role === 'supervisor'),
          'Create a new Flow chat in a registered workspace',
        )
        return {
          ...request,
          config: { ...config, systemPrompt: prompt(role) },
          metadata: { ...metadata, 'flow.role': role, 'flow.profile': profile.id },
        }
      }
    }),
    server.addHook('agent.open.before', async ({ request: r }, { paseo }) => {
      if (r.purpose === 'history' || (!r.metadata['flow.role'] && !r.labels['flow.role'])) return
      const h = runtime(),
        store = h.flow.store
      const stored = lookup(store.read(), r.agentId)
      let native: Session | undefined
      if (!stored && r.metadata['flow.profile']) {
        const role = r.metadata['flow.role'],
          workspace = r.workspaceId
        ensure(
          (r.reason === 'create' || r.reason === 'resume') &&
            workspace &&
            !r.background &&
            (role === 'lead' || role === 'supervisor') &&
            r.metadata['flow.profile'] === 'paseo-flow-' + role,
          'Invalid native Flow launch',
        )
        const repo = await h.place(paseo, workspace)
        native = { id: r.agentId, workspace, repo: repo.name, role }
      }
      const t = stored ?? native
      ensure(
        t &&
          t.role === r.metadata['flow.role'] &&
          t.workspace === r.workspaceId &&
          h.flow.repo(t.repo).path === realpathSync(r.cwd) &&
          r.provider === 'pi' &&
          !r.wrap &&
          r.capabilities.tools,
        'Flow requires a registered Pi seat with native tools',
      )
      const attached = tools(h, t)
      const providers = providerExtensions(dir!, models[t.role])
      const guard = installGuard(dir!)
      if (native)
        store.change((d) => {
          ensure(!lookup(d, r.agentId), 'Flow session already exists')
          d.sessions.push(native)
        })
      return {
        ...r,
        tools: [...r.tools, ...attached],
        wrap: wrap(guard, providers),
        env: {
          ...r.env,
          ...Object.fromEntries(providers.map((path, i) => [`FLOW_PROVIDER_${i}`, path])),
          FLOW_IMAGES: join(dir!, 'evidence'),
          FLOW_MODEL: models[t.role],
          FLOW_THINKING: thinking(t.role),
          FLOW_TOOLS: ['read', 'grep', 'find', 'ls', ...attached.map((t) => t.name)].join(','),
        },
      }
    }),
    server.addHook('agent.archive.after', async ({ agent }) => {
      if (!agent.metadata['flow.profile']) return
      runtime().flow.store.change((d) => {
        if (!d.goals.some((g) => g.tasks.some((t) => t.id === agent.id)))
          d.sessions = d.sessions.filter((s) => s.id !== agent.id)
      })
    }),
    server.addHook('workspace.archive.before', async ({ workspace }) => {
      if (!dir || !existsSync(join(dir, 'state.json'))) return { warnings: [] }
      const goals = new Store(dir)
        .read()
        .goals.filter((g) => !g.closed && g.tasks.some((t) => t.workspace === workspace.id))
      return {
        warnings: goals.length
          ? [
              {
                code: 'flow-active',
                message: `Paseo Flow: ${goals.length} mục tiêu chưa nghiệm thu. Hãy kiểm tra trước khi lưu trữ.`,
              },
            ]
          : [],
      }
    }),
    server.addHook('agent.turn.before', async ({ agent }) => {
      if (!agent.metadata['flow.role']) return
      const store = runtime().flow.store
      store.change((d) => {
        const t = d.goals
          .find((g) => !g.closed && !g.paused && g.tasks.some((t) => t.id === agent.id))
          ?.tasks.find((t) => t.id === agent.id)
        if (t && !['reported', 'revoked', 'blocked'].includes(t.state)) {
          t.turns++
          t.updated = Date.now()
          if (t.state === 'queued') t.state = 'active'
        }
      })
    }),
    server.addHook('agent.turn.after', async ({ agent, outcome }, { paseo }) => {
      if (!agent.metadata['flow.role']) return
      const h = runtime(),
        store = h.flow.store
      const usage = (
        await paseo.agents
          .ref(agent.id)
          .refresh()
          .catch(() => null)
      )?.agent.lastUsage
      const alert = store.change((d) => {
        const g = d.goals.find((g) => !g.closed && g.tasks.some((t) => t.id === agent.id))
        const t = g?.tasks.find((t) => t.id === agent.id)
        if (!g || !t || g.paused || t.state === 'revoked') return
        if (usage) {
          t.tokens = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
          t.cost = usage.totalCostUsd
        }
        if (t.state === 'reported' || t.state === 'blocked') return
        if (outcome.kind !== 'completed') {
          t.state = 'blocked'
          t.failures++
          t.updated = Date.now()
          t.report =
            outcome.kind === 'failed' && /429|quota|rate.limit/i.test(outcome.error.message)
              ? 'Hết hạn mức; không tự đổi model.'
              : 'Lượt bị lỗi hoặc dừng; cần đối chiếu trước khi tiếp tục.'
          return t
        }
      })
      if (alert) {
        await h.alert(alert, alert.report!)
        await h.notify(paseo, alert)
      }
    }),
  ]
  return () => {
    host?.dispose()
    for (const remove of off) remove()
  }
}
