import { createHash, randomUUID } from 'node:crypto'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  copyFileSync,
  constants,
  accessSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { key, text, assertion, type Data } from '../shared/model.ts'

export function requireThat(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}
const check = z.strictObject({
  name: key,
  kind: z.enum(['check', 'journey']),
  argv: z.array(text).min(1),
  marker: text,
  report: z.enum(['visual', 'journey', 'design']).optional(),
  requires: z.array(key).optional(),
  approval: z.boolean().optional(),
  assertions: z.array(assertion).min(1).max(64).optional(),
  needs: z.array(text).max(32).optional(),
  timeout: z.number().int().min(1).max(600).default(90),
})
const repo = z.strictObject({
  name: key,
  path: text,
  writable: z.array(text).default([]),
  designReader: z.array(text).min(2).optional(),
  critical: z.boolean().default(false),
  autonomous: z.boolean().optional(),
  checks: z.array(check).default([]),
  rules: z
    .array(
      z.strictObject({
        // Always required unless limited to a source phrase or a changed subtree.
        phrases: z.array(text).min(1).optional(),
        paths: z.array(text).min(1).optional(),
        assertions: z.array(assertion).min(1),
        critical: z.boolean().optional(),
      }),
    )
    .optional(),
  hints: z.array(text).max(8).default([]),
})
export type Repo = z.infer<typeof repo>
export type Check = z.infer<typeof check>
export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}
export function child(parent: string, path: string) {
  const rel = relative(parent, path)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}
export function missingRequirements(r: Repo, c: Check) {
  const [cmd] = c.argv
  const executable = (path: string) => {
    try {
      accessSync(path, constants.X_OK)
      return lstatSync(realpathSync(path)).isFile()
    } catch {
      return false
    }
  }
  const ready = cmd.includes('/')
    ? executable(resolve(r.path, cmd))
    : process.env.PATH?.split(':').some((dir) => executable(join(dir, cmd)))
  return [...(ready ? [] : [cmd]), ...(c.needs ?? []).filter((file) => !existsSync(resolve(r.path, file)))]
}
export function loadRepos(dir: string, allowMissing = false) {
  const repos = z
    .array(repo)
    .min(1)
    .parse(JSON.parse(readFileSync(join(dir, 'repos.json'), 'utf8')))
  const available: Repo[] = []
  for (const r of repos) {
    requireThat(isAbsolute(r.path), 'Use absolute repo paths')
    if (allowMissing && !existsSync(r.path)) continue
    r.path = realpathSync(r.path)
    available.push(r)
    requireThat(
      realpathSync(git(r.path, 'rev-parse', '--show-toplevel').trim()) === r.path,
      'Expected Git checkout root',
    )
    requireThat(!child(r.path, dir) && !child(dir, r.path), 'Flow state and workspaces must be separate')
    requireThat(
      !repos.some((other) => other !== r && (other.name === r.name || child(r.path, other.path))),
      'Duplicate or nested checkout',
    )
    requireThat(new Set(r.checks.map((c) => c.name)).size === r.checks.length, 'Duplicate check')
    for (const c of r.checks)
      if (c.assertions) {
        requireThat(
          new Set(c.assertions).size === c.assertions.length && c.report === 'journey',
          'Assertions require a structured journey report',
        )
      }
    for (const prefix of r.writable)
      requireThat(child(r.path, resolve(r.path, prefix)) && !isAbsolute(prefix), 'Invalid write scope')
  }
  return available
}
// Include staged, unstaged and new files without modifying the index. Ignored artifacts are not source.
export function fingerprint(repos: Repo[], legacy = false) {
  const digest = createHash('sha256')
  for (const r of repos) {
    const head = git(r.path, 'rev-parse', '--verify', 'HEAD').trim()
    const status = git(
      r.path,
      'status',
      '--porcelain=v1',
      '--no-renames',
      '-z',
      '--untracked-files=all',
      '--ignore-submodules=none',
    )
    digest.update(JSON.stringify([r, head, status]))
    if (!legacy) {
      digest.update(git(r.path, 'rev-parse', '--abbrev-ref', 'HEAD'))
      digest.update(git(r.path, 'diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z', 'HEAD'))
      const stat = lstatSync(r.path)
      digest.update(JSON.stringify([stat.dev, stat.ino]))
    }
    for (const line of status.split('\0').filter(Boolean)) {
      const path = join(r.path, line.slice(3))
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (!stat) continue
      requireThat(stat.isFile() || stat.isSymbolicLink(), 'Dirty submodule or unsupported file: ' + path)
      digest.update(
        JSON.stringify([stat.mode, hash(stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path))]),
      )
    }
  }
  return digest.digest('hex')
}
export function changes(r: Repo) {
  return git(r.path, 'status', '--porcelain=v1', '--no-renames', '-z', '--untracked-files=all')
    .split('\0')
    .filter(Boolean)
    .map((x) => x.slice(3))
}
export function diff(r: Repo, offset: number) {
  const content = git(r.path, 'diff', '--no-textconv', '--no-ext-diff', 'HEAD', '--', ...r.writable)
  return {
    files: changes(r).slice(0, 200),
    diff: content.slice(offset, offset + 10000),
    next: content.length > offset + 10000 ? offset + 10000 : null,
  }
}
export function editFile(r: Repo, path: string, before: string, after: string, protectedFiles: string[]) {
  const target = resolve(r.path, path)
  requireThat(
    !isAbsolute(path) && child(r.path, target) && r.writable.some((p) => child(resolve(r.path, p), target)),
    'Outside approved scope',
  )
  const parts = relative(r.path, target).split(sep)
  requireThat(
    !protectedFiles.includes(relative(r.path, target)),
    'File already modified before approval; preserve local work',
  )
  requireThat(
    spawnSync('git', ['check-ignore', '--quiet', '--', relative(r.path, target)], { cwd: r.path }).status ===
      1,
    'Ignored or unsafe file',
  )
  requireThat(!parts.some((p) => /^\.(git|paseo|pi|agents|env|npmrc)(\.|$)/i.test(p)), 'Protected file')
  let parent = r.path
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part)
    const stat = lstatSync(parent, { throwIfNoEntry: false })
    if (stat) requireThat(stat.isDirectory() && realpathSync(parent) === parent, 'Unsafe parent directory')
  }
  const stat = lstatSync(target, { throwIfNoEntry: false })
  if (!stat) {
    requireThat(!before && after, 'Creation requires empty before and nonempty after')
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, after, { flag: 'wx' })
    return { path: relative(r.path, target), before: null, after: hash(after) }
  }
  requireThat(
    stat.isFile() && stat.nlink === 1 && realpathSync(target) === target && before,
    'Not an editable file or empty match',
  )
  const original = readFileSync(target, 'utf8')
  requireThat(
    !original.includes('\0') &&
      original.indexOf(before) >= 0 &&
      original.indexOf(before) === original.lastIndexOf(before),
    'Match must be unique',
  )
  const updated = original.replace(before, () => after)
  const tmp = target + '.' + randomUUID()
  try {
    writeFileSync(tmp, updated, { flag: 'wx', mode: stat.mode })
    requireThat(readFileSync(target, 'utf8') === original, 'Concurrent edit')
    renameSync(tmp, target)
    return { path: relative(r.path, target), before: hash(original), after: hash(updated) }
  } finally {
    rmSync(tmp, { force: true })
  }
}
export function runCheck(r: Repo, c: Check, signal: AbortSignal, env: Record<string, string> = {}) {
  const started = Date.now()
  return new Promise<{
    pass: boolean
    exit: number | null
    durationMs: number
    outputHash: string
    tail: string
  }>((resolve) => {
    const [cmd, ...args] = c.argv
    execFile(
      cmd,
      args,
      {
        cwd: r.path,
        timeout: c.timeout * 1000,
        maxBuffer: 2 ** 20,
        signal,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true', LANG: 'en_US.UTF-8', ...env },
      },
      (err, stdout, stderr) => {
        const output = stdout + '\n' + stderr
        resolve({
          pass: !err && stdout.split(/\r?\n/).some((line) => line.trim() === c.marker),
          exit: err ? (typeof err.code === 'number' ? err.code : null) : 0,
          durationMs: Date.now() - started,
          outputHash: hash(output),
          tail: (output + (err ? '\n' + err.message : '')).slice(-2500),
        })
      },
    )
  })
}

// One plugin owns the file. Transactions never await; reject a second process or stale revision.
export class Store {
  file: string
  constructor(dir: string) {
    this.file = join(dir, 'state.json')
  }
  read(): Data {
    if (!existsSync(this.file)) return { version: 2, revision: 0, sessions: [], goals: [] }
    const data = JSON.parse(readFileSync(this.file, 'utf8'))
    requireThat(
      (data.version === 1 || data.version === 2) && Array.isArray(data.goals) && Array.isArray(data.sessions),
      'Invalid Flow state',
    )
    return data
  }
  change<T>(fn: (d: Data) => T): T {
    const lock = this.file + '.lock'
    mkdirSync(lock)
    try {
      const data = this.read()
      if (data.version === 1) {
        const backup = this.file + '.v1.bak'
        if (!existsSync(backup)) copyFileSync(this.file, backup, constants.COPYFILE_EXCL)
        requireThat(
          readFileSync(backup).equals(readFileSync(this.file)),
          'Check existing v1 backup before upgrading',
        )
        data.version = 2
      }
      const result = fn(data)
      requireThat(!(result instanceof Promise), 'Asynchronous transaction')
      data.revision++
      const tmp = join(lock, 'next')
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(tmp, this.file)
      return result
    } finally {
      rmSync(lock, { recursive: true, force: true })
    }
  }
}
