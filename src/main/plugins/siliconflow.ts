// 硅基流动（SiliconFlow）插件：用官方接口 GET https://api.siliconflow.cn/v1/user/info
// 国内常用的开源国模聚合平台（支持 Qwen、DeepSeek、GLM、Kimi 等模型）。
import { definePlugin } from './types'

interface UserInfoResponse {
  status?: boolean
  message?: string
  data?: {
    balance?: string | number
    chargeBalance?: string | number
    totalBalance?: string | number
  }
}

export default definePlugin({
  id: 'siliconflow',
  name: '硅基流动',
  category: 'api',
  description: 'SiliconFlow 开源模型聚合平台（含 Qwen、GLM、DeepSeek 等）。用 API Key 查询余额。',
  fields: [
    {
      key: 'apiKey',
      label: 'API Key',
      kind: 'secret',
      placeholder: 'sk-...',
      help: '在 cloud.siliconflow.cn 控制台创建的 API Key。'
    }
  ],
  hosts: ['api.siliconflow.cn'],

  async fetch(ctx) {
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写 API Key')
    const res = await ctx.http.getJson<UserInfoResponse>('https://api.siliconflow.cn/v1/user/info', {
      headers: { Authorization: `Bearer ${key}` }
    })
    const total = Number(res.data?.totalBalance ?? res.data?.balance ?? 0)
    const gift = Number(res.data?.balance ?? 0)
    const charge = Number(res.data?.chargeBalance ?? 0)
    return {
      balances: [{ currency: 'CNY', amount: total }],
      notes: [`充值余额 ¥${charge.toFixed(2)}，赠送余额 ¥${gift.toFixed(2)}。`]
    }
  }
})
