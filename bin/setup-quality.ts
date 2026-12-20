import { readFileSync, writeFileSync, renameSync, copyFileSync, constants, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { Store, loadRepos, requireThat as ensure, type Check } from '../plugin/server/repo.ts'
import type { Scene } from '../quality/visual.ts'
const { values } = parseArgs({
  options: { home: { type: 'string' }, apply: { type: 'boolean' }, private: { type: 'boolean' } },
})
ensure(values.home, 'Provide --home <daemon home>')
const dir = resolve(values.home, 'paseo-flow'),
  config = join(dir, 'repos.json'),
  original = readFileSync(config, 'utf8')
const repos = loadRepos(dir),
  runner = join(import.meta.dirname, 'quality.ts')
const proposed = JSON.parse(original)
const profiles: Record<string, Scene> = {
  'founder-bento': {
    path: '/preview/founder-template-bento-01',
    ready: '[data-template=BENTO]',
    widths: [390, 1440],
  },
  'founder-long': {
    path: '/preview/founder-template-bento-long',
    ready: '[data-template=BENTO]',
    widths: [360, 768, 1280],
  },
  'founder-sidebar': {
    path: '/preview/founder-template-sidebar-01',
    ready: '[data-template=SIDEBAR]',
    widths: [390, 1440],
  },
  'founder-band': {
    path: '/preview/founder-template-band-01',
    ready: '[data-template=BAND]',
    widths: [390, 1440],
  },
}
for (const [i, r] of repos.entries()) {
  if (!['web', 'central', 'backend'].includes(r.name)) continue
  ensure(
    existsSync(join(r.path, 'package.json')) && existsSync(join(r.path, 'src')),
    'Missing project files in ' + r.name,
  )
  const entry = proposed[i]
  entry.checks ??= []
  const add = (name: string, mode: string, params: string[] = [], requires?: string[]) => {
    const existing = r.checks.find((c) => c.name === name)
    if (existing) {
      ensure(existing.argv[1] === runner, 'Existing check already owns ' + name)
      return
    }
    const visual = mode === 'visual',
      integration = !visual && mode !== 'test'
    const c: Check = {
      name,
      kind: integration ? 'journey' : 'check',
      argv: [process.execPath, runner, mode, ...params],
      marker: 'FLOW:quality:OK',
      timeout: integration ? 540 : 180,
      needs: [
        runner,
        'node_modules',
        ...(mode === 'test'
          ? ['node_modules/.bin/vitest']
          : visual
            ? ['node_modules/.bin/' + (r.name === 'web' ? 'next' : 'vite')]
            : [
                mode === 'founder-web'
                  ? 'e2e/journeys/run.mjs'
                  : mode === 'access'
                    ? 'e2e/center-r7-access.mjs'
                    : 'scripts/verify-founder-profile.sh',
              ]),
      ],
    }
    if (visual) c.report = 'visual'
    if (integration) {
      c.report = 'journey'
      c.approval = true
      if (requires) c.requires = requires
    }
    entry.checks.push(c)
  }
  if (r.name !== 'backend') {
    entry.designReader ??= [process.execPath, join(import.meta.dirname, 'design.ts')]
    add('unit', 'test')
    if (r.name === 'web') {
      for (const [name, scene] of Object.entries(profiles)) add(name, 'visual', [JSON.stringify(scene)])
      add('founder-unit', 'test', ['src/app/founder/templates/'])
    } else {
      const login = {
        path: '/login-error?code=LOGIN_FAILED&rid=4bf92f3577b34da6a3ce929d0e0e4736',
        ready: '[data-slot=auth-card] h1',
        widths: [390, 1440],
      }
      add('login', 'visual', [JSON.stringify(login)])
      add('login-dark', 'visual', [JSON.stringify({ ...login, theme: 'dark', trace: true, video: true })])
      add('login-unit', 'test', ['src/test/login-error.test.tsx'])
      add('access-unit', 'test', ['src/test/access-page.test.tsx', 'src/test/authz.test.tsx'])
    }
  }
  if (values.private) {
    ensure(
      repos.some((x) => x.name === 'backend'),
      'Missing backend repo',
    )
    if (r.name === 'web') add('founder-journey', 'founder-web', [], ['backend'])
    if (r.name === 'backend') add('founder-api', 'founder-api')
    if (r.name === 'central') add('access-journey', 'access', [], ['backend'])
  }
  console.log(r.name, entry.checks.map((c: Check) => c.name).join(', '))
}
if (values.apply) {
  ensure(!new Store(dir).read().goals.some((g) => !g.closed), 'Close active goals first')
  const next = JSON.stringify(proposed, null, 2) + '\n'
  if (next !== original) {
    const backup = config + '.' + Date.now() + '.bak'
    copyFileSync(config, backup, constants.COPYFILE_EXCL)
    ensure(readFileSync(config, 'utf8') === original, 'Policy changed')
    writeFileSync(config + '.new', next, { flag: 'wx', mode: 0o600 })
    renameSync(config + '.new', config)
    console.log('Backup:', backup)
  }
} else console.log('Preview only. Use --apply to save.')
