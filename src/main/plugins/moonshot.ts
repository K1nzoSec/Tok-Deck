// Kimi（月之暗面 / Moonshot AI）插件：用官方余额接口 GET https://api.moonshot.cn/v1/users/me/balance
import { definePlugin } from './types'

interface BalanceResponse {
  code?: number
  status?: boolean
  data?: {
    available_balance?: number
    voucher_balance?: number
    cash_balance?: number
  }
}

export default definePlugin({
  id: 'moonshot',
  name: 'Kimi（月之暗面）',
  category: 'api',
  description: 'Moonshot AI 开放平台。用 API Key 查询账户可用余额、现金与代金券余额。',
  fields: [
    {
      key: 'apiKey',
      label: 'API Key',
      kind: 'secret',
      placeholder: 'sk-...',
      help: '在 platform.moonshot.cn 控制台创建的 API Key。'
    }
  ],
  hosts: ['api.moonshot.cn'],

  async fetch(ctx) {
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写 API Key')
    const res = await ctx.http.getJson<BalanceResponse>('https://api.moonshot.cn/v1/users/me/balance', {
      headers: { Authorization: `Bearer ${key}` }
    })
    const available = Number(res.data?.available_balance ?? 0)
    const cash = Number(res.data?.cash_balance ?? 0)
    const voucher = Number(res.data?.voucher_balance ?? 0)
    return {
      balances: [{ currency: 'CNY', amount: available }],
      notes: [`现金余额 ¥${cash.toFixed(2)}，代金券余额 ¥${voucher.toFixed(2)}。`]
    }
  }
})
