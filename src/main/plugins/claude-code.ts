// Claude Code 插件（Claude Pro / Max 订阅）
//   token 用量：读数据文件夹里 projects\ 下的本地日志（0 联网）
//   订阅限额（5 小时 / 每周）：
//     1. 本地缓存（0 联网）：读 ~/.claude.json 里的 cachedUsageUtilization 或状态栏接收器文件；
//     2. 官方实时查询（默认仅手动触发）：在隐藏伪终端里启动官方 claude.exe（支持独立 CLI 和
//        Claude 桌面版自带的 claude.exe），以 --safe-mode --ax-screen-reader 模式执行 /usage，
//        不发对话、0 token 消耗、不读凭证文件。
//     3. 由于 Anthropic 风控较严，自动定时刷新默认不查实时限额，需手动点"查询实时限额"或"刷新"；
//        如需自动刷新可在设置里手动开启（并自带至少 15 分钟冷却 + 全局中国 IP 拦截保护）。
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ActionSpec, QuotaWindow } from '../../shared/types'
import type { HiddenTuiResult } from '../core/cli'
import { scanUsage, type LineParser } from '../core/logs'
import {
  claudeCliInstalled,
  disableClaudeSync,
  enableClaudeSync,
  isClaudeSyncEnabled,
  readClaudeLimits,
  readClaudePing,
  repairClaudeSyncCommand,
  type ClaudeLimitSnapshot
} from '../core/statusline'
import { definePlugin, errorMessage, NeedsSetupError, requirePath, type Detection, type FetchResult, type PluginContext } from './types'
import { clampPercent } from './util'

const DATA_DIR_HINT = '请选择 Claude Code 的数据文件夹：通常是 C:\\Users\\你的用户名\\.claude，里面有一个 projects 文件夹。'

/** 自动刷新开启时的最小冷却间隔（15 分钟），防止高频查询触发 Anthropic 限流 */
const AUTO_QUERY_COOLDOWN_MS = 15 * 60_000
/** 手动查询的防误触连点冷却（20 秒） */
const MANUAL_QUERY_COOLDOWN_MS = 20_000

const lastLiveQueryAt = new Map<string, number>()
const forceNextQuery = new Set<string>()

/** TokDeck 给 claude.exe 准备的专用空文件夹（在 TokDeck 数据文件夹里） */
const workspaceDir = () => path.join(app.getPath('userData'), 'claude-workspace')

/** 猜 Claude Code 数据文件夹位置 */
function guessDataDir(): string | undefined {
  const candidates = [process.env.CLAUDE_CONFIG_DIR, path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.config', 'claude')]
  return candidates.find((dir) => dir && fs.existsSync(path.join(dir, 'projects')))
}

function compareSemverDesc(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0)
    if (diff !== 0) return diff
  }
  return b.localeCompare(a)
}

/** 查找 Claude 桌面版（MSIX）自带的官方 claude.exe（按版本号取最新） */
function findDesktopBundledExe(): string | undefined {
  const base = path.join(process.env.LOCALAPPDATA ?? '', 'Claude-Data')
  let profiles: string[]
  try {
    profiles = fs.readdirSync(base).filter((d) => d.toLowerCase().startsWith('claude'))
  } catch {
    return undefined
  }

  const hits: { exe: string; ver: string; mtime: number }[] = []
  for (const profile of profiles) {
    const ccDir = path.join(base, profile, 'claude-code')
    let versions: string[]
    try {
      versions = fs.readdirSync(ccDir)
    } catch {
      continue
    }
    for (const ver of versions) {
      const verDir = path.join(ccDir, ver)
      const direct = path.join(verDir, 'claude.exe')
      if (fs.existsSync(direct)) {
        try {
          hits.push({ exe: direct, ver, mtime: fs.statSync(direct).mtimeMs })
        } catch {
          // 忽略
        }
      }
      let subs: string[]
      try {
        subs = fs.readdirSync(verDir)
      } catch {
        continue
      }
      for (const sub of subs) {
        const exe = path.join(verDir, sub, 'claude.exe')
        if (!fs.existsSync(exe)) continue
        try {
          hits.push({ exe, ver, mtime: fs.statSync(exe).mtimeMs })
        } catch {
          // 忽略
        }
      }
    }
  }
  hits.sort((a, b) => compareSemverDesc(a.ver, b.ver) || b.mtime - a.mtime)
  return hits[0]?.exe
}

/** 猜 claude.exe 的位置：先看命令行版，再找 Claude 桌面版自带的 claude.exe */
function guessExe(): string | undefined {
  const candidates: string[] = []
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(dir, 'claude.exe'))
  }
  candidates.push(path.join(os.homedir(), '.local', 'bin', 'claude.exe'))
  const standalone = candidates.find((file) => fs.existsSync(file))
  if (standalone) return standalone
  return findDesktopBundledExe()
}

function isDesktopBundledPath(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return lower.includes('\\claude-data\\') && lower.includes('\\claude-code\\')
}

const WINDOW_LABELS: Record<string, string> = {
  five_hour: '5 小时',
  seven_day: '每周',
  seven_day_opus: '每周 · Opus',
  seven_day_sonnet: '每周 · Sonnet',
  spend_limit: '花费上限'
}

const LIMIT_KIND_LABELS: Record<string, { id: string; label: string }> = {
  session: { id: 'five_hour', label: '5 小时' },
  weekly_all: { id: 'seven_day', label: '每周' },
  weekly_opus: { id: 'seven_day_opus', label: '每周 · Opus' },
  weekly_sonnet: { id: 'seven_day_sonnet', label: '每周 · Sonnet' }
}

// ── 读取本地 ~/.claude.json 中的 cachedUsageUtilization（0 联网） ──────────
interface ClaudeJsonWindow {
  utilization?: number | null
  resets_at?: string | null
}
interface ClaudeJsonLimitItem {
  kind?: string
  percent?: number | null
  resets_at?: string | null
}
interface ClaudeJsonUsageCache {
  fetchedAtMs?: number
  utilization?: {
    five_hour?: ClaudeJsonWindow | null
    seven_day?: ClaudeJsonWindow | null
    seven_day_opus?: ClaudeJsonWindow | null
    seven_day_sonnet?: ClaudeJsonWindow | null
    limits?: ClaudeJsonLimitItem[]
  }
}

function claudeJsonCandidates(dataDir?: string): string[] {
  const list = [path.join(os.homedir(), '.claude.json')]
  if (dataDir) {
    list.push(path.join(path.dirname(dataDir), '.claude.json'))
    list.push(path.join(dataDir, '.claude.json'))
  }
  return [...new Set(list.map((p) => path.resolve(p)))]
}

function readClaudeJsonUsage(dataDir?: string): { quotas: QuotaWindow[]; fetchedAtMs: number } | undefined {
  let best: { quotas: QuotaWindow[]; fetchedAtMs: number } | undefined
  for (const file of claudeJsonCandidates(dataDir)) {
    let raw: { cachedUsageUtilization?: ClaudeJsonUsageCache }
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { cachedUsageUtilization?: ClaudeJsonUsageCache }
    } catch {
      continue
    }
    const cache = raw.cachedUsageUtilization
    const util = cache?.utilization
    if (!cache || !util || typeof cache.fetchedAtMs !== 'number') continue

    const now = Date.now()
    const quotas: QuotaWindow[] = []
    const pushWindow = (id: string, label: string, pct: number, resetsIso?: string | null) => {
      const parsedReset = resetsIso ? Date.parse(resetsIso) : Number.NaN
      const resetsAt = !Number.isNaN(parsedReset) ? parsedReset : undefined
      const alreadyReset = resetsAt !== undefined && resetsAt < now
      quotas.push({
        id,
        label: label + (alreadyReset ? '（已重置）' : ''),
        usedPercent: alreadyReset ? 0 : clampPercent(pct),
        resetsAt: alreadyReset ? undefined : resetsAt
      })
    }

    for (const key of ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'] as const) {
      const w = util[key]
      if (w && typeof w.utilization === 'number') {
        pushWindow(key, WINDOW_LABELS[key] ?? key, w.utilization, w.resets_at)
      }
    }

    if (quotas.length === 0 && Array.isArray(util.limits)) {
      for (const item of util.limits) {
        if (!item?.kind || typeof item.percent !== 'number') continue
        const mapped = LIMIT_KIND_LABELS[item.kind]
        pushWindow(mapped?.id ?? item.kind, mapped?.label ?? item.kind, item.percent, item.resets_at)
      }
    }

    if (quotas.length > 0 && (!best || cache.fetchedAtMs > best.fetchedAtMs)) {
      best = { quotas, fetchedAtMs: cache.fetchedAtMs }
    }
  }
  return best
}

// ── 读取状态栏接收器存下的限额（命令行版主动同步） ─────────────────────────
function toQuotasFromStatusline(snapshot: ClaudeLimitSnapshot): QuotaWindow[] {
  const now = Date.now()
  const quotas: QuotaWindow[] = []
  for (const [id, window] of Object.entries(snapshot.rate_limits ?? {})) {
    if (!window || typeof window.used_percentage !== 'number') continue
    const resetsAt = window.resets_at ? window.resets_at * 1000 : undefined
    const alreadyReset = resetsAt !== undefined && resetsAt < now
    quotas.push({
      id,
      label: (WINDOW_LABELS[id] ?? id) + (alreadyReset ? '（已重置）' : ''),
      usedPercent: alreadyReset ? 0 : clampPercent(window.used_percentage),
      resetsAt: alreadyReset ? undefined : resetsAt
    })
  }
  return quotas
}

// ── 备用解析：从 /usage 终端纯文本里提取百分比 ─────────────────────────────
function parseUsageScreenFallback(text: string): QuotaWindow[] {
  const quotas: QuotaWindow[] = []
  const session = text.match(/Current session[\s\S]{0,120}?(\d{1,3})%\s*used/i)
  if (session) quotas.push({ id: 'five_hour', label: '5 小时', usedPercent: clampPercent(Number(session[1])) })
  const weekly = text.match(/Current week(?:\s*\([^)]*\))?[\s\S]{0,120}?(\d{1,3})%\s*used/i)
  if (weekly) quotas.push({ id: 'seven_day', label: '每周', usedPercent: clampPercent(Number(weekly[1])) })
  return quotas
}

function extractPlanFromText(text: string): string | undefined {
  const match = text.match(/Claude\s+(Pro|Max|Team|Enterprise)/i)
  if (!match) return undefined
  const tier = match[1].charAt(0).toUpperCase() + match[1].slice(1).toLowerCase()
  return `Claude ${tier}`
}

function diagnoseUsageRun(run: HiddenTuiResult): string {
  const text = run.text.replace(/\s+/g, ' ')
  if (/429|rate.?limit|too many requests/i.test(text)) {
    return 'Anthropic 接口暂时限流（429），请过一会儿再手动重试，不要频繁刷新。'
  }
  if (/Failed to load usage|Unable to load usage/i.test(text)) {
    return 'Claude Code 暂时无法拉取用量数据，请检查网络或代理设置后重试。'
  }
  if (/sign in|log in|login|authenticate|API key/i.test(text) && !/Claude (Pro|Max|Team|Enterprise)/i.test(text)) {
    return 'Claude Code 还没有登录订阅账号。请先在 Claude 桌面版或终端里登录 Claude 账号，再点「查询实时限额」。'
  }
  if (run.exited) {
    return 'claude.exe 启动后提前退出了，请检查程序路径是否正确或稍后重试。'
  }
  return '等待 claude.exe 返回 /usage 超时（35 秒），可能是网络较慢，稍后可手动再试。'
}

interface LiveUsageOutcome {
  quotas?: QuotaWindow[]
  quotaUpdatedAt?: number
  plan?: string
  needsConsent?: boolean
  error?: string
}

/** 在隐藏伪终端里运行官方 claude.exe 并输入 /usage（0 token 消耗） */
async function queryLiveUsage(ctx: PluginContext, exe: string, dataDir: string): Promise<LiveUsageOutcome> {
  const workspace = workspaceDir()
  fs.mkdirSync(workspace, { recursive: true })

  const trusted = ctx.settings.cliUsageConsent === 'yes'
  const beforeFetchedAt = readClaudeJsonUsage(dataDir)?.fetchedAtMs ?? 0
  const startedAt = Date.now()
  let askedConsent = false
  let answeredTheme = false
  let answeredSecurity = false
  let answeredTrust = false
  let sentUsage = false
  let usageScreenReady = false

  const freshCache = () => {
    const latest = readClaudeJsonUsage(dataDir)
    return latest && latest.fetchedAtMs > Math.max(beforeFetchedAt, startedAt - 1000) ? latest : undefined
  }

  const run = await ctx.cli.runHiddenTui(exe, {
    args: ['--safe-mode', '--ax-screen-reader'],
    cwd: workspace,
    timeoutMs: 35_000,
    graceMs: 500,
    until: () => (askedConsent && !trusted) || freshCache() !== undefined || usageScreenReady,
    onOutput: (text, write) => {
      const tail = text.slice(-1500)
      const inMainUi = /Claude Code v\d|shift\+tab to cycle|\/effort/i.test(tail)

      // 首次终端配色选择（已进入主界面或已回答就跳过）
      if (!inMainUi && !answeredTheme && /Choose the text style|Select with numbers/i.test(tail)) {
        if (!trusted) {
          if (!askedConsent) {
            askedConsent = true
            write('\x03')
          }
          return
        }
        answeredTheme = true
        setTimeout(() => write('1\r'), 250)
        return
      }

      // 安全说明确认
      if (!inMainUi && trusted && !answeredSecurity && /Press Enter to continue|Security notes/i.test(tail)) {
        answeredSecurity = true
        setTimeout(() => write('\r'), 250)
        return
      }

      // 专用空文件夹信任询问（已进入主界面或已回答就跳过）
      if (!inMainUi && !answeredTrust && /Enter y\/n:|Yes, I trust this folder/i.test(tail)) {
        if (!trusted) {
          if (!askedConsent) {
            askedConsent = true
            write('n\r')
          }
          return
        }
        answeredTrust = true
        setTimeout(() => write('y\r'), 250)
        return
      }

      // 已进入交互主界面：发送 /usage（新版会先弹补全菜单，第一下回车选定，第二下回车执行；0 token 消耗）
      if (inMainUi && !sentUsage) {
        sentUsage = true
        setTimeout(() => {
          write('/usage')
          setTimeout(() => {
            write('\r')
            setTimeout(() => write('\r'), 450)
          }, 450)
        }, 700)
        return
      }

      if (sentUsage && /Failed to load usage|Unable to load usage|429|Usage credits/i.test(tail)) {
        usageScreenReady = true
      }
    }
  })

  if (askedConsent && !trusted) {
    return { needsConsent: true }
  }

  const plan = extractPlanFromText(run.text)
  const updated = freshCache()
  if (updated) {
    return { quotas: updated.quotas, quotaUpdatedAt: updated.fetchedAtMs, plan }
  }

  const fallback = parseUsageScreenFallback(run.text)
  if (fallback.length > 0) {
    return { quotas: fallback, quotaUpdatedAt: Date.now(), plan }
  }

  return { plan, error: diagnoseUsageRun(run) }
}

// ── 日志里每条 assistant 消息都带着这次调用的 usage ─────────────────────────
const parseLine: LineParser = (rec) => {
  if (rec?.type !== 'assistant') return null
  const message = rec.message
  const usage = message?.usage
  if (!usage || !message.model || message.model === '<synthetic>') return null
  return {
    ts: Date.parse(rec.timestamp),
    model: message.model,
    input: usage.input_tokens ?? 0,
    output: usage.output_tokens ?? 0,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
    // 同一条消息可能被写好几次，用"消息 id + 请求 id"去重
    key: message.id && rec.requestId ? `${message.id}:${rec.requestId}` : undefined
  }
}

export default definePlugin({
  id: 'claude-code',
  name: 'Claude Code',
  category: 'subscription',
  description: 'Claude 订阅（Pro / Max）。token 来自本地日志；订阅限额通过官方 claude.exe /usage 手动查询（0 token 消耗）。',
  fields: [
    {
      key: 'dataDir',
      label: 'Claude Code 数据文件夹',
      kind: 'folder',
      placeholder: 'C:\\Users\\你的用户名\\.claude',
      help: '通常是 C:\\Users\\你的用户名\\.claude（"你的用户名"换成你的 Windows 用户名），里面有一个 projects 文件夹。'
    },
    {
      key: 'exePath',
      label: 'Claude Code 程序（claude.exe）',
      kind: 'file',
      extensions: ['exe'],
      optional: true,
      help: '用来查询 5 小时 / 每周订阅限额。支持命令行版 claude.exe，也支持 Claude 桌面版自带的 claude.exe（点"在这台电脑上重新查找"会自动填好）。'
    },
    {
      key: 'autoRefreshQuota',
      label: '自动刷新时同步查询 Claude 订阅限额（默认关闭，谨慎开启）',
      kind: 'boolean',
      optional: true,
      help: '由于 Anthropic 风控较严，建议保持关闭：平时只读本地日志和缓存，需要看最新进度时手动点“查询实时限额”或“刷新”。开启后仍会限制至少 15 分钟才查一次，且受“中国 IP 自动停止刷新”保护。'
    }
  ],
  autoDetect: true,
  singleton: true,
  executables: ['claude'],

  async detect(): Promise<Detection> {
    const dataDir = guessDataDir()
    const exePath = guessExe()
    const settings: Record<string, string> = {}
    if (dataDir) settings.dataDir = dataDir
    if (exePath) settings.exePath = exePath
    if (dataDir && exePath) return { found: true, summary: '找到了 Claude Code 的数据文件夹和程序', settings }
    if (dataDir) return { found: true, summary: '找到了 Claude Code 的数据文件夹，没找到 claude.exe（不影响 token 统计）', settings }
    return { found: false, summary: '没找到 Claude Code 的数据文件夹', settings }
  },

  async fetch(ctx) {
    const dataDir = requirePath(ctx.settings.dataDir, ' Claude Code 的数据文件夹', DATA_DIR_HINT)
    const result: FetchResult = { notes: [], actions: [] }
    if (ctx.settings.detectedPlan) result.plan = ctx.settings.detectedPlan

    // 1. 始终扫描本地 token 日志（0 联网）
    result.tokens = await scanUsage({
      roots: [path.join(dataDir, 'projects')],
      mustContainAny: ['"usage"'],
      createParser: () => parseLine
    })
    if (!result.tokens) {
      result.notes!.push(`这个文件夹里没有 Claude Code 的日志（${dataDir}\\projects）。如果选错了文件夹，请在下面的设置里重新选择。`)
    }

    // 2. 定位 claude.exe（桌面版升级后版本号目录会变，自动重定位）
    let exe = ctx.settings.exePath?.trim()
    if (exe && !fs.existsSync(exe) && isDesktopBundledPath(exe)) {
      const relocated = guessExe()
      if (relocated) {
        exe = relocated
        ctx.saveSettings({ exePath: relocated })
      }
    }
    if (ctx.settings.exePath === undefined) {
      // 兼容旧版本配置：以前没有 exePath 字段时自动帮忙找一次并记下（如果用户手动清空则尊重留空）
      const detected = guessExe()
      if (detected) {
        exe = detected
        ctx.saveSettings({ exePath: detected })
      }
    }
    if (exe && !fs.existsSync(exe)) {
      throw new NeedsSetupError(`找不到 Claude Code 程序：${exe}。请在下面点“在这台电脑上重新查找”，或清空这一项。`)
    }
    if (exe && path.basename(exe).toLowerCase() !== 'claude.exe') {
      throw new NeedsSetupError(`"${path.basename(exe)}" 不是 Claude Code 程序，请选择 claude.exe。`)
    }

    // 3. 先读取本地被动缓存（状态栏接收器 + ~/.claude.json 的 cachedUsageUtilization，0 联网）
    const cliInstalled = claudeCliInstalled()
    const syncEnabled = isClaudeSyncEnabled(dataDir)
    if (syncEnabled) repairClaudeSyncCommand(dataDir)

    const statuslineSnap = syncEnabled ? readClaudeLimits() : undefined
    const jsonCache = readClaudeJsonUsage(dataDir)

    if (statuslineSnap && (!jsonCache || statuslineSnap.receivedAt >= jsonCache.fetchedAtMs)) {
      result.quotas = toQuotasFromStatusline(statuslineSnap)
      result.quotaUpdatedAt = statuslineSnap.receivedAt
    } else if (jsonCache) {
      result.quotas = jsonCache.quotas
      result.quotaUpdatedAt = jsonCache.fetchedAtMs
    }

    // 4. 决定本次是否启动官方 claude.exe 查 /usage（默认仅手动触发；自动刷新开关默认关闭）
    const autoEnabled = ctx.settings.autoRefreshQuota === 'yes'
    const forced = forceNextQuery.delete(ctx.instanceId)
    const lastAt = lastLiveQueryAt.get(ctx.instanceId) ?? 0
    const elapsed = Date.now() - lastAt

    const shouldRunLive =
      !!exe &&
      (forced ||
        (ctx.trigger === 'manual' && elapsed >= MANUAL_QUERY_COOLDOWN_MS) ||
        (ctx.trigger === 'auto' && autoEnabled && elapsed >= AUTO_QUERY_COOLDOWN_MS))

    let needsConsent = false
    if (shouldRunLive && exe) {
      const live = await queryLiveUsage(ctx, exe, dataDir)
      if (live.plan && live.plan !== ctx.settings.detectedPlan) {
        result.plan = live.plan
        ctx.saveSettings({ detectedPlan: live.plan })
      } else if (live.plan) {
        result.plan = live.plan
      }

      if (live.needsConsent) {
        needsConsent = true
        result.notes!.push(
          `首次通过官方 claude.exe 查询实时限额时，Claude Code 会询问终端配色和是否信任 TokDeck 的专用空文件夹（${workspaceDir()}）。TokDeck 不会擅自替你同意。`
        )
        result.actions!.push({
          id: 'consent-and-query',
          label: '允许并查询实时限额',
          description: '点击后，TokDeck 会替你选择默认配色并仅信任上面这个空文件夹，然后通过官方 /usage 读取限额（0 token 消耗）。清空本地数据时会自动撤销信任记录。'
        })
      } else if (live.quotas?.length) {
        lastLiveQueryAt.set(ctx.instanceId, Date.now())
        result.quotas = live.quotas
        result.quotaUpdatedAt = live.quotaUpdatedAt ?? Date.now()
      } else if (live.error) {
        result.notes!.push(`实时限额查询未成功：${live.error}`)
      }
    }

    // 5. 安全提示（Tips）与手动查询按钮
    if (exe && !needsConsent) {
      if (autoEnabled) {
        result.notes!.push(
          '安全提示：已开启 Claude 订阅限额自动查询（内置至少 15 分钟冷却，受中国 IP 拦截保护）。由于 Anthropic 风控较严，如担心触发限流可随时在下方设置中关闭。'
        )
      } else {
        result.notes!.push(
          '安全提示：由于 Anthropic 风控较严，Claude 订阅限额默认不随自动刷新联网查询；需要看最新额度时请点「查询实时限额」或右上角刷新（通过官方 claude.exe /usage，0 token 消耗）。如需定时自动查，可在下方设置里开启。'
        )
      }
      result.actions!.push({
        id: 'query-usage',
        label: '查询实时限额',
        description: '立即启动官方 claude.exe 执行 /usage 读取最新 5 小时和每周额度（不发对话、0 token 消耗，受中国 IP 拦截保护）。'
      })
    } else if (!exe) {
      result.notes!.push(
        '没有找到 claude.exe，当前仅显示本地 token 统计和历史缓存。如已安装 Claude 桌面版或命令行版，请在下方设置里点“在这台电脑上重新查找”。'
      )
    }

    // 6. 命令行版状态栏被动同步（如果装了独立命令行版，仍保留此零联网方式）
    if (syncEnabled) {
      const ping = readClaudePing()
      if (!statuslineSnap && !ping && cliInstalled) {
        result.notes!.push('命令行限额同步已启用：下次在终端版 Claude Code 收到回复后，限额也会自动同步过来。')
      }
      result.actions!.push({ id: 'disable-sync', label: '停用命令行状态栏同步' })
    } else if (cliInstalled) {
      result.actions!.push({
        id: 'enable-sync',
        label: '启用命令行状态栏同步',
        description: `仅命令行版 Claude Code 可用：会修改 ${path.join(dataDir, 'settings.json')} 里的状态栏设置并备份原文件，0 额外联网。`
      })
    }

    if (result.actions!.length === 0) delete result.actions
    return result
  },

  async runAction(actionId, ctx) {
    const dataDir = requirePath(ctx.settings.dataDir, ' Claude Code 的数据文件夹', DATA_DIR_HINT)
    if (actionId === 'query-usage') {
      forceNextQuery.add(ctx.instanceId)
      return '已通过官方 claude.exe 查询最新限额。'
    }
    if (actionId === 'consent-and-query') {
      ctx.saveSettings({ cliUsageConsent: 'yes' })
      forceNextQuery.add(ctx.instanceId)
      return '已确认授权，正在通过官方 claude.exe 查询实时限额…'
    }
    if (actionId === 'enable-sync') return enableClaudeSync(dataDir)
    if (actionId === 'disable-sync') return disableClaudeSync(dataDir)
    throw new Error(`未知操作：${actionId}`)
  },

  async cleanup(settings) {
    const done: string[] = []
    if (settings.dataDir && isClaudeSyncEnabled(settings.dataDir)) {
      disableClaudeSync(settings.dataDir)
      done.push('已停用 Claude Code 限额同步，恢复了原来的设置')
    }

    // 只从 ~/.claude.json 的 projects 里移除 TokDeck 专用空目录的信任记录，不动其他条目
    const ours = path.resolve(workspaceDir()).toLowerCase()
    for (const file of claudeJsonCandidates(settings.dataDir)) {
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { projects?: Record<string, unknown> } & Record<string, unknown>
        if (!data.projects || typeof data.projects !== 'object') continue
        let removed = false
        for (const key of Object.keys(data.projects)) {
          if (path.resolve(key).toLowerCase() === ours) {
            delete data.projects[key]
            removed = true
          }
        }
        if (removed) {
          fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8')
          done.push('已从 Claude Code 信任列表里删掉 TokDeck 的专用文件夹')
        }
      } catch {
        // 文件不存在或格式不对，不碰它
      }
    }
    return done.length ? done.join('；') : undefined
  }
})
