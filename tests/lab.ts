import { PNG } from 'pngjs'
import { createServer } from 'node:http'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  realpathSync,
} from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { profiles } from '../plugin/server/profiles.ts'
import { hash } from '../plugin/server/repo.ts'
import { DaemonClient, type WebSocketLike } from '@getpaseo/client/internal/daemon-client'
import { createPaseoApi } from '@getpaseo/client'
import { models, type Board } from '../plugin/shared/model.ts'

const base = realpathSync(mkdtempSync(tmpdir() + '/flow-lab-')),
  home = base + '/paseo',
  pi = base + '/pi',
  repo = base + '/checkout'
const write = (path: string, obj: unknown) => writeFileSync(path, JSON.stringify(obj))
mkdirSync(home + '/paseo-flow', { recursive: true })
mkdirSync(pi)
mkdirSync(repo + '/src', { recursive: true })
const git = (...a: string[]) =>
  execFileSync('git', a, { cwd: repo, env: { PATH: process.env.PATH, HOME: base } })
git('init', '-q')
writeFileSync(repo + '/src/template', 'A')
git('add', '.')
git('-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', 'commit', '-qm', 'fixture')
const png = PNG.sync.write(new PNG({ width: 16, height: 16 })).toString('base64')
const imageCheck = `const fs=require('fs'),d=process.env.FLOW_OUTPUT; fs.writeFileSync(d+'/actual.png',Buffer.from('${png}','base64'));fs.writeFileSync(d+'/report.json',JSON.stringify({summary:'Captured',pictures:[{type:'actual',file:'actual.png',label:'Mobile'}],visual:{match:false,key:'a'.repeat(64),previous:null}}));console.log('CAPTURED')`
const supervisor = base + '/owner'
mkdirSync(supervisor)
execFileSync('git', ['clone', '-q', repo, supervisor], { env: { PATH: process.env.PATH, HOME: base } })
write(home + '/paseo-flow/repos.json', [
  {
    name: 'owner',
    path: supervisor,
    autonomous: true,
    checks: [
      {
        name: 'original',
        kind: 'journey',
        argv: [
          process.execPath,
          '-e',
          `if(require('fs').readFileSync('src/template','utf8')==='A')console.log('ORIGINAL')`,
        ],
        marker: 'ORIGINAL',
      },
    ],
  },
  {
    name: 'lab',
    autonomous: true,
    path: repo,
    writable: ['src'],
    checks: [
      {
        name: 'mobile',
        kind: 'check',
        argv: [process.execPath, '-e', imageCheck],
        marker: 'CAPTURED',
        report: 'visual',
      },
      {
        name: 'saved',
        kind: 'journey',
        argv: [
          process.execPath,
          '-e',
          `if(require('fs').readFileSync('src/template','utf8')==='B')console.log('SAVED')`,
        ],
        marker: 'SAVED',
      },
    ],
  },
])
const plan: Record<string, [string, object][]> = {
  'claude-opus-5-5': [
    [
      'flow_goal',
      {
        request: 'Change A to B',
        repos: ['lab'],
        changes: true,
        risk: 'normal',
        criteria: [{ kind: 'journey', proof: 'lab/saved', outcome: 'B persisted' }],
      },
    ],
    ['flow_delegate', { repo: 'lab', role: 'engineer', outcome: 'Change A to B and check', write: true }],
    ['', {}],
    ['flow_status', {}],
    ['flow_finish', { status: 'done', report: 'B verified' }],
    ['', {}],
  ],
  'deepseek-v4.1-flash:1214': [
    ['flow_edit', { path: 'src/template', before: 'A', after: 'B' }],
    ['flow_check', { name: 'saved', criterion: 1 }],
    ['flow_finish', { status: 'done', report: 'Test passed' }],
    ['', {}],
  ],
}
let sawImage = false
let failure = ''
const model = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  const q = JSON.parse(body),
    names = q.tools?.map((t: { function: { name: string } }) => t.function.name) ?? []
  if (JSON.stringify(q.messages).includes('data:image/png;base64,')) sawImage = true
  const role = q.messages[0].content.match(/Paseo Flow · (\w+)/)?.[1]
  const [name, args] = plan[role || '']?.shift() ?? plan[q.model]?.shift() ?? ['', {}]
  const last = q.messages.at(-1)
  if (name === 'flow_image') {
    const result = JSON.parse(typeof last.content === 'string' ? last.content : last.content[0].text)
    Object.assign(args, { bundle: result.receipt.report.id, file: result.receipt.report.pictures[0].file })
  }
  if (
    last.role === 'tool' &&
    /error|denied|unavailable|mismatch|not managed|invalid|wrong seat|forbidden/i.test(
      JSON.stringify(last.content),
    )
  )
    failure = JSON.stringify(last.content).slice(-800)
  if (
    names.some((n: string) => !['read', 'find', 'ls', 'grep'].includes(n) && !n.startsWith('flow_')) ||
    (name && !names.includes(name))
  )
    failure = 'Wrong tools ' + names
  console.log(role, q.model, name || 'end', failure)
  const delta = name
    ? {
        tool_calls: [
          {
            index: 0,
            id: 'call_' + randomUUID(),
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      }
    : { content: 'OK' }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const [d, finish] of [
    [{ role: 'assistant', ...delta }, null],
    [{}, name ? 'tool_calls' : 'stop'],
  ])
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'chatcmpl-lab',
          object: 'chat.completion.chunk',
          created: 1,
          model: q.model,
          choices: [{ index: 0, delta: d, finish_reason: finish }],
        }) +
        '\n\n',
    )
  res.end('data: [DONE]\n\n')
})
async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return (server.address() as { port: number }).port
}
const port = await listen(model),
  reserve = createServer(),
  local = await listen(reserve)
reserve.close()
const provider = (prefix: string) => ({
  api: 'openai-completions',
  apiKey: 'lab-only',
  baseUrl: `http://127.0.0.1:${port}/v1`,
  models: [...new Set(Object.values(models))]
    .filter((v) => v.startsWith(prefix + '/'))
    .map((v) => ({ id: v.split('/')[1], reasoning: true, input: ['text', 'image'] })),
})
write(pi + '/models.json', {
  providers: { cliproxyapi: provider('cliproxyapi'), 'ollama-cloud': provider('ollama-cloud') },
})
write(home + '/config.json', {
  version: 1,
  daemon: { listen: '127.0.0.1:' + local, relay: { enabled: false }, mcp: { injectIntoAgents: true } },
  pluginsEnabled: true,
  plugins: { 'paseo-flow': { source: 'directory', path: process.cwd() + '/plugin', enabled: true } },
  agents: { providers: { pi: { enabled: true } } },
})
const daemon = spawn(
  process.execPath,
  ['node_modules/@getpaseo/cli/bin/paseo', 'daemon', 'run', '--home', home],
  {
    cwd: process.cwd(),
    detached: true,
    env: {
      HOME: base,
      PATH: process.env.PATH,
      PASEO_HOME: home,
      PI_CODING_AGENT_DIR: pi,
      PASEO_RELAY_ENABLED: 'false',
      PASEO_LISTEN: '127.0.0.1:' + local,
      PI_OFFLINE: '1',
      CI: 'true',
      npm_config_cache: process.env.HOME + '/.npm',
    },
  },
)
let log = ''
for (const stream of [daemon.stdout, daemon.stderr])
  stream.on('data', (s) => {
    log = (log + s).slice(-20000)
  })
const sock = `/tmp/paseo-${process.getuid!()}/owner-${hash(home).slice(0, 16)}.sock`
const client = new DaemonClient({
  url: `ws://127.0.0.1:${local}/ws`,
  clientId: randomUUID(),
  clientType: 'cli',
  webSocketFactory: () => new WebSocket(`ws+unix://${sock}:/ws`) as unknown as WebSocketLike,
  reconnect: { enabled: false },
  connectTimeoutMs: 8000,
})
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (failure) throw Error(failure)
    if (daemon.exitCode !== null) throw Error('daemon stopped')
    if (await check()) return
    await sleep(200)
  }
  throw Error('lab timeout')
}
try {
  await until(async () => existsSync(sock) && log.includes('flow-panel'))
  await client.connect()
  const api = createPaseoApi(client)
  const ws = await api.workspaces.open(repo)
  const rpc = (action: string, params: object = {}) =>
    client.invokePluginRpc('paseo-flow', 'flow-panel', { workspace: ws.id, action, ...params }) as Promise<{
      board: Board
      agent: string
    }>
  await rpc('board')
  console.log('Board ready')
  await api.providers.waitForReady({ cwd: repo })
  const personal = { id: 'personal', name: 'My Pi', provider: 'pi', notes: 'Keep me' }
  await api.config.patch({ agentProfiles: [personal] })
  const configure = (cmd: string) =>
    execFileSync(process.execPath, ['bin/flow.ts', cmd, '--home', home, '--write'], {
      timeout: 25000,
      encoding: 'utf8',
    })
  configure('profiles')
  configure('profiles')
  const all = (await api.config.get()).config.agentProfiles!
  assert.deepEqual([...all], [personal, ...profiles])
  const entries = all.slice(1)
  const launch = async (workspace: string, index: number, prompt: string) => {
    const { provider, model, thinkingOptionId, systemPrompt } = entries[index]
    const { id } = await api.workspaces
      .ref(workspace)
      .agents.create({ config: { provider: provider + '/' + model, thinkingOptionId, systemPrompt }, prompt })
    return { agent: id }
  }
  const normal = await api.workspaces.ref(ws.id).agents.create({
    config: { provider: 'pi/' + models.lead, thinkingOptionId: 'high' },
    title: 'Flow · Lead',
  })
  assert.ok(!(await api.agents.ref(normal.id).refresh())?.agent.metadata?.['flow.role'])
  assert.ok(!(await rpc('board')).board.sessions.length)
  await assert.rejects(
    api.workspaces.ref(ws.id).agents.create({
      config: {
        provider: 'pi/' + models.scout,
        thinkingOptionId: 'high',
        systemPrompt: entries[0].systemPrompt,
      },
    }),
  )
  const empty = await launch(ws.id, 0, '')
  assert.ok((await rpc('board')).board.sessions.some((s) => s.id === empty.agent))
  await api.agents.ref(empty.agent).archive()
  await until(async () => !(await rpc('board')).board.sessions.some((s) => s.id === empty.agent))
  const root = await launch(ws.id, 0, 'Change A to B')
  console.log('Native Lead ready; unrelated Pi untouched, mismatched model refused')
  await until(async () => !!(await rpc('board')).board.goals[0]?.closed)
  const result = (await rpc('board')).board.goals[0]
  assert.equal(result.source?.text, 'Change A to B')
  assert.ok(result.tasks[0].turns >= 1)
  assert.equal(result.evidence.length, 1)
  assert.equal(result.evidence[0].pass, true)
  assert.equal(result.tasks.length, 2)
  assert.equal(result.stale, false)
  assert.equal(readFileSync(repo + '/src/template', 'utf8'), 'B')
  console.log('PASS: unattended native Flow -> engineer -> check -> one handback -> acceptance')
  await api.agents.ref(root.agent).waitForFinish(5000)
  assert.ok(!(await api.workspaces.list()).entries.some((w) => w.workspaceDirectory === supervisor))
  const end: [string, object] = ['', {}],
    done: [string, object] = ['flow_finish', { status: 'done', report: 'checked A' }]
  const delegate = (role: string): [string, object] => [
    'flow_delegate',
    { repo: 'owner', role, outcome: 'Verify original template', write: false },
  ]
  plan.supervisor = [
    [
      'flow_goal',
      {
        request: 'Check template',
        repos: ['owner'],
        changes: false,
        risk: 'critical',
        criteria: [{ kind: 'journey', proof: 'owner/original', outcome: 'A persisted' }],
      },
    ],
    delegate('lead'),
    end,
    done,
    end,
  ]
  plan.lead = [delegate('scout'), end, delegate('tester'), end, delegate('reviewer'), end, done, end]
  plan.scout = [['read', { path: 'src/template' }], done, end]
  plan.tester = [['flow_check', { name: 'original', criterion: 1 }], done, end]
  plan.reviewer = [['flow_diff', {}], done, end]
  const owner = await launch(ws.id, 1, 'Check template')
  const supervised = async () => (await rpc('board')).board.goals.find((g) => g.root === owner.agent)
  await until(async () => !!(await supervised())?.closed)
  const cross = (await supervised())!
  assert.deepEqual(
    cross.tasks.map((t) => t.role),
    ['supervisor', 'lead', 'scout', 'tester', 'reviewer'],
  )
  assert.equal(cross.evidence.length, 2)
  const other = (await api.workspaces.list()).entries.find((w) => w.workspaceDirectory === supervisor)!
  assert.ok(cross.tasks.slice(1).every((t) => t.workspace === other.id))
  assert.equal(failure, '')
  console.log('PASS: Supervisor -> auto-open scoped workspace -> Lead -> Scout, Test Engineer, Reviewer')
  await api.agents.ref(owner.agent).waitForFinish(5000)
  const historic = (await supervised())!
  assert.equal(historic.tasks.find((t) => t.role === 'scout')?.turns, 1)
  const newLead = await rpc('lead')
  plan.lead = [
    [
      'flow_goal',
      {
        request: 'Check by hand',
        repos: ['lab'],
        changes: false,
        risk: 'normal',
        criteria: [{ kind: 'manual', proof: 'human', outcome: 'B visible' }],
      },
    ],
    end,
  ]
  await client.sendMessage(newLead.agent, 'Check by hand')
  await until(async () => (await rpc('board')).board.goals[0].root === newLead.agent)
  await api.agents.ref(newLead.agent).waitForFinish(5000)
  const initial = (await rpc('board')).board.goals[0]
  const cmd = { goal: initial.id, candidate: initial.candidate }
  await rpc('pause', cmd)
  const replacement = await rpc('takeover', cmd)
  assert.notEqual(replacement.agent, newLead.agent)
  assert.equal(replacement.board.goals[0].tasks[1].state, 'revoked')
  plan.lead = [['flow_status', {}], done, end]
  await rpc('resume', cmd)
  await api.agents.ref(replacement.agent).waitForFinish(5000)
  const delivered = (await rpc('board')).board.goals[0]
  assert.ok(delivered.closed && delivered.reviewLater && !delivered.evidence.length)
  const reviewed = await rpc('confirm', { ...cmd, criterion: 1, note: 'Lab owner checked B' })
  assert.equal(reviewed.board.goals[0].reviewLater, false)
  console.log('PASS: pause, owner takeover, resume and manual acceptance')
  await api.agents.ref(replacement.agent).waitForFinish(5000)
  const visual = await rpc('lead')
  plan.lead = [
    [
      'flow_goal',
      {
        request: 'Visual regression',
        repos: ['lab'],
        changes: false,
        risk: 'normal',
        criteria: [{ kind: 'check', proof: 'lab/mobile', outcome: 'Layout' }],
      },
    ],
    ['flow_delegate', { repo: 'lab', role: 'tester', outcome: 'Inspect layout', write: false }],
    end,
    done,
    end,
  ]
  plan.tester = [['flow_check', { name: 'mobile', criterion: 1 }], ['flow_image', {}], done, end]
  await client.sendMessage(visual.agent, 'Check layout')
  await until(async () => !!(await rpc('board')).board.goals.find((g) => g.root === visual.agent)?.closed)
  await api.agents.ref(visual.agent).waitForFinish(5000)
  const vg = (await rpc('board')).board.goals.find((g) => g.root === visual.agent)!,
    receipt = vg.evidence[0],
    bundle = receipt.report!.id
  assert.ok(vg.reviewLater && receipt.pending && !receipt.pass && vg.gaps.length)
  assert.ok(!existsSync(home + '/paseo-flow/evidence/' + receipt.report!.visual!.key + '.json'))
  const image = { workspace: ws.id, goal: vg.id, bundle, file: 'actual.png' }
  assert.equal(await client.invokePluginRpc('paseo-flow', 'flow-image', image), png)
  await assert.rejects(client.invokePluginRpc('paseo-flow', 'flow-image', { ...image, workspace: other.id }))
  assert.ok(sawImage, 'Pi did not deliver an image to the model')
  const approved = await rpc('baseline', {
    goal: vg.id,
    candidate: vg.candidate,
    bundle,
    note: 'Reviewed later in lab',
  })
  const final = approved.board.goals.find((g) => g.id === vg.id)!
  assert.ok(!final.reviewLater && final.evidence[0].pass && !final.gaps.length)
  console.log(
    'PASS: Tester inspected image and returned without approval; later review accepted only the exact capture',
  )
  configure('unprofile')
  assert.deepEqual((await api.config.get()).config.agentProfiles, [personal])
  console.log(
    'PASS: native profiles, no duplicates, normal Pi unchanged, archive and uninstall preserve other profiles',
  )
  await api.dispose()
} catch (e) {
  console.error(
    log
      .split('\n')
      .filter((l) => /error|failed|warn|plugin/i.test(l))
      .slice(-10)
      .join('\n')
      .slice(-2000) || log.slice(-1600),
  )
  if (existsSync(home + '/paseo-flow/state.json'))
    console.error(readFileSync(home + '/paseo-flow/state.json', 'utf8').slice(-1700))
  throw e
} finally {
  client.close()
  model.close()
  model.closeAllConnections()
  if (daemon.pid) {
    try {
      process.kill(-daemon.pid, 'SIGTERM')
    } catch {}
    await sleep(350)
    try {
      process.kill(-daemon.pid, 'SIGKILL')
    } catch {}
  }
  rmSync(base, { force: true, recursive: true })
}
