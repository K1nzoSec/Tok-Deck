// ─────────────────────────────────────────────────────────────
// 扫描本地日志（.jsonl：每行一个 JSON），统计 token 用量。
//
// Claude Code 和 Codex 每次对话都会把用量写进本地日志，
// 我们只需要把它们读出来加总，不需要任何密钥，也不联网。
//
// 为了快：
//   - 只看最近 31 天改动过的文件；
//   - 已经读过、而且大小和修改时间都没变的文件，直接用上次的结果；
//   - 一行里连关键字都没有，就不去解析它。
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { TokenCounts, TokenStats } from '../../shared/types'

/** 一次模型调用的用量 */
export interface UsageEvent {
  ts: number
  model: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** 去重用：同一次调用可能被写进日志好几次 */
  key?: string
}

/** 把一行日志变成用量记录；不是用量的行返回 null */
export type LineParser = (record: any) => UsageEvent | null

export interface LogSource {
  roots: string[]
  /** 一行里至少包含其中一个关键字才解析 */
  mustContainAny: string[]
  /** 每个文件用一个新的解析器（解析器可以记住文件里前面读到的东西） */
  createParser: () => LineParser
}

const DAY = 24 * 60 * 60 * 1000
const fileCache = new Map<string, { size: number; mtimeMs: number; events: UsageEvent[] }>()

function startOfLocalDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function localDateKey(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

async function findJsonlFiles(roots: string[], sinceMs: number): Promise<string[]> {
  const result: string[] = []
  for (const root of roots) {
    let entries: string[]
    try {
      entries = await fs.promises.readdir(root, { recursive: true })
    } catch {
      continue // 文件夹不存在
    }
    for (const rel of entries) {
      if (!rel.endsWith('.jsonl')) continue
      const full = path.join(root, rel)
      try {
        if ((await fs.promises.stat(full)).mtimeMs >= sinceMs) result.push(full)
      } catch {
        // 文件刚好被删了
      }
    }
  }
  return result
}

async function parseFile(file: string, source: LogSource): Promise<UsageEvent[]> {
  const parse = source.createParser()
  const events: UsageEvent[] = []
  const lines = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })
  for await (const line of lines) {
    if (!source.mustContainAny.some((k) => line.includes(k))) continue
    let record: unknown
    try {
      record = JSON.parse(line)
    } catch {
      continue // 最后一行可能正在写，还不完整
    }
    const event = parse(record)
    if (event && Number.isFinite(event.ts)) events.push(event)
  }
  return events
}

/** 扫描日志并汇总（近 30 天明细 + 近 365 天热力图）；一个日志文件都没有时返回 undefined */
export async function scanUsage(source: LogSource, now = Date.now()): Promise<TokenStats | undefined> {
  const since30d = startOfLocalDay(now) - 29 * DAY
  const sinceYear = startOfLocalDay(now) - 364 * DAY
  const files = await findJsonlFiles(source.roots, sinceYear)
  if (files.length === 0) return undefined

  const events: UsageEvent[] = []
  for (const file of files) {
    const stat = await fs.promises.stat(file)
    const cached = fileCache.get(file)
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
      events.push(...cached.events)
      continue
    }
    const parsed = await parseFile(file, source)
    fileCache.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, events: parsed })
    events.push(...parsed)
  }
  return summarize(events, since30d, now, sinceYear)
}

const emptyCounts = (): TokenCounts => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 })

function add(target: TokenCounts, e: UsageEvent) {
  target.input += e.input
  target.output += e.output
  target.cacheRead += e.cacheRead
  target.cacheWrite += e.cacheWrite
  target.total += e.input + e.output + e.cacheRead + e.cacheWrite
}

export function summarize(events: UsageEvent[], since: number, now = Date.now(), heatmapSince = since): TokenStats {
  const todayStart = startOfLocalDay(now)
  const today = emptyCounts()
  const last30d = emptyCounts()
  const byModel = new Map<string, TokenCounts>()
  const daily = new Map<string, number>()
  const heatmap: Record<string, number> = {}
  for (let t = since; t <= now; t += DAY) daily.set(localDateKey(t), 0)

  const seen = new Set<string>()
  for (const e of events) {
    if (e.ts < heatmapSince) continue
    if (e.key) {
      if (seen.has(e.key)) continue
      seen.add(e.key)
    }
    const total = e.input + e.output + e.cacheRead + e.cacheWrite
    const day = localDateKey(e.ts)
    if (total > 0) heatmap[day] = (heatmap[day] ?? 0) + total

    if (e.ts < since) continue
    add(last30d, e)
    if (e.ts >= todayStart) add(today, e)
    if (!byModel.has(e.model)) byModel.set(e.model, emptyCounts())
    add(byModel.get(e.model)!, e)
    daily.set(day, (daily.get(day) ?? 0) + total)
  }

  return {
    today,
    last30d,
    byModel: [...byModel.entries()]
      .map(([model, counts]) => ({ model, counts }))
      .sort((a, b) => b.counts.total - a.counts.total),
    daily: [...daily.entries()].map(([date, total]) => ({ date, total })),
    heatmap
  }
}
