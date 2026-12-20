import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { PNG } from 'pngjs'
import { save } from '../quality/snapshot.ts'
import { goalInput } from '../plugin/shared/model.ts'

// Only the local, pinned Console binary receives the token. Do not run commands from mcp.json.
export function reference(raw: string) {
  const url = new URL(goalInput.shape.design.unwrap().parse(raw))
  const nodes = url.searchParams.getAll('node-id')
  if (nodes.length !== 1 || !/^\d+[:-]\d+$/.test(nodes[0])) throw Error('Supply exactly one frame link')
  const fileKey = url.pathname.split('/')[2],
    nodeId = nodes[0].replace('-', ':')
  if (!/^[a-z0-9]+$/i.test(fileKey)) throw Error('Invalid Figma file')
  return { nodeId, fileKey, fileUrl: `https://www.figma.com/design/${fileKey}` }
}
// Keep the complete sanitized tree on disk; send concise measurements to the model.
type Layer = {
  type: string
  name: string
  absoluteBoundingBox?: { width: number; height: number }
  layoutMode?: string
  itemSpacing?: number
  paddingLeft?: number
  paddingTop?: number
  cornerRadius?: number
  style?: { fontFamily?: string; fontSize?: number; fontWeight?: number }
  boundVariables?: unknown
  children?: Layer[]
}
function describe(frame: Layer) {
  const lines: string[] = [],
    bindings = new Set<string>()
  function visit(layer: Layer) {
    const b = layer.absoluteBoundingBox,
      s = layer.style
    if (layer.boundVariables)
      for (const id of JSON.stringify(layer.boundVariables).match(/VariableID:[\w:;-]+/g) ?? [])
        bindings.add(id)
    if (lines.length < 26 && (lines.length < 2 || layer.type === 'TEXT' || layer.layoutMode))
      lines.push(
        [
          layer.name.slice(0, 72),
          b && `${Math.round(b.width)}×${Math.round(b.height)}`,
          layer.layoutMode,
          layer.itemSpacing != null && `gap ${layer.itemSpacing}`,
          layer.paddingLeft != null && `pad L${layer.paddingLeft} T${layer.paddingTop ?? 0}`,
          layer.cornerRadius != null && `r${layer.cornerRadius}`,
          s?.fontFamily && `${s.fontFamily} ${s.fontSize}/${s.fontWeight}`,
        ]
          .filter(Boolean)
          .join(' · '),
      )
    layer.children?.forEach(visit)
  }
  visit(frame)
  return [`${frame.type} · ${bindings.size} biến liên kết (context.json)`, ...lines].join('\n').slice(0, 3900)
}
export async function fetchFrame(link: string, out: string) {
  const { fileKey, nodeId, fileUrl } = reference(link)
  const settings = JSON.parse(readFileSync(join(homedir(), '.pi/agent/mcp.json'), 'utf8'))
  const token = settings.mcpServers?.['figma-console']?.env?.FIGMA_ACCESS_TOKEN
  if (typeof token !== 'string' || !token || /^[!$]/.test(token))
    throw Error('Configure Figma Console in Pi first')
  const mcp = new Client({ name: 'paseo-flow', version: '0.2.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, '../node_modules/figma-console-mcp/dist/local.js')],
    cwd: out,
    env: { FIGMA_TOOLSETS: 'inspect', FIGMA_ACCESS_TOKEN: token, ENABLE_MCP_APPS: 'false' },
    stderr: 'ignore',
  })
  try {
    await mcp.connect(transport, { timeout: 10000 })
    const result = await mcp.callTool(
      { name: 'figma_get_component_for_development', arguments: { fileUrl, nodeId, includeImage: true } },
      undefined,
      { timeout: 32000 },
    )
    if (result.isError || !Array.isArray(result.content) || result.content[0]?.type !== 'text')
      throw Error('Figma MCP refused the frame')
    const data = JSON.parse(result.content[0].text)
    if (data.fileKey !== fileKey || data.nodeId !== nodeId || !data.component || !data.imageUrl)
      throw Error('Missing or wrong frame')
    const url = new URL(data.imageUrl)
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      !/(^|\.)figma\.com$|^figma-[\w-]+\.s3[.-][a-z0-9.-]*amazonaws\.com$/.test(url.hostname)
    )
      throw Error('Unknown asset host')
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000) })
    if (!res.ok || !res.body) throw Error('No asset')
    const chunks: Buffer[] = []
    let size = 0
    for await (const bytes of res.body) {
      size += bytes.length
      if (size > 16 * 1024 * 1024) throw Error('Frame too large')
      chunks.push(Buffer.from(bytes))
    }
    const raw = Buffer.concat(chunks)
    if (raw.readUInt32BE(16) * raw.readUInt32BE(20) > 16000000) throw Error('Select a smaller frame')
    const image = PNG.sync.read(raw),
      scale = Math.max(1, Math.ceil(Math.max(image.width, image.height) / 1600))
    const preview = new PNG({
      width: Math.ceil(image.width / scale),
      height: Math.ceil(image.height / scale),
    })
    for (let y = 0; y < preview.height; y++)
      for (let x = 0; x < preview.width; x++)
        preview.data.writeUInt32BE(
          image.data.readUInt32BE((y * image.width + x) * scale * 4),
          (y * preview.width + x) * 4,
        )
    writeFileSync(join(out, 'design.png'), PNG.sync.write(preview), { mode: 0o600 })
    const context = JSON.stringify(data.component, (_k, v) =>
      typeof v === 'string' && /^https?:/.test(v) ? undefined : v,
    )
    writeFileSync(join(out, 'context.json'), context, { mode: 0o600 })
    save(out, {
      summary: `Figma ${nodeId} · ${describe(JSON.parse(context))}`,
      pictures: [{ file: 'design.png', type: 'design', label: `Figma · ${nodeId}` }],
    })
    console.log('FLOW:design:OK')
  } finally {
    await mcp.close()
  }
}
if (process.argv[1] === import.meta.filename)
  try {
    await fetchFrame(process.env.FLOW_DESIGN!, process.env.FLOW_OUTPUT!)
  } catch {
    console.error(
      'Figma: không đọc được frame. Kiểm tra node, token, quyền đọc và hạn mức; thử frame nhỏ hơn.',
    )
    process.exitCode = 1
  }
