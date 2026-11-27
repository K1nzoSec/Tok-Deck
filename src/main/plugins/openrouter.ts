// OpenRouter 插件：用官方接口 GET https://openrouter.ai/api/v1/credits
import { definePlugin } from './types'

interface CreditsResponse {
  data: { total_credits: number; total_usage: number }
}

export default definePlugin({
  id: 'openrouter',
  name: 'OpenRouter',
  category: 'api',
  description: 'OpenRouter 聚合 API。查询剩余额度和累计花费。',
  fields: [{ key: 'apiKey', label: 'API Key', kind: 'secret', placeholder: 'sk-or-...' }],
  hosts: ['openrouter.ai'],

  async fetch(ctx) {
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写 API Key')
    const { data } = await ctx.http.getJson<CreditsResponse>('https://openrouter.ai/api/v1/credits', {
      headers: { Authorization: `Bearer ${key}` }
    })
    return {
      balances: [{ currency: 'USD', amount: data.total_credits - data.total_usage }],
      notes: [`累计充值 $${data.total_credits.toFixed(2)}，累计花费 $${data.total_usage.toFixed(2)}。`]
    }
  }
})
