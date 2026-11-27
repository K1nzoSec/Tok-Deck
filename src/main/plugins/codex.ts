// Codex 插件（ChatGPT 订阅）
//   需要用户设置：Codex 的数据文件夹（通常是 C:\Users\用户名\.codex）、Codex 程序 codex.exe（可选）
//   限额：启动官方的 `codex app-server`，用 JSON-RPC 调 account/rateLimits/read（实时）
//         没设置程序或读取失败时，退而使用本地日志里最近一次记录的限额
//   token 用量：读数据文件夹里 sessions\ 下的本地日志
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { QuotaWindow } from '../../shared/types'
import { appxInstallLocation } from '../core/cli'
import { scanUsage, type LineParser } from '../core/logs'
import { definePlugin, errorMessage, NeedsSetupError, requirePath, type FetchResult, type PluginContext } from './types'
import { clampPercent, windowLabel } from './util'

const DATA_DIR_HINT = '请选择 Codex 的数据文件夹：通常是 C:\\Users\\你的用户名\\.codex，里面有一个 sessions 文件夹。'

/** 猜数据文件夹的位置，只用来帮用户预先填好 */
function guessDataDir(): string | undefined {
  const candidates = [process.env.CODEX_HOME, path.join(os.homedir(), '.codex')]
  return candidates.find((dir) => dir && fs.existsSync(dir))
}

/** 猜 codex.exe 的位置：PATH 里、Microsoft Store 版的安装目录、npm 全局安装的包里 */
async function guessExe(): Promise<string | undefined> {
  const candidates: string[] = []
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) candidates.push(path.join(dir, 'codex.exe'))
  const storeDir = await appxInstallLocation('OpenAI.Codex')
  if (storeDir) candidates.push(path.join(storeDir, 'app', 'resources', 'codex.exe'))
  candidates.push(...npmCodexCandidates())
  return candidates.find((file) => fs.existsSync(file))
}

const PLAN_NAMES: Record<string, string> = {
  free: 'ChatGPT Free',
  go: 'ChatGPT Go',
  plus: 'ChatGPT Plus',
  pro: 'ChatGPT Pro',
  team: 'ChatGPT Team',
  business: 'ChatGPT Business',
  enterprise: 'ChatGPT Enterprise'
}
const planName = (plan?: string) => (plan ? (PLAN_NAMES[plan.toLowerCase()] ?? `ChatGPT ${plan}`) : undefined)

// ── 限额 ────────────────────────────────────────────────────────
// app-server 返回驼峰命名（usedPercent），日志里是下划线命名（used_percent），两种都认
interface RawWindow {
  usedPercent?: number
  used_percent?: number
  windowDurationMins?: number
  window_minutes?: number
  resetsAt?: number
  resets_at?: number
}
interface RawLimit {
  limitId?: string
  limit_id?: string
  limitName?: string | null
  limit_name?: string | null
  primary?: RawWindow | null
  secondary?: RawWindow | null
  planType?: string
  plan_type?: string
}

function toQuotas(limits: Record<string, RawLimit>): { quotas: QuotaWindow[]; plan?: string } {
  const quotas: QuotaWindow[] = []
  let plan: string | undefined
  for (const [limitId, limit] of Object.entries(limits)) {
    plan ??= planName(limit.planType ?? limit.plan_type)
    const name = limit.limitName ?? limit.limit_name
    const prefix = name ? `${name} · ` : limitId === 'codex' ? '' : `${limitId} · `
    for (const [slot, window] of [
      ['primary', limit.primary],
      ['secondary', limit.secondary]
    ] as const) {
      const used = window?.usedPercent ?? window?.used_percent
      if (!window || typeof used !== 'number') continue
      const resetsAt = (window.resetsAt ?? window.resets_at ?? 0) * 1000 || undefined
      // 日志里的旧记录可能早就过了重置时间，那时的百分比已经不算数了
      const alreadyReset = resetsAt !== undefined && resetsAt < Date.now()
      quotas.push({
        id: `${limitId}-${slot}`,
        label: prefix + windowLabel(window.windowDurationMins ?? window.window_minutes) + (alreadyReset ? '（已重置）' : ''),
        usedPercent: alreadyReset ? 0 : clampPercent(used),
        resetsAt: alreadyReset ? undefined : resetsAt
      })
    }
  }
  return { quotas, plan }
}

/** 用 npm 全局安装的 Codex（npm i -g @openai/codex）：真正的 codex.exe 在包里的 vendor 文件夹下 */
function npmCodexCandidates(): string[] {
  const root = path.join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@openai', 'codex')
  try {
    return (fs.readdirSync(root, { recursive: true }) as string[])
      .filter((rel) => path.basename(rel).toLowerCase() === 'codex.exe')
      .map((rel) => path.join(root, rel))
  } catch {
    return [] // 没用 npm 装过
  }
}

async function readLiveLimits(ctx: PluginContext, exe: string) {
  const rpc = ctx.cli.jsonRpc(exe, ['app-server'])
  try {
    // 刚开机或应用刚启动时，codex 第一次启动可能要十几秒，所以多等一会儿
    await rpc.request(
      'initialize',
      {
        clientInfo: { name: 'tokdeck', title: 'TokDeck', version: app.getVersion() },
        capabilities: { experimentalApi: true }
      },
      30_000
    )
    rpc.notify('initialized', {})
    const result = await rpc.request<{
      rateLimits?: RawLimit
      rateLimitsByLimitId?: Record<string, RawLimit>
    }>('account/rateLimits/read', {}, 20_000)
    const byId = result.rateLimitsByLimitId ?? (result.rateLimits ? { codex: result.rateLimits } : {})
    return toQuotas(byId)
  } finally {
    rpc.close()
  }
}

/** 备用方案：从最近的会话日志里找最后一次记录的限额 */
async function readLimitsFromLogs(dataDir: string): Promise<{ quotas: QuotaWindow[]; plan?: string; at: number } | null> {
  const root = path.join(dataDir, 'sessions')
  let files: string[]
  try {
    files = (await fs.promises.readdir(root, { recursive: true }))
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => path.join(root, f))
  } catch {
    return null
  }
  const newest = files
    .map((f) => ({ f, m: fs.statSync(f).mtimeMs }))
    .sort((a, b) => b.m - a.m)
    .slice(0, 3)
  for (const { f } of newest) {
    const lines = (await fs.promises.readFile(f, 'utf8')).split('\n').reverse()
    for (const line of lines) {
      if (!line.includes('"rate_limits"')) continue
      try {
        const rec = JSON.parse(line)
        const limits = rec.payload?.rate_limits as RawLimit | undefined
        if (!limits?.primary) continue
        const { quotas, plan } = toQuotas({ [limits.limit_id ?? 'codex']: limits })
        if (quotas.length) return { quotas, plan, at: Date.parse(rec.timestamp) }
      } catch {
        // 跳过坏行
      }
    }
  }
  return null
}

// ── token 用量 ──────────────────────────────────────────────────
// token_count 记录的是这个会话的"累计值"，所以要用这一条减去上一条
function createParser(): LineParser {
  let model = 'unknown'
  let previous = { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0 }
  return (rec) => {
    if (rec?.type === 'turn_context' && typeof rec.payload?.model === 'string') {
      model = rec.payload.model
      return null
    }
    if (rec?.type !== 'event_msg' || rec.payload?.type !== 'token_count') return null
    const total = rec.payload.info?.total_token_usage
    if (!total) return null

    const input = (total.input_tokens ?? 0) - previous.input_tokens
    const cached = (total.cached_input_tokens ?? 0) - previous.cached_input_tokens
    const cacheWrite = (total.cache_write_input_tokens ?? 0) - previous.cache_write_input_tokens
    const output = (total.output_tokens ?? 0) - previous.output_tokens
    previous = {
      input_tokens: total.input_tokens ?? 0,
      cached_input_tokens: total.cached_input_tokens ?? 0,
      cache_write_input_tokens: total.cache_write_input_tokens ?? 0,
      output_tokens: total.output_tokens ?? 0
    }
    if (input < 0 || output < 0 || (input === 0 && output === 0)) return null
    return {
      ts: Date.parse(rec.timestamp),
      model,
      // OpenAI 的 input_tokens 里已经包含了缓存命中的部分，这里拆开算
      input: Math.max(0, input - cached),
      cacheRead: Math.max(0, cached),
      cacheWrite: Math.max(0, cacheWrite),
      output
    }
  }
}

export default definePlugin({
  id: 'codex',
  name: 'Codex',
  category: 'subscription',
  description: 'ChatGPT 订阅里的 Codex。限额通过官方 codex app-server 实时读取；token 来自本地会话日志。',
  fields: [
    {
      key: 'dataDir',
      label: 'Codex 数据文件夹',
      kind: 'folder',
      placeholder: 'C:\\Users\\你的用户名\\.codex',
      help: '通常是 C:\\Users\\你的用户名\\.codex，里面有一个 sessions 文件夹。'
    },
    {
      key: 'exePath',
      label: 'Codex 程序（codex.exe）',
      kind: 'file',
      extensions: ['exe'],
      optional: true,
      help: '用来读取实时限额。命令行版在你安装 Codex 的位置；Microsoft Store 版的位置无法手动浏览，请点"重新查找"自动填好。不填时只显示日志里记录的限额。'
    }
  ],
  autoDetect: true,
  singleton: true,
  executables: ['codex'],

  async detect() {
    const dataDir = guessDataDir()
    const exePath = await guessExe()
    const settings: Record<string, string> = {}
    if (dataDir) settings.dataDir = dataDir
    if (exePath) settings.exePath = exePath
    if (dataDir && exePath) return { found: true, summary: '找到了 Codex 的数据文件夹和程序', settings }
    if (dataDir) return { found: true, summary: '找到了 Codex 的数据文件夹，没找到 codex.exe（不影响 token 统计）', settings }
    return { found: false, summary: '没找到 Codex 的数据文件夹', settings }
  },

  async fetch(ctx) {
    const dataDir = requirePath(ctx.settings.dataDir, ' Codex 的数据文件夹', DATA_DIR_HINT)
    const result: FetchResult = { notes: [] }

    const exe = ctx.settings.exePath?.trim()
    let liveError: string | undefined
    if (!exe) {
      liveError = '没有设置 Codex 程序位置'
    } else if (!fs.existsSync(exe)) {
      throw new NeedsSetupError(`找不到 Codex 程序：${exe}。请在下面重新选择 codex.exe，或者清空这一项。`)
    } else if (path.basename(exe).toLowerCase() !== 'codex.exe') {
      throw new NeedsSetupError(`"${path.basename(exe)}" 不是 Codex 程序，请选择 codex.exe。`)
    } else {
      try {
        const live = await readLiveLimits(ctx, exe)
        result.quotas = live.quotas
        result.plan = live.plan
        result.quotaUpdatedAt = Date.now()
      } catch (err) {
        liveError = errorMessage(err)
      }
    }

    if (!result.quotas?.length) {
      const fromLogs = await readLimitsFromLogs(dataDir)
      if (fromLogs) {
        result.quotas = fromLogs.quotas
        result.plan = fromLogs.plan
        result.quotaUpdatedAt = fromLogs.at
        result.notes!.push(`没能读到实时限额（${liveError}），显示的是日志里最近一次记录的限额。`)
      } else if (liveError) {
        result.notes!.push(`没能读到限额：${liveError}。`)
      }
    }

    result.tokens = await scanUsage({
      roots: [path.join(dataDir, 'sessions'), path.join(dataDir, 'archived_sessions')],
      mustContainAny: ['"token_count"', '"turn_context"'],
      createParser
    })
    if (!result.tokens) result.notes!.push(`这个文件夹里没有 Codex 的会话日志（${dataDir}\\sessions）。如果选错了文件夹，请在下面的设置里重新选择。`)
    return result
  }
})
