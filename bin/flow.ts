import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, writeFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, basename } from 'node:path'
import { parseArgs, isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { DaemonClient, type WebSocketLike } from '@getpaseo/client/internal/daemon-client'
import WebSocket from 'ws'
import { profiles } from '../plugin/server/profiles.ts'
import { roles, models, thinking } from '../plugin/shared/model.ts'
import {
  Store,
  requireThat as ensure,
  loadRepos,
  fingerprint,
  missingRequirements,
} from '../plugin/server/repo.ts'
import { Flow } from '../plugin/server/flow.ts'

const {
  values,
  positionals: [cmd, ...paths],
} = parseArgs({ allowPositionals: true, options: { home: { type: 'string' }, write: { type: 'boolean' } } })
const home = resolve(values.home ?? process.env.PASEO_HOME ?? join(homedir(), '.paseo'))
const dir = join(home, 'paseo-flow'),
  file = join(dir, 'repos.json')
const cli = (...args: string[]) =>
  JSON.parse(
    execFileSync(
      join(import.meta.dirname, '../node_modules/.bin/paseo'),
      [...args, '--home', home, '--json'],
      { encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024 },
    ),
  )
function init() {
  ensure(values.home && paths.length, 'Supply --home and name=/absolute/repo for each trusted checkout')
  const names = new Set<string>()
  const repos = paths.map((pair) => {
    const pos = pair.indexOf('='),
      name = pair.slice(0, pos)
    ensure(
      pos > 0 && /^[a-z][a-z0-9-]{0,47}$/.test(name) && !names.has(name),
      'Invalid or duplicate repo name',
    )
    names.add(name)
    const path = realpathSync(pair.slice(pos + 1))
    const known = ['vector-hub-backend', 'vector-hub-web', 'vector-hub-central'].includes(basename(path))
    const pkg = known ? JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) : null
    const checks =
      values.write && known
        ? ['typecheck', 'lint']
            .filter((k) => pkg.scripts[k])
            .map((k) => ({
              name: k,
              kind: 'check',
              argv: ['/bin/sh', '-c', `pnpm run ${k} && printf '\\nFLOW:${k}:OK\\n'`],
              marker: `FLOW:${k}:OK`,
              timeout: 180,
            }))
        : []
    const hints = ['AGENTS.md', 'PRODUCT.md', 'DESIGN.md', 'README.md'].filter((k) =>
      existsSync(join(path, k)),
    )
    if (known && basename(path) === 'vector-hub-backend')
      hints.push('No shared dist builds or real notifications. Use disposable services only.')
    if (known && basename(path) === 'vector-hub-central')
      hints.push('Hiding a button does not prove server authorization.')
    if (known && basename(path) === 'vector-hub-web')
      hints.push('Check installed Next.js docs and preserve newer profile data on save conflicts.')
    const writable = values.write && existsSync(join(path, 'src')) ? ['src'] : []
    return { name, path, writable, checks, hints }
  })
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  ensure(realpathSync(dir) === join(realpathSync(home), 'paseo-flow'), 'Unexpected state directory link')
  writeFileSync(file, JSON.stringify(repos, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  console.log('Created', file, '— review before loading the plugin. No live changes applied.')
}
function doctor() {
  const status = cli('status')
  ensure(
    status.daemonVersion === '0.22.1' && realpathSync(status.home) === realpathSync(home),
    'Expected Paseo 0.22.1 on the selected home',
  )
  console.log('Paseo', status.daemonVersion, home)
  const catalog = cli('provider', 'models', 'pi') as { id: string; thinkingOptionIds: string[] }[]
  for (const role of roles) {
    const model = catalog.find((x) => x.id === models[role])
    ensure(model?.thinkingOptionIds?.includes(thinking(role)), 'Unavailable: ' + role)
    console.log(role, models[role], thinking(role))
  }
  if (!existsSync(file)) {
    console.log('Not configured:', file)
    return
  }
  ensure(!existsSync(join(dir, 'state.json.lock')), 'State locked. Do not force unlock a running plugin.')
  for (const r of loadRepos(dir))
    console.log(
      r.name,
      fingerprint([r]).slice(0, 12),
      'write:',
      r.writable,
      'checks:',
      r.checks.map((c) => ({
        name: c.name,
        missing: missingRequirements(r, c),
        approval: !!c.approval,
        assertions: c.assertions,
        verified: false,
      })),
    )
  const store = new Store(dir)
  console.log('State revision:', store.read().revision)
}
async function configureProfiles(remove: boolean) {
  ensure(values.home, 'Choose the local daemon explicitly with --home')
  const target = cli('status')
  ensure(
    target.daemonVersion === '0.22.1' &&
      realpathSync(target.home) === realpathSync(home) &&
      target.serverId === readFileSync(join(home, 'server-id'), 'utf8').trim() &&
      target.ownerEndpoint?.startsWith('/'),
    'Unexpected local Paseo target',
  )
  if (!remove) {
    loadRepos(dir)
    const [plugin] = cli('plugin', 'ls', 'paseo-flow')
    ensure(
      plugin?.id === 'paseo-flow' &&
        plugin.status === 'running' &&
        realpathSync(plugin.path) === realpathSync(join(import.meta.dirname, '../plugin')),
      'Load this Paseo Flow plugin first',
    )
  }
  const client = new DaemonClient({
    url: `ws://${target.listen}/ws`,
    clientId: randomUUID(),
    clientType: 'cli',
    webSocketFactory: () =>
      new WebSocket(`ws+unix://${target.ownerEndpoint}:/ws`) as unknown as WebSocketLike,
    reconnect: { enabled: false },
    connectTimeoutMs: 8000,
  })
  try {
    await client.connect()
    const get = async () => (await client.getDaemonConfig()).config.agentProfiles ?? []
    const existing = await get()
    for (const p of profiles) {
      const matching = existing.filter((x) => x.id === p.id || x.name === p.name)
      ensure(
        !matching.length || (matching.length === 1 && isDeepStrictEqual(matching[0], p)),
        'Conflicting or edited profile: ' + p.name,
      )
    }
    const next = remove
      ? existing.filter((x) => !profiles.some((p) => x.id === p.id))
      : [...existing, ...profiles.filter((p) => !existing.some((x) => x.id === p.id))]
    if (isDeepStrictEqual(existing, next)) return console.log('Profiles already in requested state.')
    console.log(
      remove ? 'Remove' : 'Add',
      profiles.map((p) => p.name).join(', '),
      '· total',
      existing.length,
      '→',
      next.length,
    )
    if (!values.write) return console.log('Preview only. Use --write to apply.')
    const backup = join(dir, `profiles-${Date.now()}.json.bak`)
    writeFileSync(backup, JSON.stringify(existing, null, 2), { flag: 'wx', mode: 0o600 })
    console.log('Backup:', backup)
    ensure(isDeepStrictEqual(existing, await get()), 'Profiles changed; check again')
    await client.patchDaemonConfig({ agentProfiles: next })
    ensure(isDeepStrictEqual(next, await get()), 'Profile state differs. Inspect before retrying.')
    console.log('Verified via local Paseo API.')
  } finally {
    await client.close()
  }
}
function summary() {
  const f = new Flow(loadRepos(dir, true), new Store(dir))
  const data = f.store.read()
  const cache = new Map<string, string>()
  for (const g of data.goals) {
    const v = f.view(g, cache)
    console.log(
      JSON.stringify({
        goal: v.request,
        created: new Date(v.created),
        durationMs: (v.closed ?? Date.now()) - v.created,
        goalId: v.id,
        state: v.state,
        decisionState: v.decisionState,
        turns: v.tasks.reduce((n, t) => n + t.turns, 0),
        estimatedTokens: v.tasks.every((t) => t.tokens != null && t.turns > 0)
          ? v.tasks.reduce((n, t) => n + t.tokens!, 0)
          : null,
        estimatedUsd: v.tasks.every((t) => t.cost != null) ? v.tasks.reduce((n, t) => n + t.cost!, 0) : null,
        stale: v.stale,
        unavailable: v.unavailable,
        decisionCandidate: v.decision,
        currentCandidate: v.candidate || null,
        nextAction: v.nextAction,
        writeRepos: v.writeRepos,
        feedback: v.feedback,
        gaps: v.gaps,
        health: v.health,
        tasks: v.tasks.length,
        checks: v.evidence.filter((e) => e.check).length,
        failed: v.evidence.filter((e) => !e.pass && !e.pending).length,
        pending: v.evidence.filter(
          (e) =>
            e.pending &&
            e.candidate === v.candidate &&
            v.evidence.findLast(
              (x) =>
                x.candidate === v.candidate &&
                (x.criteria?.includes(e.criterion) ?? x.criterion === e.criterion),
            ) === e,
        ).length,
      }),
    )
  }
}
try {
  if (cmd === 'init') init()
  else if (cmd === 'doctor') doctor()
  else if (cmd === 'status') summary()
  else if (cmd === 'profiles' || cmd === 'unprofile') await configureProfiles(cmd === 'unprofile')
  else {
    console.error(
      'npm run flow -- init --home DIR [--write] web=/checkout ... | doctor [--home DIR] | status [--home DIR] | profiles/unprofile --home DIR [--write]',
    )
    process.exitCode = 1
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
}
