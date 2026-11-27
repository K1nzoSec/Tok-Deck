// New API / One API 中转站插件
//
// 国内大部分中转站都是用开源项目 New API 或 One API 搭的，
// 它们都提供兼容 OpenAI 旧版的账单接口，用普通的 sk- 令牌就能查：
//   GET {地址}/v1/dashboard/billing/subscription  → hard_limit_usd：总额度
//   GET {地址}/v1/dashboard/billing/usage         → total_usage：已用（单位是"美分"，要除以 100）
// 剩余额度 = 总额度 − 已用。
import { definePlugin } from './types'

interface SubscriptionResponse {
  hard_limit_usd: number
  access_until?: number
}
interface UsageResponse {
  total_usage: number
}

/** 令牌是"无限额度"时，New API 会把总额度报成一个超大的数 */
const UNLIMITED_THRESHOLD = 1e7

function normalizeBaseUrl(raw: string | undefined): string {
  if (!raw) throw new Error('还没有填写中转站地址')
  let url = raw.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  return url.replace(/\/v1$/i, '')
}

function dateParam(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export default definePlugin({
  id: 'newapi',
  name: '中转站（New API / One API）',
  category: 'relay',
  description: '适用于基于 New API、One API 搭建的中转站。填写站点地址和你的令牌，查询剩余额度。',
  fields: [
    { key: 'baseUrl', label: '站点地址', kind: 'url', placeholder: 'https://api.example.com' },
    { key: 'apiKey', label: '令牌', kind: 'secret', placeholder: 'sk-...', help: '在站点的"令牌"页面创建的 sk- 开头的密钥。' }
  ],
  // 允许访问的域名就是用户填的站点地址
  hostFromSetting: 'baseUrl',

  async fetch(ctx) {
    const base = normalizeBaseUrl(ctx.settings.baseUrl)
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写令牌')
    const headers = { Authorization: `Bearer ${key}` }

    const sub = await ctx.http.getJson<SubscriptionResponse>(`${base}/v1/dashboard/billing/subscription`, { headers })
    const now = new Date()
    const start = new Date(now.getTime() - 99 * 24 * 60 * 60 * 1000)
    const usage = await ctx.http.getJson<UsageResponse>(
      `${base}/v1/dashboard/billing/usage?start_date=${dateParam(start)}&end_date=${dateParam(now)}`,
      { headers }
    )
    const used = (usage.total_usage ?? 0) / 100

    if (sub.hard_limit_usd >= UNLIMITED_THRESHOLD) {
      return {
        balances: [{ currency: 'USD', amount: 0, unlimited: true }],
        notes: [`这个令牌是无限额度，已用 $${used.toFixed(2)}。`]
      }
    }
    return {
      balances: [{ currency: 'USD', amount: sub.hard_limit_usd - used }],
      notes: [
        `总额度 $${sub.hard_limit_usd.toFixed(2)}，已用 $${used.toFixed(2)}。`,
        '金额单位以站点设置为准，部分站点显示的是"点数"而不是美元。'
      ]
    }
  }
})
