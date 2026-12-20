import { z } from 'zod'

export const roles = ['supervisor', 'lead', 'engineer', 'reviewer', 'scout', 'tester'] as const
export type Role = (typeof roles)[number]
const opus = 'cliproxyapi/claude-opus-5-5'
const deepseek = 'ollama-cloud/deepseek-v4.1-flash:1214'
export const models = {
  supervisor: opus,
  lead: opus,
  engineer: deepseek,
  tester: deepseek,
  reviewer: 'cliproxyapi/gpt-6.3-astra',
  scout: 'cliproxyapi/claude-haiku-5-5',
}
export const thinking = (role: Role) => (role === 'reviewer' ? 'medium' : 'high')
export const text = z.string().trim().min(1).max(4000)
export const key = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
export const criterion = z.strictObject({
  outcome: text,
  proof: text,
  kind: z.enum(['check', 'journey', 'manual']),
})
export const goalInput = z.strictObject({
  request: text,
  repos: z.array(key).min(1).max(12),
  criteria: z.array(criterion).min(1).max(20),
  risk: z.enum(['normal', 'critical']),
  changes: z.boolean(),
  design: z
    .string()
    .max(1200)
    .regex(
      /^https:\/\/(?:www\.)?figma\.com\/(?:design|file)\/[a-zA-Z0-9]+\/[^#]*[?&]node-id=\d+(?:-|:|%3A)\d+(?:&[^#]*)?$/i,
    )
    .optional(),
})
export const delegation = z.strictObject({
  repo: key,
  role: z.enum(['lead', 'engineer', 'reviewer', 'scout', 'tester']),
  outcome: text,
  write: z.boolean(),
})
export type Delegation = z.infer<typeof delegation>
export type GoalInput = z.infer<typeof goalInput>
export type Task = {
  id: string
  parent?: string
  role: Role
  repo: string
  workspace: string
  outcome: string
  write: boolean
  state: 'creating' | 'queued' | 'active' | 'waiting' | 'blocked' | 'reported' | 'revoked'
  started: number
  updated: number
  report?: string
  notice?: string
  candidate?: string
  input?: string
  failures: number
  turns: number
  tokens: number
  cost?: number
}
export type Picture = {
  file: string
  label: string
  type: 'design' | 'actual' | 'baseline' | 'diff' | 'journey'
  sha: string
  width: number
  height: number
}
export type Report = {
  id: string
  summary: string
  pictures: Picture[]
  visual?: { key: string; match: boolean; previous: string | null }
}
export type Evidence = {
  report?: Report
  pending?: boolean
  acceptedAt?: number
  by: string
  repo: string
  criterion: number
  kind: 'check' | 'journey' | 'manual' | 'review' | 'design'
  at: number
  candidate: string
  pass: boolean
  result: string
  check?: string
  exit?: number | null
  durationMs?: number
  outputHash?: string
}
export type Goal = GoalInput & {
  id: string
  root: string
  created: number
  policy: string
  protectedFiles: Record<string, string[]>
  closed?: number
  autonomous?: boolean
  reviewLater?: boolean
  approved: boolean
  paused: boolean
  decision?: string
  tasks: Task[]
  evidence: Evidence[]
  rejected?: boolean
}
export type Session = { id: string; role: 'lead' | 'supervisor'; repo: string; workspace: string }
export type Data = { version: 1; revision: number; sessions: Session[]; goals: Goal[] }
export type View = Goal & { candidate: string; gaps: string[]; health: string[]; stale: boolean }
export type Board = {
  repo: string
  sessions: Session[]
  goals: View[]
  repos: string[]
  checks: string[]
  grants: string[]
}
export const controls = z.strictObject({
  workspace: text,
  action: z.enum([
    'board',
    'lead',
    'supervisor',
    'approve',
    'pause',
    'resume',
    'cancel',
    'confirm',
    'baseline',
    'takeover',
    'archive',
  ]),
  goal: text.optional(),
  candidate: text.optional(),
  note: text.optional(),
  criterion: z.number().int().positive().optional(),
  task: text.optional(),
  bundle: z.uuid().optional(),
})
