import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { Flow, assignment } from '../plugin/server/flow.ts'
import { Store, loadRepos } from '../plugin/server/repo.ts'
import { Host } from '../plugin/server/host.ts'
import { dispatch } from '../plugin/server/panel.ts'
import { type PaseoApi } from '@getpaseo/client'
import type { Session, GoalInput, Delegation } from '../plugin/shared/model.ts'

const signal = new AbortController().signal
function setup(t: TestContext, critical = false) {
  const base = realpathSync(mkdtempSync(tmpdir() + '/test-flow-')),
    dir = base + '/state',
    path = base + '/repo'
  t.after(() => rmSync(base, { recursive: true, force: true }))
  mkdirSync(dir)
  mkdirSync(path + '/src', { recursive: true })
  const git = (...a: string[]) =>
    execFileSync('git', a, { cwd: path, env: { PATH: process.env.PATH, HOME: base } })
  git('init', '-q')
  writeFileSync(path + '/src/profile', 'A')
  writeFileSync(path + '/.gitignore', 'cache\n')
  git('add', '.')
  git('-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', 'commit', '-qm', 'base')
  const check = (name: string, script: string, kind = 'journey') => ({
    name,
    kind,
    argv: [process.execPath, '-e', script],
    marker: 'FOUND B',
  })
  writeFileSync(
    dir + '/repos.json',
    JSON.stringify([
      {
        name: 'web',
        path,
        critical,
        writable: ['src'],
        checks: [
          check(
            'reload',
            `const s=require('fs').readFileSync('src/profile','utf8'); console.log(s==='B'?'FOUND B':'A')`,
          ),
          check('lint', `console.log('FOUND B')`, 'check'),
          check('other', `console.log('FOUND B')`),
          check('error', `console.log('FOUND B'); process.exitCode=1`),
          check('racy', `require('fs').writeFileSync('src/profile','B');console.log('FOUND B')`),
        ],
      },
    ]),
  )
  const flow = new Flow(loadRepos(dir), new Store(dir))
  const s: Session = { role: 'lead', id: 'owner', repo: 'web', workspace: 'ws' }
  flow.store.change((d) => d.sessions.push(s))
  const open = (proof = 'web/reload', session = s) => {
    const input: GoalInput = {
      request: 'Remember B',
      changes: true,
      risk: 'normal',
      repos: ['web'],
      criteria: [{ kind: proof === 'human' ? 'manual' : 'journey', outcome: 'must persist', proof }],
    }
    return flow.open(session, input)
  }
  const approve = () => flow.store.change((d) => flow.approve(d, d.goals[0]))
  const delegate = (role: Delegation['role'], write = false, id = s.id) =>
    flow.store.change((d) => {
      const child = flow.reserve(d, id, { repo: 'web', role, write, outcome: 'B' }, 'ws')
      child.state = 'active'
      return child.id
    })
  const host = new Host(flow)
  const p = {
    workspaces: { ref: () => ({ refresh: async () => ({ id: 'ws', workspaceDirectory: path }) }) },
  } as unknown as PaseoApi
  return { flow, dir, path, open, approve, delegate, s, git, host, p }
}
test('real checks: neither missing marker, wrong kind nor wrong journey proves the goal', async (t) => {
  const { flow: f, open, approve, s } = setup(t)
  open()
  assert.throws(() => f.edit(s.id, 'src/profile', 'A', 'B'))
  approve()
  await assert.rejects(f.check(s.id, 'lint', 1, signal))
  await assert.rejects(f.check(s.id, 'other', 1, signal))
  const missing = await f.check(s.id, 'reload', 1, signal)
  assert.equal(missing.receipt.exit, 0)
  assert.equal(missing.receipt.pass, false)
  assert.throws(() => f.finish(s.id, 'done', 'looks good'))
  f.edit(s.id, 'src/profile', 'A', 'B')
  assert.ok((await f.check(s.id, 'reload', 1, signal)).receipt.pass)
  f.finish(s.id, 'done', 'reopened')
  assert.ok(f.store.read().goals[0].closed)
})
test('a nonzero run with a success marker fails, a source-changing run never issues a receipt', async (t) => {
  const { flow: f, open, approve, s } = setup(t)
  open('web/error')
  approve()
  assert.equal((await f.check(s.id, 'error', 1, signal)).receipt.pass, false)
  const x = setup(t)
  x.open('web/racy')
  x.approve()
  const check = x.flow.check(s.id, 'racy', 1, signal)
  assert.throws(() => x.flow.edit(s.id, 'src/profile', 'A', 'Z'))
  await assert.rejects(check)
  assert.equal(x.flow.store.read().goals[0].evidence.length, 0)
})
test('critical: separate tester and reviewer; rejection, stale review, and missing proof block closure', async (t) => {
  const { flow: f, open, approve, s, delegate } = setup(t, true)
  open()
  approve()
  f.edit(s.id, 'src/profile', 'A', 'B')
  await f.check(s.id, 'reload', 1, signal)
  assert.throws(() => f.finish(s.id, 'done', 'self'))
  const tester = delegate('tester')
  assert.throws(() => f.finish(tester, 'done', 'not run'))
  await f.check(tester, 'reload', 1, signal)
  f.finish(tester, 'done', 'ok')
  const first = delegate('reviewer')
  assert.throws(() => f.edit(first, 'src/profile', 'B', 'A'))
  f.finish(first, 'changes', 'regression')
  assert.throws(() => f.finish(s.id, 'done', 'no'))
  const second = delegate('reviewer')
  f.finish(second, 'done', 'reviewed')
  const g = f.store.read().goals[0]
  assert.deepEqual(f.view(g).gaps, [])
  f.edit(s.id, 'src/profile', 'B', 'A')
  assert.throws(() => f.finish(s.id, 'done', 'stale'))
})
test('only one writer; no upward, duplicate, or read-only delegation; restart retains grants and proof', async (t) => {
  const { flow: f, open, approve, s, delegate, dir, path, git } = setup(t)
  open()
  approve()
  const writer = delegate('engineer', true)
  assert.throws(() => delegate('engineer', true))
  assert.throws(() => delegate('lead', true, writer))
  assert.throws(() => delegate('scout', true))
  assert.throws(() => f.edit(s.id, 'src/profile', 'A', 'B'))
  assert.throws(() => f.edit(writer, '../state/state.json', 'x', 'y'))
  symlinkSync(dir, path + '/src/redirect')
  assert.throws(() => f.edit(writer, 'src/redirect/x', '', 'oops'))
  f.edit(writer, 'src/profile', 'A', 'B')
  await f.check(writer, 'reload', 1, signal)
  f.finish(writer, 'done', 'B')
  assert.throws(() => f.edit(writer, 'src/profile', 'B', 'A'))
  const restarted = new Flow(loadRepos(dir), new Store(dir))
  const g = restarted.store.read().goals[0]
  assert.deepEqual(restarted.view(g).gaps, [])
  writeFileSync(path + '/src/new', 'x')
  assert.throws(() => restarted.finish(s.id, 'done', 'stale untracked'))
  git('add', 'src/new')
  assert.throws(() => restarted.finish(s.id, 'done', 'stale staged'))
  assert.equal(readFileSync(path + '/src/profile', 'utf8'), 'B')
})
test('panel cannot approve a different snapshot; pause and cancel revoke edit and stale manual confirmations', async (t) => {
  const { flow: f, open, s, host, p, path } = setup(t)
  const g = open('human')
  const cmd = { workspace: 'ws', goal: g.id, candidate: f.candidate(g) }
  await assert.rejects(dispatch(host, p, { ...cmd, action: 'approve', candidate: 'wrong' }))
  await assert.rejects(dispatch(host, p, { ...cmd, action: 'approve' }), /Decision saved/)
  f.edit(s.id, 'src/profile', 'A', 'B')
  await assert.rejects(dispatch(host, p, { ...cmd, action: 'confirm', criterion: 1, note: 'I saw B' }))
  await dispatch(host, p, { ...cmd, action: 'pause' })
  assert.throws(() => f.edit(s.id, 'src/profile', 'B', 'A'))
  await dispatch(host, p, { ...cmd, action: 'cancel' })
  assert.throws(() => assignment(f.store.read(), s.id))
  assert.equal(readFileSync(path + '/src/profile', 'utf8'), 'B')
})
test('one-way notification, no sessionMode, no retry if host cannot confirm delivery', async (t) => {
  const { flow: f, open, approve, delegate, host } = setup(t)
  open()
  approve()
  const scout = delegate('scout')
  const report = f.finish(scout, 'done', 'read')
  const calls: object[] = []
  const p = {
    agents: {
      ref: (id: string) => ({
        refresh: async () => ({
          agent: {
            id,
            workspaceId: 'ws',
            provider: 'pi',
            cwd: f.repo('web').path,
            metadata: { 'flow.role': 'lead' },
            model: 'cliproxyapi/claude-opus-5-5',
            thinkingOptionId: 'high',
          },
        }),
        send: async (_msg: string, opts: object) => {
          calls.push(opts)
          throw Error('lost ACK')
        },
      }),
    },
  } as unknown as PaseoApi
  await host.notify(p, report)
  assert.equal(calls.length, 1)
  assert.deepEqual(Object.keys(calls[0]).sort(), ['activeTurnBehavior', 'messageId', 'sourceAgentId'])
  assert.ok(assignment(f.store.read(), scout).t.notice)
  assert.throws(() => f.finish(scout, 'done', 'again'))
})

test('pre-existing user changes remain protected even in an approved path', (t) => {
  const { path, flow, open, approve, s } = setup(t)
  writeFileSync(path + '/src/profile', 'user work')
  open()
  approve()
  assert.throws(() => flow.edit(s.id, 'src/profile', 'user work', 'B'))
  assert.throws(() => flow.edit(s.id, 'src/cache', '', 'ignored'))
  assert.equal(readFileSync(path + '/src/profile', 'utf8'), 'user work')
})
test('model drift cannot start a new send', async (t) => {
  const { host, s, path } = setup(t)
  const p = {
    agents: {
      ref: () => ({
        refresh: async () => ({
          agent: {
            id: s.id,
            workspaceId: 'ws',
            provider: 'pi',
            cwd: path,
            metadata: { 'flow.role': 'lead' },
            model: 'cliproxyapi/claude-opus-5-5',
            thinkingOptionId: 'high',
            runtimeInfo: { thinkingOptionId: 'medium' },
          },
        }),
      }),
    },
  } as unknown as PaseoApi
  await assert.rejects(host.verify(p, s))
})
test('cost includes failed trials and incomplete measurement is never zero', async () => {
  const { compare } = await import('../bin/compare.ts')
  const ok = {
    setup: 'flow',
    task: 'profile',
    run: 1,
    accepted: true,
    falseDone: false,
    violation: false,
    regression: false,
    reminders: 0,
    durationMs: 500,
    usd: 3,
    tokens: null,
  }
  const bad = { ...ok, run: 2, falseDone: true, usd: 2 }
  const [a, b] = compare([ok, bad, { ...ok, setup: 'baseline' }, { ...bad, setup: 'baseline', usd: null }])
  assert.equal(a.usdPerAccepted, 5)
  assert.equal(a.accepted, 1)
  assert.equal(b.usdPerAccepted, null)
  assert.throws(() => compare([ok, bad, { ...ok, setup: 'baseline' }]))
})

test('the same failing check cannot loop and a competing goal cannot take an approved checkout', async (t) => {
  const { flow: f, open, approve, s, host, p } = setup(t)
  open()
  approve()
  for (let i = 0; i < 3; i++) assert.equal((await f.check(s.id, 'reload', 1, signal)).receipt.pass, false)
  await assert.rejects(f.check(s.id, 'reload', 1, signal))
  const other = { ...s, id: 'other' }
  f.store.change((d) => d.sessions.push(other))
  const g = open('web/reload', other)
  await assert.rejects(
    dispatch(host, p, { workspace: 'ws', goal: g.id, action: 'approve', candidate: f.candidate(g) }),
  )
  assert.equal(f.store.read().goals[0].approved, false)
})

test('pause suppresses in-flight evidence for this goal', async (t) => {
  const { flow: f, open, approve, s, host, p } = setup(t)
  const g = open()
  approve()
  const run = f.check(s.id, 'reload', 1, signal)
  const refused = assert.rejects(run)
  await dispatch(host, p, { workspace: 'ws', goal: g.id, action: 'pause' })
  await refused
  assert.equal(f.store.read().goals[0].evidence.length, 0)
})

test('blocked child allows escalation but never successful acceptance', (t) => {
  const { flow, open, approve, s, delegate } = setup(t)
  open()
  approve()
  const child = delegate('tester')
  flow.finish(child, 'blocked', 'no model')
  assert.throws(() => flow.finish(s.id, 'done', 'ok'))
  assert.equal(flow.finish(s.id, 'blocked', 'tester unavailable').state, 'blocked')
  assert.ok(!flow.store.read().goals[0].closed)
})

test('autonomous grants preserve dirty files, exclude competing writers and never waive test failures', async (t) => {
  const { flow, open, s, path, host, p } = setup(t)
  flow.repo('web').autonomous = true
  writeFileSync(path + '/src/mine', 'local')
  const g = open()
  assert.ok(g.approved)
  assert.throws(() => flow.edit(s.id, 'src/mine', 'local', 'changed'))
  const other = { ...s, id: 'other' }
  flow.store.change((d) => d.sessions.push(other))
  assert.throws(() => open('web/reload', other))
  await flow.check(s.id, 'reload', 1, signal)
  assert.throws(() => flow.finish(s.id, 'done', 'test failed'))
  flow.edit(s.id, 'src/profile', 'A', 'B')
  await flow.check(s.id, 'reload', 1, signal)
  flow.finish(s.id, 'done', 'verified')
  assert.equal(flow.store.read().goals[0].reviewLater, false)
  const second = open('human', other)
  const cmd = {
    workspace: 'ws',
    goal: second.id,
    action: 'confirm' as const,
    criterion: 1,
    note: 'checked',
    candidate: flow.candidate(second),
  }
  flow.finish(other.id, 'done', 'manual step not observed')
  assert.ok(flow.store.read().goals[0].reviewLater)
  writeFileSync(path + '/src/profile', 'C')
  await assert.rejects(dispatch(host, p, cmd))
  await assert.rejects(dispatch(host, p, { ...cmd, candidate: flow.candidate(second) }))
  assert.ok(flow.store.read().goals[0].reviewLater)
})
test('even in autonomous repos an explicit per-check approval stays mandatory', async (t) => {
  const { flow, open, s } = setup(t)
  flow.repo('web').autonomous = true
  flow.repo('web').checks[0].approval = true
  assert.ok(!open().approved)
  await assert.rejects(flow.check(s.id, 'reload', 1, signal))
})
