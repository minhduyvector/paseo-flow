import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { Store } from '../plugin/server/repo.ts'
import { approveVisual, output, picture, report } from '../plugin/server/evidence.ts'
import { capture } from '../quality/visual.ts'
import { clear, scratch, snapshot } from '../quality/snapshot.ts'
import { reference } from '../bin/design.ts'
import type { Goal } from '../plugin/shared/model.ts'

test('Figma pins the requested frame, discards share parameters and rejects ambiguous links', () => {
  const url = 'https://www.figma.com/design/key/file?node-id=123-456'
  assert.deepEqual(reference(url + '&t=shared'), {
    fileKey: 'key',
    nodeId: '123:456',
    fileUrl: 'https://www.figma.com/design/key',
  })
  for (const wrong of [url + '&node-id=4-5', url.replace('.com/', '.com.fake/'), url.replace('123-456', '')])
    assert.throws(() => reference(wrong))
})
test('temporary Git archive sees dirty and new files, not deleted files, without changing original HEAD or index', (t) => {
  const base = scratch()
  t.after(() => clear(base))
  const src = join(base, 'src'),
    copy = join(base, 'copy')
  mkdirSync(src)
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: src, encoding: 'utf8', env: { HOME: base, PATH: process.env.PATH } })
  git('init', '-q')
  for (const f of ['value', 'deleted']) writeFileSync(join(src, f), 'old')
  git('add', '.')
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'old')
  git('rm', 'deleted')
  writeFileSync(join(src, 'value'), 'new')
  writeFileSync(join(src, 'extra'), 'extra')
  const before = [git('status', '--porcelain'), git('rev-parse', 'HEAD')]
  const sha = snapshot(src, copy, false)
  assert.equal(git('-C', copy, 'show', sha + ':value'), 'new')
  assert.equal(git('-C', copy, 'show', sha + ':extra'), 'extra')
  assert.ok(!existsSync(join(copy, 'deleted')))
  assert.deepEqual([git('status', '--porcelain'), git('rev-parse', 'HEAD')], before)
})
test('Chrome: first image needs a human, repeat passes, altered layout needs a diff, broken UX never becomes a baseline', async (t) => {
  const dir = scratch()
  t.after(() => clear(dir))
  const store = new Store(dir)
  let width = 180
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end(
      `<!doctype html><html lang="vi"><head><title>Test</title></head><body><main style="width:${width}px;background:#ccc"><h1>Hồ sơ</h1></main></body></html>`,
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const run = async () => {
    const o = output(store)
    await capture(
      'http://127.0.0.1:' + (server.address() as { port: number }).port,
      { path: '/', ready: 'h1', widths: [390] },
      o.dir,
      'web',
      'sample',
    )
    return report(o.root, o.id)
  }
  const first = await run()
  assert.equal(first.visual!.match, false)
  const g = {
    approved: true,
    evidence: [{ candidate: 'a', criterion: 1, report: first, pass: false, pending: true, exit: 0 }],
  } as Goal
  assert.throws(() => approveVisual(store, g, first.id, 'b', 'stale'))
  assert.throws(() => picture(store, g, first.id, '../state.json'))
  approveVisual(store, g, first.id, 'a', 'Reviewed')
  assert.equal(g.evidence[0].pass, true)
  assert.equal((await run()).visual!.match, true)
  width = 250
  const changed = await run()
  assert.deepEqual(
    changed.pictures.map((p) => p.type),
    ['actual', 'baseline', 'diff'],
  )
  assert.ok(!changed.visual?.match)
  width = 700
  await assert.rejects(run(), /overflow/)
  const file = join(dir, 'evidence', first.id, first.pictures[0].file)
  writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from('changed')]))
  assert.throws(() => picture(store, g, first.id, first.pictures[0].file))
})
