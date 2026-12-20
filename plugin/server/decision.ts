import type { Goal, Task, Evidence, View } from '../shared/model.ts'

export const settled = (t: Task) => t.state === 'reported' || t.state === 'revoked'
export const covers = (e: Evidence, n: number) => e.criteria?.includes(n) ?? e.criterion === n
export const completedCheck = (e: Evidence, defer: boolean) =>
  e.pass || (defer && e.pending && e.exit === 0 && !!e.report?.visual)

// A task can report one blocking finding. Order by handback, not by assignment or wall clock.
export function findings(g: Goal) {
  return g.tasks.filter(
    (t) =>
      t.verdict === 'changes' &&
      (t.role === 'reviewer' || t.role === 'tester') &&
      !g.tasks.some(
        (r) =>
          r.verdict === 'done' &&
          r.role === t.role &&
          r.repo === t.repo &&
          r.resolves?.includes(t.id) &&
          r.sequence! > t.sequence!,
      ),
  )
}
export function testerProof(g: Goal, task: Task, candidate: string, defer: boolean) {
  const required = g.criteria.flatMap((c, i) =>
    c.proof.startsWith(task.repo + '/') && g.requiredProofs?.includes(c.proof) ? [i + 1] : [],
  )
  const runs = g.evidence.filter(
    (e) => e.by === task.id && e.repo === task.repo && e.check && e.candidate === candidate,
  )
  return (
    required.length > 0 &&
    required.every((n) => {
      const last = runs.findLast((e) => covers(e, n))
      return last && completedCheck(last, defer)
    })
  )
}
export function gaps(g: Goal, candidate: string, defer = false) {
  const missing: string[] = []
  if (!g.writeRepos) return ['Dữ liệu v1: tạo mục tiêu mới để xác minh lại']
  if (g.paused || !g.approved) missing.push('Đang dừng hoặc chờ duyệt')
  if (g.feedback) missing.push('Cần sửa và chụp lại: ' + g.feedback)
  for (const proof of g.interrupted ?? []) missing.push('Cần kiểm lại sau gián đoạn: ' + proof)
  if (g.run) missing.push('Phép kiểm đang chạy hoặc cần đối chiếu')
  if (g.tasks.some((t) => t.parent && !settled(t))) missing.push('Còn việc chưa bàn giao')
  if (g.design && !g.evidence.some((e) => e.kind === 'design' && e.pass)) missing.push('Chưa đọc frame Figma')
  const proof = g.evidence.filter((e) => e.candidate === candidate)
  for (const [i, c] of g.criteria.entries()) {
    if (defer && c.kind === 'manual') continue
    const latest = proof.findLast((e) => covers(e, i + 1))
    if (
      !latest ||
      !completedCheck(latest, defer) ||
      latest.kind !== c.kind ||
      c.assertions?.some(
        (id) => !latest.report?.observations?.some((o) => o.id === id && o.status === 'pass'),
      )
    )
      missing.push(`${i + 1}. ${c.outcome}`)
  }
  const byCheck = new Map(proof.filter((e) => e.check).map((e) => [e.repo + ':' + e.check, e]))
  for (const [name, e] of byCheck)
    if (!completedCheck(e, defer))
      missing.push(
        (e.pending
          ? 'Chờ duyệt ảnh: '
          : e.failure === 'environment'
            ? 'Thiếu môi trường: '
            : 'Kiểm tra chưa đạt: ') + name,
      )
  for (const t of findings(g))
    missing.push(`${t.role === 'tester' ? 'Tester' : 'Reviewer'} yêu cầu sửa: ${t.repo} · ${t.id}`)
  for (const repo of g.repos)
    for (const role of ['tester', 'reviewer'] as const) {
      const tasks = g.tasks.filter((t) => t.role === role && t.repo === repo)
      const lastObjection = Math.max(
        0,
        ...tasks.filter((t) => t.verdict === 'changes').map((t) => t.sequence!),
      )
      if (g.risk !== 'critical' && !lastObjection) continue
      const accepted = tasks.some(
        (t) =>
          t.state === 'reported' &&
          t.verdict === 'done' &&
          t.candidate === candidate &&
          t.sequence! > lastObjection &&
          (role === 'reviewer' || testerProof(g, t, candidate, defer)),
      )
      if (!accepted) missing.push((role === 'tester' ? 'Cần kiểm thử độc lập: ' : 'Cần review: ') + repo)
    }
  return missing
}
export function project(g: Goal, candidate: string, unavailable?: string): View {
  const stale = !!g.closed && !g.rejected && !!candidate && g.decision !== candidate
  const health = g.tasks
    .filter((t) => t.notice || (!settled(t) && (t.state === 'blocked' || Date.now() - t.updated > 900000)))
    .map(
      (t) =>
        `${t.role} · ${t.repo}: ${t.notice || t.report || '15 phút không có tín hiệu; đối chiếu trước khi giao lại'}`,
    )
  const missing = unavailable
    ? [unavailable]
    : g.rejected || (g.closed && !g.reviewLater)
      ? []
      : gaps(g, candidate)
  const failures = g.evidence.filter(
    (e) =>
      e.failure &&
      e.candidate === candidate &&
      g.evidence.findLast((x) => x.candidate === candidate && x.repo === e.repo && x.check === e.check) === e,
  )
  const decisionState = g.rejected
    ? 'cancelled'
    : g.feedback
      ? 'changes-requested'
      : g.closed
        ? g.reviewLater
          ? 'delivered-unreviewed'
          : 'accepted'
        : undefined
  let state: View['state'] = 'open'
  let nextAction = missing[0] || 'Chủ mục tiêu: đối chiếu và kết luận'
  if (g.rejected) {
    state = 'cancelled'
    nextAction = 'Đã hủy, không tự hoàn tác'
  } else if (unavailable || stale) {
    state = g.closed ? 'historical' : 'unverified'
    nextAction = unavailable || 'Chỉ là lịch sử; kiểm lại bản mới'
  } else if (!g.writeRepos && (!g.closed || g.reviewLater)) {
    state = 'unverified'
    nextAction = 'Bản v1: xác minh lại trong Goal mới'
  } else if (g.paused) {
    state = 'paused'
    nextAction = g.run ? 'Đối chiếu tiến trình bị ngắt' : 'Đối chiếu rồi tiếp tục hoặc hủy'
  } else if (g.feedback || findings(g).length || failures.some((e) => e.failure === 'product')) {
    state = 'changes-requested'
    nextAction = g.feedback
      ? 'Chủ mục tiêu: sửa theo phản hồi và chụp lại'
      : 'Xử lý phát hiện rồi xác minh lại'
  } else if (g.closed) {
    state = g.reviewLater ? 'delivered-unreviewed' : 'accepted'
    nextAction = g.reviewLater ? 'Xem bằng chứng và quyết định' : 'Đã nghiệm thu, chưa phát hành'
  } else if (!g.approved) {
    state = 'awaiting-approval'
    nextAction = 'Duyệt phạm vi và phép kiểm'
  } else if (g.run || g.interrupted?.length || failures.length) {
    state = 'unverified'
    if (g.run) nextAction = 'Đang kiểm hoặc cần đối chiếu: ' + g.run.proof
  }
  return { ...g, candidate, health, gaps: missing, stale, unavailable, state, decisionState, nextAction }
}
