import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { join, dirname } from 'node:path'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { z } from 'zod'
import { hash } from '../plugin/server/repo.ts'
import type { Picture } from '../plugin/shared/model.ts'
import { start, save } from './snapshot.ts'

const require = createRequire(import.meta.url)
export type Scene = {
  path: string
  ready: string
  widths: number[]
  theme?: 'light' | 'dark'
  trace?: boolean
  video?: boolean
}
export async function preview(repo: string, cwd: string) {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = String((server.address() as { port: number }).port)
  await new Promise<void>((r) => server.close(() => r()))
  const web = repo === 'web'
  if (!web) {
    const build = start(cwd, [join(cwd, 'node_modules/.bin/vite'), 'build'])
    try {
      if ((await build.done) !== 0) throw Error('Central build failed: ' + build.log().slice(-650))
    } finally {
      await build.stop()
    }
  }
  const args = web
    ? ['next', 'dev', '--webpack', '-H', '127.0.0.1', '-p', port]
    : ['vite', 'preview', '--host', '127.0.0.1', '--strictPort', '--port', port]
  const app = start(cwd, [join(cwd, 'node_modules/.bin', args[0]), ...args.slice(1)], {
    NEXT_PUBLIC_PREVIEW: '1',
    GATEWAY_URL: 'http://127.0.0.1:1',
    CENTER_DEV_API_TARGET: 'http://127.0.0.1:1',
  })
  const origin = 'http://127.0.0.1:' + port
  for (let i = 0; i < 100 && app.child.exitCode === null; i++) {
    if (/ready in|local:\s+http/i.test(app.log().replace(/\x1b\[[0-9;]*m/g, ''))) return { origin, app }
    await delay(200)
  }
  await app.stop()
  throw Error('Preview did not start: ' + app.log().slice(-800))
}
export async function capture(origin: string, scene: Scene, out: string, repo: string, name: string) {
  const url = new URL(scene.path, origin)
  if (url.origin !== origin || !['127.0.0.1', 'localhost'].includes(url.hostname))
    throw Error('Local preview only')
  const root = dirname(out),
    theme = scene.theme ?? 'light'
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const key = hash(
    JSON.stringify([
      repo,
      name,
      scene.path,
      scene.ready,
      scene.widths,
      theme,
      browser.version(),
      process.platform,
      process.arch,
    ]),
  )
  const index = join(root, key + '.json')
  const pictures: { file: string; label: string; type: Picture['type'] }[] = [],
    lines: string[] = [],
    failures: string[] = []
  const put = (file: string, bytes: Buffer, label: string, type: Picture['type']) => {
    writeFileSync(join(out, file), bytes, { mode: 0o600 })
    pictures.push({ file, label, type })
  }
  let match = false,
    previous: string | null = null
  try {
    const baseline: { id: string; pictures: Picture[] } | null = existsSync(index)
      ? JSON.parse(readFileSync(index, 'utf8'))
      : null
    previous = baseline?.id ?? null
    match = !!baseline
    for (const width of scene.widths) {
      const height =
        ({ 360: 800, 390: 844, 430: 932, 768: 1024, 1280: 800, 1920: 1080 } as Record<number, number>)[
          width
        ] ?? 900
      const ctx = await browser.newContext({
        viewport: { width, height },
        colorScheme: theme,
        reducedMotion: 'reduce',
        deviceScaleFactor: 1,
        locale: 'vi-VN',
        timezoneId: 'Asia/Ho_Chi_Minh',
        serviceWorkers: 'block',
        hasTouch: width < 600,
        recordVideo: scene.video ? { dir: out } : undefined,
      })
      if (scene.trace) await ctx.tracing.start({ screenshots: true, snapshots: true })
      const page = await ctx.newPage()
      try {
        const errors: number[] = []
        page.on('response', (res) => {
          if (
            res.status() >= 400 &&
            ['document', 'script', 'image', 'stylesheet', 'font'].includes(res.request().resourceType())
          )
            errors.push(res.status())
        })
        await ctx.route('**/*', (route) => {
          const req = route.request(),
            target = new URL(req.url())
          if (
            target.origin !== origin ||
            !['GET', 'HEAD'].includes(req.method()) ||
            /^\/(auth|admin|v1|public)\//.test(target.pathname)
          )
            return route.abort()
          return route.continue()
        })
        page.on('pageerror', () => failures.push(`${width}: JavaScript error`))
        const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 })
        if (!response?.ok() || new URL(page.url()).pathname !== url.pathname)
          throw Error('Unexpected route or HTTP ' + response?.status())
        await page.locator(scene.ready).first().waitFor({ state: 'visible', timeout: 18000 })
        await page.addStyleTag({
          content:
            'nextjs-portal {display:none !important} * {caret-color:transparent!important;scroll-behavior:auto!important}',
        })
        await page.evaluate(async () => {
          await document.fonts.ready
          await Promise.all(
            [...document.images].map(async (i) => {
              i.loading = 'eager'
              await i.decode()
            }),
          )
        })
        const metrics = await page.evaluate(() => ({
          elements: [
            ...document.querySelectorAll(
              'h1,main,button,[role=button],a[href],input,[data-template],[data-slot=auth-card]',
            ),
          ]
            .slice(0, 16)
            .map((el) => {
              const { x, y, width, height } = el.getBoundingClientRect(),
                s = getComputedStyle(el)
              return {
                tag: el.tagName,
                x,
                y,
                width,
                height,
                font: s.fontFamily,
                size: s.fontSize,
                weight: s.fontWeight,
                line: s.lineHeight,
                color: s.color,
                background: s.backgroundColor,
                padding: s.padding,
                gap: s.gap,
                radius: s.borderRadius,
              }
            }),
          overflow: document.documentElement.scrollWidth - innerWidth,
          title: document.title,
          headings: document.querySelectorAll('h1').length,
          font: getComputedStyle(document.body).fontFamily,
          height: document.documentElement.scrollHeight,
          text: document.body.innerText.trim().length,
          navigationMs: performance.getEntriesByType('navigation')[0]?.duration,
        }))
        if (!metrics.text || metrics.overflow > 1 || /404|not found|application error/i.test(metrics.title))
          failures.push(`${width}: empty, error or overflow ${metrics.overflow}px`)
        await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
        const issues = await page.evaluate(async () => {
          const a = (window as unknown as { axe: typeof import('axe-core') }).axe
          const result = await a.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
          })
          return result.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            count: v.nodes.length,
            target: String(v.nodes[0]?.target).slice(0, 90),
          }))
        })
        const severe = issues.filter((x) => ['critical', 'serious'].includes(x.impact ?? ''))
        if (severe.length) failures.push(`${width}: ${severe.map((x) => x.id + ' ' + x.target).join(', ')}`)
        if (metrics.height * width > 10000000) throw Error('Page too tall: choose a smaller preview state')
        const shot = () =>
          page.screenshot({ animations: 'disabled', caret: 'hide', fullPage: true, timeout: 10000 })
        let bytes = await shot(),
          stable = false
        for (let i = 0; i < 4; i++) {
          await delay(150)
          const next = await shot()
          if (bytes.equals(next)) {
            stable = true
            break
          }
          bytes = next
        }
        if (!stable) failures.push(`${width}: unstable image`)
        if (errors.length) failures.push(`${width}: HTTP ${errors.join(',')}`)
        const focus: string[] = []
        for (let i = 0; i < Math.min(metrics.elements.length, 5); i++) {
          await page.keyboard.press('Tab')
          const step = await page.evaluate(() => {
            const el = document.activeElement
            if (!el || el === document.body) return null
            const box = el.getBoundingClientRect()
            return {
              tag: el.tagName,
              visible: box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight,
            }
          })
          if (!step) break
          focus.push(step.tag + (step.visible ? '' : '?'))
        }
        const file = `actual-${width}.png`,
          label = `${width}×${height} · ${theme}`
        put(file, bytes, `Hiện tại · ${label}`, 'actual')
        const prev = baseline?.pictures.find((p) => p.file === file)
        let delta = 'chưa có ảnh chuẩn'
        if (prev && baseline) {
          const old = readFileSync(join(root, z.uuid().parse(baseline.id), file))
          if (hash(old) !== prev.sha) throw Error('Baseline corrupted')
          put(`baseline-${width}.png`, old, `Chuẩn · ${label}`, 'baseline')
          const a = PNG.sync.read(old),
            b = PNG.sync.read(bytes)
          if (a.width !== b.width || a.height !== b.height) {
            match = false
            delta = `${a.width}×${a.height} → ${b.width}×${b.height}`
          } else {
            const diff = new PNG({ width: a.width, height: a.height })
            const pixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 })
            delta = `${pixels} px khác`
            if (pixels) {
              match = false
              put(`diff-${width}.png`, PNG.sync.write(diff), `Sai lệch · ${label}`, 'diff')
            }
          }
        } else match = false
        const layout = metrics.elements
          .slice(0, 4)
          .map(
            (e) =>
              `${e.tag} ${Math.round(e.width)}×${Math.round(e.height)} ${e.size}/${e.weight} pad ${e.padding} gap ${e.gap} r${e.radius}`,
          )
          .join(' · ')
        lines.push(
          `${label}: ${delta}, tràn ${metrics.overflow}px, h1=${metrics.headings}, Tab: ${focus.join('→') || '—'}, axe: ${issues.map((i) => i.id + '×' + i.count).join(', ') || '0'}\n${metrics.font.split(',')[0]} · ${layout}`,
        )
        writeFileSync(
          join(out, `audit-${width}.json`),
          JSON.stringify({ metrics, issues, errors, focus, scene, browser: browser.version() }),
        )
      } finally {
        if (scene.trace) await ctx.tracing.stop({ path: join(out, `trace-${width}.zip`) })
        await ctx.close()
        const video = page.video()
        if (video) {
          await video.saveAs(join(out, `preview-${width}.webm`))
          await video.delete()
        }
      }
    }
  } finally {
    await browser.close()
  }
  save(out, {
    summary: [...failures, ...lines].join('\n').slice(0, 3999),
    pictures,
    visual: { key, match, previous },
  })
  if (failures.length) throw Error(failures.join('; '))
}
