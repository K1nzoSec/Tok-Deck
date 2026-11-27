// 智谱 GLM（BigModel）插件
// 说明：智谱暂未公开独立的标准化 OpenAPI 余额文档，这里同时尝试官方控制台的
// 套餐限额接口（/api/monitor/usage/quota/limit）和现金余额接口（/api/biz/account/query-customer-account-report），
// 哪个可用就展示哪个。
import type { Balance, QuotaWindow } from '../../shared/types'
import { definePlugin, errorMessage } from './types'
import { clampPercent } from './util'

interface QuotaLimitItem {
  type?: string
  unit?: number
  number?: number
  usage?: number
  currentValue?: number
  percentage?: number
  nextResetTime?: number | string
}

interface QuotaLimitResponse {
  code?: number
  msg?: string
  data?: { limits?: QuotaLimitItem[] }
}

interface AccountReportResponse {
  code?: number
  msg?: string
  data?: { availableBalance?: number | string; balance?: number | string }
}

function limitLabel(item: QuotaLimitItem, index: number): string {
  if (item.type === 'TIME_LIMIT') {
    return item.unit ? `${item.unit} 小时限额` : '周期限额'
  }
  if (item.type === 'TOKENS_LIMIT') return 'Token 限额'
  if (item.type === 'CREDIT_LIMIT') return '积分限额'
  return item.type || `限额 ${index + 1}`
}

function parseReset(raw: number | string | undefined): number | undefined {
  if (typeof raw === 'number' && raw > 0) return raw > 1e12 ? raw : raw * 1000
  if (typeof raw === 'string' && !Number.isNaN(Date.parse(raw))) return Date.parse(raw)
  return undefined
}

export default definePlugin({
  id: 'glm',
  name: '智谱 GLM',
  category: 'api',
  description: '智谱 BigModel 开放平台。用 API Key 查询账户现金余额与 GLM Coding Plan 限额。',
  fields: [
    {
      key: 'apiKey',
      label: 'API Key',
      kind: 'secret',
      placeholder: '在 bigmodel.cn 控制台创建的 API Key',
      help: '同时尝试读取账户可用余额和套餐限额（部分受限子 Key 可能无权查询财务余额）。'
    }
  ],
  hosts: ['open.bigmodel.cn', 'www.bigmodel.cn'],

  async fetch(ctx) {
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写 API Key')
    const headers = { Authorization: `Bearer ${key}` }

    const balances: Balance[] = []
    const quotas: QuotaWindow[] = []
    const notes: string[] = []
    const errors: string[] = []

    // 1. 尝试查按量现金余额
    try {
      const report = await ctx.http.getJson<AccountReportResponse>(
        'https://www.bigmodel.cn/api/biz/account/query-customer-account-report',
        { headers }
      )
      const raw = report.data?.availableBalance ?? report.data?.balance
      if (raw !== undefined && !Number.isNaN(Number(raw))) {
        balances.push({ currency: 'CNY', amount: Number(raw) })
      }
    } catch (err) {
      errors.push(`现金余额：${errorMessage(err)}`)
    }

    // 2. 尝试查套餐限额（Coding Plan 等）
    try {
      const lim = await ctx.http.getJson<QuotaLimitResponse>('https://open.bigmodel.cn/api/monitor/usage/quota/limit', {
        headers
      })
      const list = lim.data?.limits ?? []
      list.forEach((item, index) => {
        let usedPct: number | undefined
        if (typeof item.percentage === 'number') usedPct = item.percentage
        else if (typeof item.usage === 'number' && item.usage > 0 && typeof item.currentValue === 'number') {
          usedPct = (item.currentValue / item.usage) * 100
        }
        if (usedPct === undefined) return
        quotas.push({
          id: `${item.type ?? 'limit'}-${index}`,
          label: limitLabel(item, index),
          usedPercent: clampPercent(usedPct),
          resetsAt: parseReset(item.nextResetTime)
        })
      })
    } catch (err) {
      errors.push(`套餐限额：${errorMessage(err)}`)
    }

    if (balances.length === 0 && quotas.length === 0) {
      throw new Error(errors.length ? `未能读取到智谱余额或限额（${errors.join('；')}）` : '接口返回成功，但没有余额或套餐限额数据。')
    }

    if (quotas.length > 0 && balances.length === 0) {
      notes.push('当前显示的是智谱套餐限额。')
    }
    return {
      balances: balances.length ? balances : undefined,
      quotas: quotas.length ? quotas : undefined,
      quotaUpdatedAt: quotas.length ? Date.now() : undefined,
      notes
    }
  }
})
