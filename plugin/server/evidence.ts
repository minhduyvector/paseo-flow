import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { z } from 'zod'
import { covers } from './decision.ts'
import { assertion, type Evidence, type Goal, type Picture, type Report } from '../shared/model.ts'
import { hash, requireThat as ensure, type Store } from './repo.ts'

const filename = z.string().regex(/^[a-z0-9][a-z0-9-]{0,75}\.png$/)
const schema = z.strictObject({
  runId: z.uuid().optional(),
  candidate: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  observations: z
    .array(z.strictObject({ id: assertion, status: z.enum(['pass', 'fail', 'skipped', 'unknown']) }))
    .max(64)
    .optional(),
  summary: z.string().min(1).max(4000),
  pictures: z
    .array(
      z.strictObject({
        file: filename,
        label: z.string().min(1).max(120),
        type: z.enum(['actual', 'baseline', 'diff', 'design', 'journey']),
      }),
    )
    .max(24),
  visual: z
    .strictObject({
      key: z.string().regex(/^[0-9a-f]{64}$/),
      match: z.boolean(),
      previous: z.string().nullable(),
    })
    .optional(),
})
export function output(store: Store) {
  const root = join(dirname(store.file), 'evidence'),
    id = randomUUID(),
    dir = join(root, id)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return { dir, id, root }
}
function file(root: string, id: string, name: string) {
  const path = join(root, z.uuid().parse(id), name)
  const stat = lstatSync(path)
  ensure(
    stat.isFile() && stat.nlink === 1 && stat.size <= 4 * 1024 * 1024 && realpathSync(path) === path,
    'Invalid evidence file',
  )
  return readFileSync(path)
}
export function report(root: string, id: string): Report {
  const data = schema.parse(JSON.parse(file(root, id, 'report.json').toString()))
  const pictures: Picture[] = data.pictures.map((p) => {
    const bytes = file(root, id, p.file)
    ensure(bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', 'Invalid PNG')
    const width = bytes.readUInt32BE(16),
      height = bytes.readUInt32BE(20)
    ensure(width > 0 && height > 0 && width * height <= 10000000, 'Invalid image dimensions')
    return { ...p, width, height, sha: hash(bytes) }
  })
  ensure(new Set(pictures.map((p) => p.file)).size === pictures.length, 'Duplicate image')
  if (data.visual)
    ensure(
      pictures.some((p) => p.type === 'actual'),
      'Missing screenshot',
    )
  return { ...data, id, pictures }
}
export function picture(store: Store, g: Goal, bundle: string, name: string) {
  const item = g.evidence
    .find((e) => e.report?.id === bundle)
    ?.report?.pictures.find((p) => p.file === filename.parse(name))
  ensure(item, 'Unknown evidence')
  const data = file(join(dirname(store.file), 'evidence'), bundle, item.file)
  ensure(item.sha === hash(data), 'Image changed since capture')
  return data
}
// Only the human panel calls this. Never override a failed runner or publish an old run.
export function approveVisual(
  store: Store,
  g: Goal,
  id: string,
  candidate: string,
  note: string,
  action: 'baseline' | 'acceptVisual' | 'requestChanges' = 'baseline',
) {
  const e = g.evidence.find((x) => x.report?.id === id)
  ensure(
    e &&
      e.candidate === candidate &&
      g.approved &&
      !g.paused &&
      (!g.closed || (g.reviewLater && g.decision === candidate)) &&
      e.pending &&
      !e.pass &&
      e.exit === 0,
    'Not a reviewable visual result',
  )
  ensure(
    g.evidence.findLast((x) => covers(x, e.criterion) && x.candidate === candidate) === e,
    'A newer result exists',
  )
  const r = e.report!,
    v = r.visual!
  for (const p of r.pictures) picture(store, g, id, p.file)
  if (action === 'requestChanges') {
    e.pending = false
    e.visualDecision = 'changes'
    e.feedback = note
    e.result = 'Yêu cầu sửa: ' + note + ' · ' + r.summary
    g.feedback = note
    return g.root
  }
  if (action === 'baseline') {
    const root = join(dirname(store.file), 'evidence'),
      index = join(root, v.key + '.json')
    const current = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')).id : null
    ensure(current === v.previous, 'Baseline changed. Run the check again.')
    const tmp = join(root, randomUUID() + '.tmp')
    writeFileSync(tmp, JSON.stringify({ id, pictures: r.pictures.filter((x) => x.type === 'actual') }), {
      mode: 0o600,
      flag: 'wx',
    })
    renameSync(tmp, index)
  }
  e.visualDecision = action === 'baseline' ? 'baseline' : 'once'
  e.pending = false
  e.pass = true
  e.result = (action === 'baseline' ? 'Duyệt ảnh chuẩn: ' : 'Chấp nhận lần này: ') + note + ' · ' + r.summary
  e.acceptedAt = Date.now()
  return e.by
}
export function evidenceResult(e: Evidence) {
  return {
    criterion: e.criterion,
    criteria: e.criteria,
    by: e.by,
    check: e.check,
    failure: e.failure,
    observations: e.report?.observations,
    feedback: e.feedback,
    repo: e.repo,
    pass: e.pass,
    pending: e.pending,
    kind: e.kind,
    result: e.result,
    bundle: e.report?.id,
    images: e.report?.pictures.map((x) => x.file),
  }
}
