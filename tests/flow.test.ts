import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  existsSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { tools } from '../plugin/server/tools.ts'
import { models, thinking } from '../plugin/shared/model.ts'
import { PNG } from 'pngjs'
import { beginTurn, endTurn } from '../plugin/server/turns.ts'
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
  f.finish(second, 'done', 'reviewed', [first])
  const g = f.store.read().goals[0]
  assert.deepEqual(f.view(g).gaps, [])
  f.edit(s.id, 'src/profile', 'B', 'A')
  assert.throws(() => f.finish(s.id, 'done', 'stale'))
})
test('only one writer; no upward, duplicate, or read-only delegation; restart retains grants and proof', async (t) => {
  const { flow: f, open, approve, s, delegate, dir, path, git } = setup(t)
  symlinkSync(dir, path + '/src/redirect')
  open()
  approve()
  const writer = delegate('engineer', true)
  assert.throws(() => delegate('engineer', true))
  assert.throws(() => delegate('lead', true, writer))
  assert.throws(() => delegate('scout', true))
  assert.throws(() => f.edit(s.id, 'src/profile', 'A', 'B'))
  assert.throws(() => f.edit(writer, '../state/state.json', 'x', 'y'))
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

test('critical: lint by a tester is not independent proof; objections require explicit resolution', async (t) => {
  const { flow: f, s, approve, delegate } = setup(t, true)
  f.open(s, {
    request: 'Persist B',
    changes: true,
    repos: ['web'],
    risk: 'normal',
    criteria: [
      { kind: 'journey', outcome: 'Persist B', proof: 'web/reload' },
      { kind: 'check', outcome: 'Syntax', proof: 'web/lint' },
    ],
  })
  approve()
  f.edit(s.id, 'src/profile', 'A', 'B')
  await f.check(s.id, 'reload', 1, signal)
  const first = delegate('tester')
  await f.check(first, 'lint', 2, signal)
  assert.throws(() => f.finish(first, 'done', 'syntax'))
  await f.check(first, 'reload', 1, signal)
  f.finish(first, 'changes', 'Description lost')
  f.finish(delegate('reviewer'), 'done', 'clean')
  assert.throws(() => f.finish(s.id, 'done', 'done'))
  const second = delegate('tester')
  await f.check(second, 'reload', 1, signal)
  f.finish(second, 'done', 'B only')
  assert.throws(() => f.finish(s.id, 'done', 'still missing a resolution'))
  const final = delegate('tester')
  await f.check(final, 'reload', 1, signal)
  f.finish(final, 'done', 'Rechecked the description', [first])
  f.finish(s.id, 'done', 'verified')
  assert.equal(f.view(f.store.read().goals[0]).state, 'accepted')
})

test('returning to a previously accepted candidate never erases a newer objection by either role', async (t) => {
  const { flow: f, open, s, approve, delegate } = setup(t)
  open()
  approve()
  f.edit(s.id, 'src/profile', 'A', 'B')
  const tester = delegate('tester')
  await f.check(tester, 'reload', 1, signal)
  f.finish(tester, 'done', 'ok')
  f.finish(delegate('reviewer'), 'done', 'ok')
  f.edit(s.id, 'src/profile', 'B', 'C')
  const objections = [delegate('tester'), delegate('reviewer')]
  for (const id of objections) f.finish(id, 'changes', 'affects B too')
  f.edit(s.id, 'src/profile', 'C', 'B')
  const reviewer = delegate('reviewer')
  assert.throws(() => f.finish(reviewer, 'done', 'wrong role', [objections[0]]))
  f.finish(reviewer, 'done', 'reviewed', [objections[1]])
  assert.throws(() => f.finish(s.id, 'done', 'done'))
  const next = delegate('tester')
  await f.check(next, 'reload', 1, signal)
  f.finish(next, 'done', 'tested', [objections[0]])
  f.finish(s.id, 'done', 'ok')
})

test('static-only claims, missing source observations and out-of-policy edits are refused', (t) => {
  const { flow: f, s, approve } = setup(t)
  const input: GoalInput = {
    request: 'Persist B',
    repos: ['web'],
    changes: true,
    risk: 'normal',
    criteria: [{ kind: 'check', outcome: 'Reopen B', proof: 'web/lint' }],
  }
  assert.throws(() => f.open(s, input))
  f.repos[0].rules = [{ phrases: ['keep color'], paths: ['src/profile'], assertions: ['color.unchanged'] }]
  input.criteria = [{ kind: 'journey', outcome: 'Reopen B', proof: 'web/reload' }]
  assert.throws(() => f.open(s, input, { turnId: '1', text: 'Also keep color' }))
  f.open(s, input)
  approve()
  assert.throws(() => f.edit(s.id, 'src/profile', 'A', 'B'))
})

test('write grants are per checkout and missing historical dependencies stay local to one row', async (t) => {
  const { flow: f, s, approve, host, p } = setup(t)
  const other = setup(t)
  f.repos.push({ ...other.flow.repos[0], name: 'backend' })
  s.role = 'supervisor'
  const input: GoalInput = {
    request: 'Web only',
    repos: ['web', 'backend'],
    risk: 'normal',
    changes: true,
    criteria: [{ kind: 'journey', proof: 'web/reload', outcome: 'Reopen B' }],
  }
  assert.throws(() => f.open(s, input))
  f.open(s, { ...input, writeRepos: ['web'] })
  approve()
  const job = { role: 'lead' as const, outcome: 'Investigate', repo: 'backend', write: true }
  assert.throws(() => f.validateDelegation(f.store.read(), s.id, job))
  f.validateDelegation(f.store.read(), s.id, { ...job, write: false })
  const lead = f.store.change((d) => {
    const x = f.reserve(d, s.id, { ...job, repo: 'web' }, 'ws')
    x.state = 'active'
    return x.id
  })
  f.edit(lead, 'src/profile', 'A', 'B')
  await f.check(lead, 'reload', 1, signal)
  f.finish(lead, 'done', 'B')
  f.finish(s.id, 'done', 'ok')
  f.repos.pop()
  const { board } = await dispatch(host, p, { workspace: 'ws', action: 'board' })
  assert.equal(board.goals[0].state, 'historical')
  assert.equal(board.goals[0].decisionState, 'accepted')
  assert.ok(board.goals[0].unavailable)
  assert.ok(!board.goals[0].candidate)
})

test('continuation is explicit, rechecks every result and protects edits outside Flow', async (t) => {
  const { flow: f, s, approve, open, path } = setup(t)
  writeFileSync(path + '/src/user', 'mine')
  const first = open()
  approve()
  f.edit(s.id, 'src/profile', 'A', 'B')
  await f.check(s.id, 'reload', 1, signal)
  f.finish(s.id, 'done', 'B')
  const next = f.open(s, {
    request: 'Adjust B',
    continueFrom: first.id,
    repos: first.repos,
    changes: true,
    risk: 'normal',
    criteria: first.criteria,
  })
  assert.ok(!next.approved)
  approve()
  assert.throws(() => f.edit(s.id, 'src/user', 'mine', 'lost'))
  f.edit(s.id, 'src/profile', 'B', 'C')
  assert.throws(() => f.finish(s.id, 'done', 'reuse B'))
  writeFileSync(path + '/src/profile', 'human')
  assert.throws(() => f.edit(s.id, 'src/profile', 'human', 'D'))
  assert.equal(readFileSync(path + '/src/profile', 'utf8'), 'human')
})

test('an interrupted check cannot be replayed or grant another run without explicit decisions', async (t) => {
  const { flow: f, open, approve, host, p, s } = setup(t)
  f.repos[0].checks[0].approval = true
  const g = open()
  approve()
  f.edit(s.id, 'src/profile', 'A', 'B')
  await f.check(s.id, 'reload', 1, signal)
  await assert.rejects(f.check(s.id, 'reload', 1, signal))
  f.store.change((d) => {
    d.goals[0].interrupted = ['web/reload']
    d.goals[0].run = { id: 'unfinished', by: s.id, proof: 'web/reload', started: Date.now() }
  })
  const cmd = { goal: g.id, workspace: 'ws', candidate: f.candidate(g) }
  assert.throws(() => f.finish(s.id, 'done', 'unknown effect'))
  await dispatch(host, p, { ...cmd, action: 'pause' })
  await assert.rejects(dispatch(host, p, { ...cmd, action: 'cancel' }))
  await dispatch(host, p, { ...cmd, action: 'reconcile', task: 'unfinished', note: 'No process remaining' })
  await assert.rejects(dispatch(host, p, { ...cmd, action: 'resume' }), /Decision saved/)
  await assert.rejects(f.check(s.id, 'reload', 1, signal))
  assert.throws(() => f.finish(s.id, 'done', 'prior pass'))
  await assert.rejects(dispatch(host, p, { ...cmd, action: 'approveRun', criterion: 1 }), /Decision saved/)
  assert.ok((await f.check(s.id, 'reload', 1, signal)).receipt.pass)
})

test('one capture covers multiple criteria; accepting once or requesting changes does not publish a baseline', async (t) => {
  const { flow: f, s, host, p, dir } = setup(t)
  const png = PNG.sync.write(new PNG({ width: 2, height: 2 })).toString('base64')
  const key = 'a'.repeat(64)
  const report = {
    summary: 'Mobile',
    pictures: [{ file: 'mobile.png', label: '390', type: 'actual' }],
    visual: { match: false, key, previous: null },
  }
  f.repos[0].autonomous = true
  f.repos[0].checks.push({
    name: 'picture',
    kind: 'check',
    report: 'visual',
    timeout: 10,
    marker: 'CAPTURE',
    argv: [
      process.execPath,
      '-e',
      `
    const fs=require('fs'),dir=process.env.FLOW_OUTPUT
    fs.writeFileSync(dir+'/mobile.png',Buffer.from('${png}','base64'))
    fs.writeFileSync(dir+'/report.json',JSON.stringify(${JSON.stringify(report)}));console.log('CAPTURE')`,
    ],
  })
  for (const action of ['acceptVisual', 'requestChanges'] as const) {
    const goal = f.open(s, {
      request: 'UI',
      risk: 'normal',
      changes: false,
      repos: ['web'],
      criteria: ['Font', 'Layout'].map((outcome) => ({ outcome, kind: 'check', proof: 'web/picture' })),
    })
    const { receipt } = await f.check(s.id, 'picture', 1, signal)
    const other = await f.check(s.id, 'picture', 2, signal)
    assert.equal(other.receipt.report!.id, receipt.report!.id)
    f.finish(s.id, 'done', 'captured')
    const cmd = {
      goal: goal.id,
      workspace: 'ws',
      candidate: receipt.candidate,
      bundle: receipt.report!.id,
      note: '390px',
      action,
    }
    const { board } = await dispatch(host, p, cmd)
    assert.equal(board.goals[0].evidence.length, 1)
    assert.equal(board.goals[0].state, action === 'acceptVisual' ? 'accepted' : 'changes-requested')
    assert.ok(!existsSync(dir + '/evidence/' + key + '.json'))
    await assert.rejects(dispatch(host, p, { ...cmd, action: 'baseline' }))
  }
})

test('turn accounting survives immediate closure, duplicate hooks, cumulative samples and missing usage', async (t) => {
  const { flow: f, s, open, approve } = setup(t)
  const turn = (id: string) => f.store.change((d) => beginTurn(d, s.id, id))
  const end = (id: string, inputTokens?: number) =>
    f.store.change((d) =>
      endTurn(
        d,
        s.id,
        id,
        inputTokens == null ? undefined : { inputTokens, outputTokens: 22, totalCostUsd: 0.01 },
      ),
    )
  turn('one')
  turn('one')
  open()
  approve()
  f.edit(s.id, 'src/profile', 'A', 'B')
  await f.check(s.id, 'reload', 1, signal)
  f.finish(s.id, 'done', 'ok')
  end('one', 300)
  end('one', 999)
  const task = f.store.read().goals[0].tasks[0]
  assert.deepEqual([task.turns, task.tokens, task.cost], [1, 322, 0.01])
  turn('two')
  open()
  end('two', 320)
  assert.equal(f.store.read().goals[0].tasks[0].tokens, 20)
  turn('three')
  turn('four')
  end('four')
  end('three', 600)
  assert.equal(f.store.read().goals[0].tasks[0].tokens, null)
})

test('v1 history is backed up; legacy grants cannot authorize new writes or decisions', (t) => {
  const { flow: f, s, open, approve } = setup(t, true)
  open()
  approve()
  const old = f.store.read()
  old.version = 1
  delete old.goals[0].writeRepos
  writeFileSync(f.store.file, JSON.stringify(old))
  assert.throws(() => f.edit(s.id, 'src/profile', 'A', 'B'))
  assert.equal(f.view(old.goals[0]).state, 'unverified')
  f.store.change((d) => {
    d.goals[0].paused = true
  })
  assert.equal(f.store.read().version, 2)
  assert.deepEqual(JSON.parse(readFileSync(f.store.file + '.v1.bak', 'utf8')), old)
})

test('stale tester cannot be replaced while queued, and can be retired atomically once idle', async (t) => {
  const { flow: f, open, s, approve, delegate, host, path } = setup(t)
  open()
  approve()
  const id = delegate('tester')
  f.edit(s.id, 'src/profile', 'A', 'B')
  await assert.rejects(f.check(id, 'reload', 1, signal))
  f.finish(id, 'blocked', 'Version changed', [], true)
  let queued = true
  const ctx = {
    agent: s,
    paseo: {
      workspaces: { list: async () => ({ entries: [{ id: 'ws', workspaceDirectory: path }] }) },
      agents: {
        ref: (id: string) => ({
          refresh: async () => ({
            agent: {
              id,
              workspaceId: 'ws',
              provider: 'pi',
              cwd: path,
              metadata: { 'flow.role': 'tester' },
              model: 'ollama-cloud/deepseek-v4.1-flash:1214',
              thinkingOptionId: 'high',
              status: 'idle',
            },
          }),
          queue: { list: async () => ({ items: queued ? [{ held: true }] : [] }) },
        }),
      },
    },
  } as unknown as Parameters<Host['delegate']>[0]
  const job = { role: 'tester' as const, repo: 'web', outcome: 'Verify B', write: false }
  await assert.rejects(host.delegate(ctx, job))
  assert.equal(assignment(f.store.read(), id).t.state, 'blocked')
  queued = false
  // The simulated host fails to create the new seat: no replay or restoration of the old grant.
  await assert.rejects(host.delegate(ctx, job))
  await assert.rejects(host.delegate(ctx, job))
  const tasks = f.store.read().goals[0].tasks
  assert.equal(tasks.find((t) => t.id === id)?.state, 'revoked')
  assert.equal(tasks.filter((t) => t.replaces === id).length, 1)
})

test('chat projects a historical decision separately from a cancelled goal', async (t) => {
  const { flow: f, host, p, path, s, open, approve } = setup(t)
  const tool = tools(host, s).find((x) => x.name === 'flow_status')!
  const ctx = {
    agent: { ...s, provider: 'pi', workspaceId: s.workspace },
    paseo: {
      agents: {
        ref: () => ({
          refresh: async () => ({
            agent: {
              ...s,
              workspaceId: s.workspace,
              cwd: path,
              provider: 'pi',
              metadata: { 'flow.role': s.role },
              model: models[s.role],
              thinkingOptionId: thinking(s.role),
            },
          }),
        }),
      },
    },
  } as unknown as Parameters<typeof tool.execute>[1]
  const status = async () => JSON.parse((await tool.execute({}, ctx)).text!)
  const old = open()
  approve()
  f.edit(s.id, 'src/profile', 'A', 'B')
  await f.check(s.id, 'reload', 1, signal)
  f.finish(s.id, 'done', 'ok')
  writeFileSync(path + '/src/profile', 'C')
  const historical = await status()
  assert.equal(historical.goalId, old.id)
  assert.equal(historical.state, 'historical')
  assert.equal(historical.decisionState, 'accepted')
  assert.ok(historical.stale && historical.decisionCandidate !== historical.candidate)
  const next = open()
  for (const action of ['pause', 'cancel'] as const)
    await dispatch(host, p, { workspace: 'ws', goal: next.id, action })
  const cancelled = await status()
  assert.equal(cancelled.goalId, next.id)
  assert.equal(cancelled.state, 'cancelled')
  assert.ok(cancelled.rejected)
})

test('missing prerequisites do not consume a grant; skipped or replayed observations cannot pass', async (t) => {
  const { flow: f, s, approve, path, host, p } = setup(t)
  f.repos[0].checks.push({
    name: 'structured',
    kind: 'journey',
    report: 'journey',
    timeout: 10,
    marker: 'OK',
    assertions: ['reopen'],
    needs: ['fixture'],
    approval: true,
    argv: [
      process.execPath,
      '-e',
      `
    const fs=require('fs'),env=process.env
    fs.writeFileSync(env.FLOW_OUTPUT+'/report.json',JSON.stringify({candidate:env.FLOW_CANDIDATE,runId:fs.readFileSync('fixture','utf8')==='skip'?env.FLOW_RUN_ID:require('crypto').randomUUID(),pictures:[],summary:'done',observations:[{id:'reopen',status:fs.readFileSync('fixture','utf8')==='skip'?'skipped':'pass'}]}));console.log('OK')`,
    ],
  })
  const input: GoalInput = {
    request: 'reopen',
    changes: false,
    repos: ['web'],
    risk: 'normal',
    criteria: [{ kind: 'journey', proof: 'web/structured', outcome: 'reopen', assertions: ['reopen'] }],
  }
  const first = f.open(s, input)
  approve()
  const check = () => f.check(s.id, 'structured', 1, signal)
  await assert.rejects(check())
  assert.equal(f.view(f.store.read().goals[0]).state, 'unverified')
  writeFileSync(path + '/fixture', 'skip')
  const skipped = await check()
  assert.equal(skipped.receipt.report?.observations?.[0].status, 'skipped')
  assert.throws(() => f.finish(s.id, 'done', 'skip'))
  const cmd = { workspace: 'ws', goal: first.id }
  writeFileSync(path + '/fixture', 'replay')
  await assert.rejects(
    dispatch(host, p, { ...cmd, action: 'approveRun', criterion: 1, candidate: f.candidate(first) }),
    /Decision saved/,
  )
  const replay = await check()
  assert.ok(!replay.receipt.report && !replay.receipt.pass)
  assert.throws(() => f.finish(s.id, 'done', 'replay'))
})
