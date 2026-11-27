// DeepSeek 插件：用官方的余额接口 GET https://api.deepseek.com/user/balance
import { definePlugin } from './types'

interface BalanceResponse {
  is_available: boolean
  balance_infos: { currency: string; total_balance: string; granted_balance: string; topped_up_balance: string }[]
}

export default definePlugin({
  id: 'deepseek',
  name: 'DeepSeek',
  category: 'api',
  description: 'DeepSeek 开放平台。用 API Key 查询账户余额。',
  fields: [{ key: 'apiKey', label: 'API Key', kind: 'secret', placeholder: 'sk-...' }],
  hosts: ['api.deepseek.com'],

  async fetch(ctx) {
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写 API Key')
    const data = await ctx.http.getJson<BalanceResponse>('https://api.deepseek.com/user/balance', {
      headers: { Authorization: `Bearer ${key}` }
    })
    return {
      balances: data.balance_infos.map((b) => ({ currency: b.currency, amount: Number(b.total_balance) })),
      notes: data.is_available ? [] : ['余额不足，API 暂时不可用。']
    }
  }
})
