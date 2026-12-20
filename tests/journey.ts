import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { runCheck, type Repo } from '../plugin/server/repo.ts'

// A hermetic substitute for a real profile, not a test of the Vector Hub deployment.
async function check(mode: string) {
  let saved = 'A'
  const server = createServer((req, res) => {
    if (req.method === 'POST') {
      if (mode === 'persisted') saved = 'B'
      res.end('ok')
      return
    }
    res.setHeader('Content-Type', 'text/html')
    res.end(`<main>Template ${saved}</main><button>Choose B</button><script>
      document.querySelector('button').onclick=async()=>{
        await fetch('/',{method:'POST'});
        if('${mode}'!=='layout')document.querySelector('main').textContent='Template B';
        document.querySelector('button').textContent='Saved';
      }
    </script>`)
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
      await first.getByText('Choose B').click()
      await first.getByText('Saved').waitFor()
      if ((await first.locator('main').innerText()) !== 'Template B') return 'NOT SELECTABLE'
      await first.close()
      const fresh = await browser.newPage({ viewport: { width: 390, height: 844 } })
      await fresh.goto(url)
      return (await fresh.locator('main').innerText()) === 'Template B' ? 'B PERSISTED' : 'ONLY IN MEMORY'
    } finally {
      await browser.close()
    }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
const mode = process.argv[2]
const cases = ['layout', 'temporary', 'persisted']
if (mode) {
  assert.ok(cases.includes(mode))
  console.log(await check(mode))
} else {
  const repo: Repo = {
    path: process.cwd(),
    name: 'fixture',
    checks: [],
    writable: [],
    critical: false,
    hints: [],
  }
  for (const name of cases) {
    const result = await runCheck(
      repo,
      {
        name,
        kind: 'journey',
        argv: [process.execPath, import.meta.filename, name],
        marker: 'B PERSISTED',
        timeout: 40,
      },
      new AbortController().signal,
    )
    assert.equal(result.exit, 0, result.tail)
    assert.equal(result.pass, name === 'persisted', result.tail)
    console.log(name, result.tail.trim(), result.pass ? 'accepted' : 'rejected')
  }
}
