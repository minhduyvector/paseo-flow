import { join } from 'node:path'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { clear, scratch, snapshot, start, save } from '../quality/snapshot.ts'
import { preview, capture, type Scene } from '../quality/visual.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const sceneSchema = z.strictObject({
  path: z.string().regex(/^\/(?!\/)/),
  ready: z.string().min(1),
  widths: z.array(z.number().int().min(320).max(1920)).min(1).max(7),
  theme: z.enum(['light', 'dark']).optional(),
  trace: z.boolean().optional(),
  video: z.boolean().optional(),
})
async function run() {
  const { FLOW_REPO: repo, FLOW_CHECK: name, FLOW_OUTPUT: out, FLOW_DEP_BACKEND: backend } = process.env
  if (!repo || !name) throw Error('Run from a Flow check')
  const tmp = scratch(),
    cwd = join(tmp, 'source')
  try {
    snapshot(process.cwd(), cwd)
    const extra: Record<string, string> = {}
    if (process.argv[2] === 'visual') {
      if (!out) throw Error('Missing evidence directory')
      const scene: Scene = sceneSchema.parse(JSON.parse(process.argv[3]))
      const { app, origin } = await preview(repo, cwd)
      try {
        await capture(origin, scene, out, repo, name)
      } finally {
        await app.stop()
      }
    } else {
      const uid = randomUUID().slice(0, 8)
      if (backend) {
        const copy = join(tmp, 'backend'),
          sha = snapshot(backend, copy, false)
        Object.assign(extra, {
          VH_BACKEND_REPO: copy,
          VH_JOURNEY_CACHE: join(tmp, 'cache'),
          E2E_BACKEND_REPO: copy,
          E2E_BACKEND_COMMIT: sha,
          E2E_BACKEND_CACHE: join(tmp, 'cache'),
        })
      }
      const mode = process.argv[2]
      let argv: string[]
      if (mode === 'founder-web') extra.VHW_SHOT_DIR = join(tmp, 'shots')
      if (mode === 'test')
        argv = [join(cwd, 'node_modules/.bin/vitest'), 'run', '--maxWorkers=3', ...process.argv.slice(3)]
      else if (mode === 'founder-web' && repo === 'web' && backend)
        argv = [
          process.execPath,
          'e2e/journeys/run.mjs',
          '--stack',
          'private',
          '--lane',
          'flow-' + uid,
          '--seed',
          'dev',
          't1i/founder-template.mjs',
        ]
      else if (mode === 'founder-api' && repo === 'backend')
        argv = ['/bin/bash', 'scripts/verify-founder-profile.sh']
      else if (mode === 'access' && repo === 'central' && backend) {
        // Only the disposable backend's checked-in test realm. Never read user credentials.
        const realm = JSON.parse(readFileSync(join(tmp, 'backend/infra/keycloak/realm.json'), 'utf8'))
        for (const [role, username] of Object.entries({
          ADMIN: 'admin',
          LIMITED_ADMIN: 'admin-member',
          MEMBER: 'carol',
        })) {
          const user = realm.users.find((u: { username: string }) => u.username === username)
          const credential = (type: string) => user.credentials.find((c: { type: string }) => c.type === type)
          extra[`E2E_${role}_USER`] = z.email().parse(user.email)
          extra[`E2E_${role}_PASSWORD`] = z.string().min(1).parse(credential('password').value)
          if (role !== 'MEMBER')
            extra[`E2E_${role}_TOTP_SECRET`] = z
              .string()
              .min(1)
              .parse(JSON.parse(credential('otp').secretData).value)
        }
        argv = [process.execPath, 'e2e/center-r7-access.mjs']
      } else throw Error('Missing private dependencies for requested journey')
      // Only carry observations produced by this invocation, never infer them from a PASS count.
      const observations = join(tmp, 'observations.json')
      const job = start(cwd, argv, {
        ...extra,
        TMPDIR: tmp,
        FLOW_OBSERVATIONS: observations,
        FLOW_RUN_ID: process.env.FLOW_RUN_ID ?? '',
        FLOW_CANDIDATE: process.env.FLOW_CANDIDATE ?? '',
      })
      try {
        const code = await job.done
        const log = job.log().replace(/\x1b\[[0-9;]*m/g, '')
        if (mode === 'test') {
          if (
            code !== 0 ||
            !/Tests\s+[1-9]\d* passed/.test(log) ||
            /Tests[^\n]*(?:skipped|todo|pending)/i.test(log)
          )
            throw Error('Vitest failed or no passing tests: ' + log.slice(-1100))
          console.log(log.match(/Tests\s+[1-9]\d* passed[^\n]*/)?.[0])
        } else if (out) {
          const pictures: { file: string; type: string; label: string }[] = []
          let ok = false
          if (mode === 'founder-web') {
            const dir = join(cwd, 'e2e/artifacts')
            const run = readdirSync(dir)
              .filter((s) => existsSync(join(dir, s, 'summary.json')))
              .sort()
              .at(-1)
            if (run) {
              const result = JSON.parse(readFileSync(join(dir, run, 'summary.json'), 'utf8'))
              ok =
                result.stack === 'private' &&
                result.backend === extra.E2E_BACKEND_COMMIT.slice(0, result.backend?.length) &&
                result.backend?.length >= 7 &&
                result.code === 0 &&
                result.results.length === 1 &&
                result.results[0].journey === 't1i/founder-template.mjs' &&
                result.results[0].ok === true
              const shots =
                ok && existsSync(extra.VHW_SHOT_DIR) ? extra.VHW_SHOT_DIR : join(dir, run, 'founder-template')
              if (existsSync(shots))
                for (const path of readdirSync(shots)
                  .filter((s) => s.endsWith('.png'))
                  .sort()
                  .slice(0, 12)) {
                  const file = `journey-${pictures.length}.png`,
                    bytes = readFileSync(join(shots, path))
                  if (bytes.length > 4000000) continue
                  writeFileSync(join(out, file), bytes, { mode: 0o600 })
                  pictures.push({ file, type: 'journey', label: path.slice(0, 100) })
                }
            }
          } else
            ok =
              mode === 'access'
                ? /^ok\s+PASS: the R7 access journey ran on vh-center-.*\(backend ([a-f0-9]{7})\)/m.exec(
                    log,
                  )?.[1] === extra.E2E_BACKEND_COMMIT.slice(0, 7) && /^PASS$/m.test(log)
                : /^PASS: founder profile done check \([1-9]\d* assertions\)/m.test(log)
          const detail =
            mode === 'founder-api'
              ? log.match(/\d+ assertions/)?.[0]
              : 'backend snapshot ' + extra.E2E_BACKEND_COMMIT.slice(0, 12)
          if (!ok)
            console.error(
              'Failure stage: ' +
                (log.match(/^FAIL at ([^:\n]{1,90}):/m)?.[1] ??
                  (code === 0 ? 'receipt mismatch' : 'private services or checks')),
            )
          const observed = existsSync(observations)
            ? z
                .strictObject({
                  runId: z.uuid(),
                  candidate: z.string(),
                  observations: z.array(z.unknown()).max(64),
                })
                .parse(JSON.parse(readFileSync(observations, 'utf8')))
            : undefined
          save(out, {
            ...observed,
            summary: `${mode}: ${ok && code === 0 ? 'PASS' : 'FAIL / chưa xác minh'} (exit ${code}) · ${detail ?? 'no assertions'}`,
            pictures,
          })
          if (!ok || code !== 0)
            throw Error(
              'Private journey did not pass. Inspect dependencies and temporary services; no automatic retry.',
            )
        } else throw Error('Missing journey output')
      } finally {
        await job.stop()
      }
    }
    console.log('FLOW:quality:OK')
  } finally {
    clear(tmp)
  }
}
try {
  await run()
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Quality runner failed')
  process.exitCode = 1
}
