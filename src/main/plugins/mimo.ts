// 小米 MiMo 插件
// 支持三种官方接口，按 API Key 前缀自动判断：
//   1. Token Plan 套餐 Key（tp- 开头）：GET https://token-plan-cn.xiaomimimo.com/v1/platform/token_plan
//   2. 按量付费 Key（普通 Key）：
//      - 账户余额：GET https://api.xiaomimimo.com/v1/platform/balance
//      - 近 30 天每日 Token 明细：GET https://api.xiaomimimo.com/v1/platform/usage/daily
import type { QuotaWindow, TokenCounts, TokenStats } from '../../shared/types'
import { definePlugin } from './types'
import { clampPercent } from './util'

interface BalanceResponse {
  is_available?: boolean
  balance_infos?: {
    currency?: string
    cash_balance?: string | number
    gift_balance?: string | number
    frozen_balance?: string | number
    credit_available?: string | number
    total_available?: string | number
  }[]
}

interface DailyUsageItem {
  date?: string
  resource_type?: string
  name?: string
  consumed_amount?: string | number
  total_tokens?: number
  input_cache_hit_tokens?: number
  input_cache_miss_tokens?: number
  output_tokens?: number
}

interface DailyUsageResponse {
  data?: DailyUsageItem[]
}

interface TokenPlanResponse {
  plan_code?: string
  period?: { start_at?: string; end_at?: string }
  quota?: {
    total_credits?: number
    used_credits?: number
    remaining_credits?: number
  }
  auto_renew?: boolean
}

const DAY = 24 * 60 * 60 * 1000
const emptyCounts = (): TokenCounts => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 })

function utcDateKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10)
}

function addCounts(target: TokenCounts, item: { input: number; output: number; cacheRead: number; total: number }) {
  target.input += item.input
  target.output += item.output
  target.cacheRead += item.cacheRead
  target.total += item.total
}

function buildTokenStats(items: DailyUsageItem[], now = Date.now()): { tokens: TokenStats; spent30d: number } | undefined {
  const startTs = now - 29 * DAY
  const todayKey = utcDateKey(now)
  const daily = new Map<string, number>()
  for (let i = 0; i < 30; i++) daily.set(utcDateKey(startTs + i * DAY), 0)

  const today = emptyCounts()
  const last30d = emptyCounts()
  const byModel = new Map<string, TokenCounts>()
  let spent30d = 0
  let hasAnyTokens = false

  for (const row of items) {
    const amt = Number(row.consumed_amount ?? 0)
    if (Number.isFinite(amt) && amt > 0) spent30d += amt

    if (row.resource_type && row.resource_type !== 'model') continue
    const input = Number(row.input_cache_miss_tokens ?? 0) || 0
    const cacheRead = Number(row.input_cache_hit_tokens ?? 0) || 0
    const output = Number(row.output_tokens ?? 0) || 0
    const total = Number(row.total_tokens ?? input + cacheRead + output) || 0
    if (total <= 0) continue

    hasAnyTokens = true
    const part = { input, output, cacheRead, total }
    addCounts(last30d, part)
    if (row.date === todayKey) addCounts(today, part)

    const model = row.name?.trim() || 'mimo'
    if (!byModel.has(model)) byModel.set(model, emptyCounts())
    addCounts(byModel.get(model)!, part)

    if (row.date && daily.has(row.date)) {
      daily.set(row.date, (daily.get(row.date) ?? 0) + total)
    }
  }

  if (!hasAnyTokens) return undefined
  const dailyEntries = [...daily.entries()].map(([date, total]) => ({ date, total }))
  const heatmap: Record<string, number> = {}
  for (const { date, total } of dailyEntries) if (total > 0) heatmap[date] = total

  return {
    tokens: {
      today,
      last30d,
      byModel: [...byModel.entries()]
        .map(([model, counts]) => ({ model, counts }))
        .sort((a, b) => b.counts.total - a.counts.total),
      daily: dailyEntries,
      heatmap
    },
    spent30d
  }
}

export default definePlugin({
  id: 'mimo',
  name: '小米 MiMo',
  category: 'api',
  description: '小米 MiMo 开放平台。普通按量 Key 查余额与近 30 天 Token 用量，tp- 套餐 Key 查积分余量。',
  fields: [
    {
      key: 'apiKey',
      label: 'API Key',
      kind: 'secret',
      placeholder: '普通 Key 或 tp-...',
      help: '在小米 MiMo 开放平台创建。普通按量 Key 查余额和近 30 天 Token 统计，tp- 开头的套餐 Key 查 Token Plan 周期额度。'
    }
  ],
  hosts: ['api.xiaomimimo.com', 'token-plan-cn.xiaomimimo.com'],

  async fetch(ctx) {
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写 API Key')

    // Token Plan 套餐 Key（tp- 开头）
    if (key.startsWith('tp-')) {
      const data = await ctx.http.getJson<TokenPlanResponse>('https://token-plan-cn.xiaomimimo.com/v1/platform/token_plan', {
        headers: { Authorization: `Bearer ${key}`, 'api-key': key }
      })
      const total = Number(data.quota?.total_credits ?? 0)
      const used = Number(data.quota?.used_credits ?? 0)
      const remaining = Number(data.quota?.remaining_credits ?? Math.max(0, total - used))
      const resetsAt = data.period?.end_at && !Number.isNaN(Date.parse(data.period.end_at)) ? Date.parse(data.period.end_at) : undefined
      const quotas: QuotaWindow[] =
        total > 0
          ? [{ id: 'token-plan', label: '周期积分额度', usedPercent: clampPercent((used / total) * 100), resetsAt }]
          : []
      const notes = [`周期剩余 ${remaining.toLocaleString('zh-CN')} / 总额 ${total.toLocaleString('zh-CN')} 积分。`]
      if (data.auto_renew !== undefined) notes.push(data.auto_renew ? '已开启自动续费。' : '未开启自动续费。')
      return {
        plan: data.plan_code ? `MiMo ${data.plan_code}` : 'MiMo Token Plan',
        quotas,
        quotaUpdatedAt: Date.now(),
        notes
      }
    }

    // 普通按量计费 Key：查余额 + 近 30 天每日 Token 明细
    const headers = { Authorization: `Bearer ${key}`, 'api-key': key }
    const data = await ctx.http.getJson<BalanceResponse>('https://api.xiaomimimo.com/v1/platform/balance', { headers })
    const infos = data.balance_infos ?? []
    const balances = infos.map((b) => ({
      currency: b.currency || 'CNY',
      amount: Number(b.total_available ?? b.cash_balance ?? 0)
    }))
    const notes: string[] = []
    if (infos[0]) {
      const cash = Number(infos[0].cash_balance ?? 0)
      const gift = Number(infos[0].gift_balance ?? 0)
      notes.push(`现金余额 ¥${cash.toFixed(2)}，赠金余额 ¥${gift.toFixed(2)}。`)
    }
    if (data.is_available === false) notes.push('余额不足，API 暂时不可用。')

    let tokens: TokenStats | undefined
    try {
      const now = Date.now()
      const startDate = utcDateKey(now - 29 * DAY)
      const endDate = utcDateKey(now)
      const usage = await ctx.http.getJson<DailyUsageResponse>(
        `https://api.xiaomimimo.com/v1/platform/usage/daily?start_date=${startDate}&end_date=${endDate}`,
        { headers }
      )
      const parsed = buildTokenStats(usage.data ?? [], now)
      if (parsed) {
        tokens = parsed.tokens
        if (parsed.spent30d > 0) notes.push(`近 30 天折后消费 ¥${parsed.spent30d.toFixed(2)}（按 UTC 自然日统计）。`)
      }
    } catch {
      // 日用量查询失败时不阻塞余额展示
    }

    return { balances, tokens, notes }
  }
})
