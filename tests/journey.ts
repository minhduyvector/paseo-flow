import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { Store, type Repo } from '../plugin/server/repo.ts'
import { Flow } from '../plugin/server/flow.ts'
import { save, scratch, clear } from '../quality/snapshot.ts'

// Deliberately broken implementations, not a test of the Vector Hub deployment.
const cases: Record<string, string | null> = {
  layout: 'preview.B',
  temporary: 'reopen.B',
  wrong: 'reopen.B',
  reset: 'color.unchanged',
  overwrite: 'description.unchanged',
  offline: 'environment',
  persisted: null,
}
const assertions = ['preview.B', 'reopen.B', 'color.unchanged', 'description.unchanged']
async function check(mode: string) {
  const initial = { template: 'A', color: '#6644aa', description: 'Independent founder' }
  const profile = { ...initial }
  const server = createServer((req, res) => {
    if (req.method === 'POST') {
      if (mode === 'offline') res.statusCode = 503
      else if (mode !== 'temporary') profile.template = mode === 'wrong' ? 'C' : 'B'
      if (mode === 'reset') profile.color = '#000000'
      if (mode === 'overwrite') profile.description = ''
      return res.end()
    }
    res.setHeader('Content-Type', 'text/html')
    res.end(`<main>Template ${profile.template}</main><input value="${profile.color}"><p>${profile.description}</p>
      <button>Choose B</button><script>document.querySelector('button').onclick=async()=>{
        if('${mode}'!=='layout')document.querySelector('main').textContent='Template B';
        const response=await fetch('/',{method:'POST'});
        document.querySelector('button').textContent=response.ok?'Saved':'Offline';
      }</script>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  try {
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    try {
      const first = await browser.newPage({ viewport: { width: 1366, height: 768 } })
      await first.goto(url)
      assert.equal(await first.locator('main').innerText(), 'Template A')
      const color = await first.locator('input').inputValue(),
        description = await first.locator('p').innerText()
      assert.equal(color, initial.color)
      assert.equal(description, initial.description)
      await first.getByText('Choose B').click()
      await first.getByText(/Saved|Offline/).waitFor()
      if (await first.getByText('Offline').count()) {
        process.exitCode = 75
        return
      }
      const preview = await first.locator('main').innerText()
      await first.close()
      const fresh = await browser.newPage({ viewport: { width: 390, height: 844 } })
      await fresh.goto(url)
      const matches = [
        preview === 'Template B',
        (await fresh.locator('main').innerText()) === 'Template B',
        (await fresh.locator('input').inputValue()) === color,
        (await fresh.locator('p').innerText()) === description,
      ]
      save(process.env.FLOW_OUTPUT!, {
        runId: process.env.FLOW_RUN_ID,
        candidate: process.env.FLOW_CANDIDATE,
        summary: 'Founder · two sessions',
        pictures: [],
        observations: assertions.map((id, i) => ({ id, status: matches[i] ? 'pass' : 'fail' })),
      })
      // The marker only certifies report generation. Flow must inspect the individual assertions.
      console.log('REPORT READY')
    } finally {
      await browser.close()
    }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
const mode = process.argv[2]
if (mode) {
  assert.ok(Object.hasOwn(cases, mode))
  await check(mode)
} else {
  for (const [name, failed] of Object.entries(cases)) {
    const dir = scratch(),
      path = scratch()
    try {
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: path, env: { HOME: dir, PATH: process.env.PATH } })
      git('init', '-q')
      writeFileSync(path + '/fixture', name)
      git('add', 'fixture')
      git('-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', 'commit', '-qm', 'fixture')
      const repo: Repo = {
        path,
        name: 'web',
        writable: [],
        hints: [],
        critical: false,
        rules: [{ assertions }],
        checks: [
          {
            name: 'founder',
            kind: 'journey',
            report: 'journey',
            assertions,
            marker: 'REPORT READY',
            timeout: 45,
            argv: [process.execPath, import.meta.filename, name],
          },
        ],
      }
      const flow = new Flow([repo], new Store(dir))
      const session = { id: 'lead', workspace: 'test', repo: 'web', role: 'lead' as const }
      flow.store.change((d) => d.sessions.push(session))
      flow.open(session, {
        request: 'Persist B without losing customization',
        changes: false,
        repos: ['web'],
        risk: 'normal',
        criteria: assertions.map((id) => ({
          kind: 'journey',
          proof: 'web/founder',
          outcome: id,
          assertions: [id],
        })),
      })
      const { receipt, tail } = await flow.check(session.id, 'founder', 1, new AbortController().signal)
      assert.equal(receipt.exit, failed === 'environment' ? 75 : 0, tail)
      assert.equal(
        receipt.failure,
        failed === 'environment' ? 'environment' : failed ? 'product' : undefined,
        tail,
      )
      if (failed && failed !== 'environment')
        assert.deepEqual(
          receipt.report?.observations?.filter((o) => o.status === 'fail').map((o) => o.id),
          [failed],
        )
      const finish = () => flow.finish(session.id, 'done', 'verified')
      if (failed) assert.throws(finish)
      else finish()
      const view = flow.view(flow.store.read().goals[0])
      assert.equal(
        view.state,
        failed === 'environment' ? 'unverified' : failed ? 'changes-requested' : 'accepted',
      )
      console.log(name, failed ?? 'all observations passed', view.state)
    } finally {
      clear(dir)
      clear(path)
    }
  }
}
