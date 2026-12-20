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
export const assertion = z.string().regex(/^[a-zA-Z][a-zA-Z0-9._-]{0,95}$/)
export const criterion = z.strictObject({
  outcome: text,
  proof: text,
  assertions: z.array(assertion).min(1).max(64).optional(),
  kind: z.enum(['check', 'journey', 'manual']),
})
export const goalInput = z.strictObject({
  request: text,
  repos: z.array(key).min(1).max(12),
  criteria: z.array(criterion).min(1).max(20),
  risk: z.enum(['normal', 'critical']),
  changes: z.boolean(),
  writeRepos: z.array(key).max(12).optional(),
  continueFrom: z.uuid().optional(),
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
  verdict?: 'done' | 'changes' | 'blocked'
  resolves?: string[]
  sequence?: number
  staleAssignment?: boolean
  replaces?: string
  notice?: string
  candidate?: string
  input?: string
  failures: number
  turns: number
  tokens: number | null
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
export type Observation = { id: string; status: 'pass' | 'fail' | 'skipped' | 'unknown' }
export type Report = {
  runId?: string
  candidate?: string
  observations?: Observation[]
  id: string
  summary: string
  pictures: Picture[]
  visual?: { key: string; match: boolean; previous: string | null }
}
export type Evidence = {
  report?: Report
  pending?: boolean
  criteria?: number[]
  failure?: 'environment' | 'product' | 'unverified'
  feedback?: string
  visualDecision?: 'once' | 'baseline' | 'changes'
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
export type Turn = {
  agent: string
  id: string
  anonymous?: boolean
  scope?: string
  totalTokens?: number
  totalCost?: number
  goal?: string
  ended?: boolean
  tokens?: number
  cost?: number
}
export type Goal = GoalInput & {
  source?: { turnId: string; messageId?: string; text: string }
  // Missing on v1 history. Never infer edit grants from legacy changes:true.
  workspaceState?: Record<string, string>
  edits?: { repo: string; path: string; before: string | null; after: string; by: string }[]
  run?: { id: string; by: string; proof: string; started: number }
  approvals?: string[]
  controlledChecks?: string[]
  requiredProofs?: string[]
  interrupted?: string[]
  approvalVersions?: Record<string, string>
  feedback?: string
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
export type Data = { version: 1 | 2; turns?: Turn[]; revision: number; sessions: Session[]; goals: Goal[] }
export type GoalState =
  | 'historical'
  | 'cancelled'
  | 'changes-requested'
  | 'accepted'
  | 'delivered-unreviewed'
  | 'paused'
  | 'awaiting-approval'
  | 'open'
  | 'unverified'
export type View = Goal & {
  candidate: string
  state: GoalState
  decisionState?: GoalState
  unavailable?: string
  nextAction: string
  gaps: string[]
  health: string[]
  stale: boolean
}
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
    'acceptVisual',
    'requestChanges',
    'approveRun',
    'reconcile',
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
