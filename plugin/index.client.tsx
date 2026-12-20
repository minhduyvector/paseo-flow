import { useState, useEffect, useRef } from 'react'
import { Pressable, ScrollView, Text, View, TextInput, Image } from 'react-native'
import {
  useRpc,
  type PluginWorkspacePanelProps,
  type PluginClientContribution,
} from '@getpaseo/plugin/client'
import type { z } from 'zod'
import { panel, imageRpc } from './shared/rpc.ts'
import { models, thinking, type Board, type Report, type controls } from './shared/model.ts'

function Gallery({
  report,
  goal,
  workspace,
  color,
}: {
  report: Report
  goal: string
  workspace: string
  color: string
}) {
  const load = useRpc(imageRpc)
  const [images, setImages] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [selected, select] = useState('')
  async function show(file: string) {
    if (selected === file) {
      select('')
      return
    }
    select(file)
    setError('')
    if (images[file]) return
    try {
      const data = await load({ goal, workspace, bundle: report.id, file })
      setImages((prev) => ({ ...prev, [file]: 'data:image/png;base64,' + data }))
    } catch (e) {
      setError(String(e))
    }
  }
  const picture = report.pictures.find((p) => p.file === selected)
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {report.pictures.map((p) => (
          <Pressable
            key={p.file}
            accessibilityRole="button"
            onPress={() => show(p.file)}
            style={{
              borderRadius: 6,
              borderWidth: 1,
              borderColor: color,
              padding: 8,
              opacity: p.file === selected ? 1 : 0.72,
            }}
          >
            <Text style={{ color }}>{p.label}</Text>
          </Pressable>
        ))}
      </View>
      {picture &&
        (images[selected] ? (
          <ScrollView maximumZoomScale={4} horizontal>
            <Image
              accessibilityLabel={picture.label}
              source={{ uri: images[selected] }}
              resizeMode="contain"
              style={{ width: picture.width, height: picture.height }}
            />
          </ScrollView>
        ) : (
          <Text style={{ color }}>{error || 'Đang tải ảnh…'}</Text>
        ))}
    </View>
  )
}
function Dashboard({ host, workspaceId, theme, navigation }: PluginWorkspacePanelProps) {
  const c = theme.colors,
    call = useRpc(panel)
  const [b, show] = useState<Board>(),
    [error, warn] = useState(''),
    [busy, setBusy] = useState(false),
    [notes, setNotes] = useState<Record<string, string>>({})
  const mounted = useRef(false),
    pending = useRef(false)
  const open = (id: string) => navigation?.openAgent?.({ serverId: host.id, agentId: id })
  async function run(cmd: Omit<z.input<typeof controls>, 'workspace'>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    warn('')
    try {
      const result = await call({ ...cmd, workspace: workspaceId })
      if (!mounted.current) return
      show(result.board)
      if (result.agent) open(result.agent)
    } catch (e) {
      if (mounted.current) warn(String(e))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }
  useEffect(() => {
    mounted.current = true
    void run({ action: 'board' })
    return () => {
      mounted.current = false
    }
  }, [])
  const btn = (label: string, action: () => void) => (
    <Pressable
      disabled={busy}
      onPress={action}
      accessibilityRole="button"
      style={{ padding: 9, borderRadius: 8, backgroundColor: c.surface2, opacity: busy ? 0.6 : 1 }}
    >
      <Text style={{ color: c.foreground, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  )
  const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 7 } as const
  const line = (value: string, bad = false) => (
    <Text selectable style={{ color: bad ? c.statusDanger : c.foregroundMuted }}>
      {value}
    </Text>
  )
  return (
    <ScrollView
      style={{ backgroundColor: c.surface0 }}
      contentContainerStyle={{ padding: 18, gap: 12, maxWidth: 1040, width: '100%', alignSelf: 'center' }}
    >
      <Text style={{ color: c.foreground, fontSize: 23, fontWeight: '700' }}>
        Paseo Flow · {b?.repo ?? host.label}
      </Text>
      <View style={row}>
        {btn('Làm mới', () => run({ action: 'board' }))}
        {b && btn('+ Supervisor', () => run({ action: 'supervisor' }))}
        {b && btn('+ Lead', () => run({ action: 'lead' }))}
      </View>
      {error ? line(error, true) : null}
      {b && line(`Repo: ${b.repos.join(', ')} · Phép kiểm: ${b.checks.join(', ') || 'chưa cấu hình'}`)}
      {b?.sessions.map((s) => (
        <View key={s.id}>{btn(`Mở ${s.role} · ${s.id.slice(0, 8)}`, () => open(s.id))}</View>
      ))}
      {b?.goals.map((g) => {
        const owner = g.tasks[0].workspace === workspaceId
        const base = { goal: g.id, candidate: g.candidate }
        const canReview = owner && !g.paused && (!g.closed || (g.reviewLater && !g.stale))
        const pending = g.evidence.filter(
          (e) =>
            e.pending &&
            e.candidate === g.candidate &&
            g.evidence.findLast((v) => v.criterion === e.criterion && v.candidate === g.candidate) === e,
        )
        const state = g.rejected
          ? 'Đã hủy'
          : g.closed
            ? g.stale
              ? 'Bản hiện tại đã thay đổi'
              : g.reviewLater
                ? 'Đã bàn giao · chưa nghiệm thu'
                : 'Đã nghiệm thu'
            : g.paused
              ? 'Đã dừng'
              : !g.approved
                ? 'Chờ duyệt'
                : g.gaps.length
                  ? pending.length
                    ? g.autonomous
                      ? 'Đang làm · ảnh xem sau'
                      : 'Chờ duyệt ảnh'
                    : 'Chưa đạt'
                  : 'Chờ kết luận'
        return (
          <View key={g.id} style={{ backgroundColor: c.surface1, padding: 14, gap: 10, borderRadius: 10 }}>
            <Text selectable style={{ color: c.foreground, fontSize: 17, fontWeight: '600' }}>
              {g.request}
            </Text>
            {line(
              `${state} · ${g.risk} · ${g.repos.join(', ')} · ${g.candidate.slice(0, 12)} · ${Math.round(((g.closed ?? Date.now()) - g.created) / 60000)} phút`,
            )}
            {g.design ? line('Figma · chỉ đọc: ' + g.design) : null}
            {line(
              'Phạm vi ghi: ' +
                (g.changes ? b.grants.filter((x) => g.repos.includes(x.split(':')[0])).join(' · ') : 'không'),
            )}
            {g.criteria.map((item, i) => {
              const k = g.id + ':' + i,
                proof = g.evidence.findLast((e) => e.criterion === i + 1 && e.candidate === g.candidate)
              return (
                <View key={k} style={{ gap: 6 }}>
                  {line(
                    `${proof?.pass ? '✓' : proof?.pending ? '◷' : proof ? '✗' : '○'} ${i + 1}. ${item.outcome} · ${item.kind} · ${item.proof}`,
                  )}
                  {canReview &&
                  g.approved &&
                  !proof &&
                  item.kind === 'manual' &&
                  (!g.design ||
                    (!pending.length && g.evidence.some((e) => e.kind === 'design' && e.pass))) ? (
                    <>
                      <TextInput
                        value={notes[k] ?? ''}
                        placeholder="Môi trường, thao tác và kết quả đã quan sát"
                        placeholderTextColor={c.foregroundMuted}
                        style={{ color: c.foreground, padding: 8 }}
                        onChangeText={(s) => setNotes({ ...notes, [k]: s })}
                      />
                      {btn('Tôi đã kiểm chứng', () =>
                        run({ ...base, action: 'confirm', note: notes[k], criterion: i + 1 }),
                      )}
                    </>
                  ) : null}
                </View>
              )
            })}
            {g.health.length ? line(g.health.join('\n'), true) : null}
            {(!g.closed || g.reviewLater) && g.gaps.length ? line(g.gaps.join('\n')) : null}
            {g.tasks.map((t) => (
              <View key={t.id} style={{ gap: 4 }}>
                <View style={row}>
                  {btn(`${t.role} · ${t.repo} · ${t.state}`, () => open(t.id))}
                  {owner && g.closed && t.parent
                    ? btn('Lưu trữ phiên con', () => run({ ...base, action: 'archive', task: t.id }))
                    : null}
                </View>
                {line(
                  `${models[t.role]} · ${thinking(t.role)} · ${t.turns} lượt · token gần nhất: ${t.tokens || '—'}${t.cost == null ? '' : ' · $' + t.cost}`,
                )}
                {line(t.outcome)}
                {t.report ? line(t.report) : null}
              </View>
            ))}
            {g.evidence
              .filter((e) => e.kind === 'design' || e.candidate === g.candidate || g.closed)
              .map((e, i) => {
                const r = e.report
                const reviewable = canReview && r && pending.includes(e)
                return (
                  <View key={r?.id ?? i} style={{ gap: 6 }}>
                    {line(
                      `${e.kind !== 'design' && e.candidate !== g.candidate ? '[bản cũ] ' : ''}${e.repo} · ${e.kind} · ${e.result}${e.report ? '\nBằng chứng · ' + e.report.id : ''}`,
                      !e.pass && !e.pending,
                    )}
                    {r?.pictures.length ? (
                      <Gallery report={r} workspace={workspaceId} goal={g.id} color={c.foreground} />
                    ) : null}
                    {r && reviewable ? (
                      <>
                        {line(
                          'Xem đủ các kích thước trước khi duyệt. Nếu sai, yêu cầu sửa; không cập nhật chuẩn.',
                        )}
                        <TextInput
                          value={notes[r.id] ?? ''}
                          placeholder="Lý do chấp nhận thay đổi giao diện"
                          placeholderTextColor={c.foregroundMuted}
                          style={{ color: c.foreground, padding: 8 }}
                          onChangeText={(v) => setNotes({ ...notes, [r.id]: v })}
                        />
                        {btn('Duyệt ảnh hiện tại làm chuẩn', () =>
                          run({ ...base, action: 'baseline', bundle: r.id, note: notes[r.id] }),
                        )}
                      </>
                    ) : null}
                  </View>
                )
              })}
            {owner && !g.closed ? (
              <View style={row}>
                {!g.approved && !g.paused
                  ? btn(g.changes ? 'Duyệt sửa và kiểm thử' : 'Duyệt đọc thiết kế / kiểm thử', () =>
                      run({ ...base, action: 'approve' }),
                    )
                  : null}
                {!g.paused ? (
                  btn('Dừng quyền Flow', () => run({ ...base, action: 'pause' }))
                ) : (
                  <>
                    {btn('Tiếp tục', () => run({ ...base, action: 'resume' }))}
                    {btn('Thay phiên chủ', () => run({ ...base, action: 'takeover' }))}
                    {btn('Hủy mục tiêu', () => run({ ...base, action: 'cancel' }))}
                  </>
                )}
              </View>
            ) : null}
          </View>
        )
      })}
    </ScrollView>
  )
}
function Screen(props: PluginWorkspacePanelProps) {
  return <Dashboard key={props.host.id + ':' + props.workspaceId} {...props} />
}
export default function contribute(client: Parameters<PluginClientContribution>[0]) {
  const off = client.addWorkspacePanel({
    id: 'flow',
    title: 'Paseo Flow',
    icon: 'Workflow',
    context: 'workspace',
    Component: Screen,
  })
  const command = client.addCommandCenterItem({
    id: 'flow-open',
    title: 'Open Paseo Flow',
    icon: 'Workflow',
    context: 'workspace',
    keywords: ['supervisor', 'lead', 'flow'],
    onSelect: ({ openPanel }) => openPanel('flow'),
  })
  return () => {
    off()
    command()
  }
}
