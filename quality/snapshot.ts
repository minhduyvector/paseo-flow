import { execFileSync, spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

// Build a standalone repository, not a worktree: runners that use `git archive HEAD`
// must see the edited bytes without creating refs or writing the product Git index.
export function snapshot(source: string, target: string, dependencies = true) {
  source = realpathSync(source)
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
  const names = new Set(
    git(source, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean),
  )
  mkdirSync(target, { mode: 0o700 })
  for (const name of names) {
    const file = join(source, name),
      dest = resolve(target, name)
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) continue
    if (
      !stat.isFile() ||
      realpathSync(file) !== file ||
      !dest.startsWith(target + '/') ||
      /(^|\/)\.env(?!\.example$)(\.|$)/.test(name)
    )
      throw Error('Unfit snapshot input: ' + name)
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(file, dest)
  }
  git(target, 'init', '-q')
  git(target, 'add', '-f', '--', '.')
  git(
    target,
    '-c',
    'user.name=Flow QA',
    '-c',
    'user.email=flow@example.invalid',
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '-qm',
    'Disposable verification snapshot',
  )
  if (dependencies) {
    const modules = join(source, 'node_modules')
    if (!existsSync(modules)) throw Error('Install repo dependencies first')
    execFileSync('cp', [
      ...(process.platform === 'darwin' ? ['-cR'] : ['-a', '--reflink=auto']),
      modules,
      join(target, 'node_modules'),
    ])
  }
  return git(target, 'rev-parse', 'HEAD').trim()
}
export function scratch() {
  return realpathSync(mkdtempSync(join(tmpdir(), 'flow-qa-')))
}
export function clear(dir: string) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
export function start(cwd: string, argv: string[], extra: Record<string, string> = {}) {
  const child = spawn(argv[0], argv.slice(1), {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: 'en_US.UTF-8',
      CI: 'true',
      NEXT_TELEMETRY_DISABLED: '1',
      ...extra,
    },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  for (const s of [child.stdout!, child.stderr!])
    s.on('data', (d) => {
      log = (log + d).slice(-16000)
    })
  const done = once(child, 'exit')
    .then(([code]) => code as number | null)
    .catch(() => null)
  const terminate = (signal: NodeJS.Signals) => {
    if (child.pid)
      try {
        process.kill(-child.pid, signal)
      } catch {}
  }
  const onStop = () => {
    terminate('SIGTERM')
    setTimeout(() => {
      terminate('SIGKILL')
      process.exit(1)
    }, 2000).unref()
  }
  process.once('SIGTERM', onStop)
  return {
    child,
    done,
    log: () => log,
    async stop() {
      process.off('SIGTERM', onStop)
      terminate('SIGTERM')
      await Promise.race([done, delay(1800, undefined, { ref: false })])
      terminate('SIGKILL')
    },
  }
}
export function save(out: string, data: unknown) {
  writeFileSync(join(out, 'report.json'), JSON.stringify(data), { mode: 0o600 })
}
