// 把数字变成好读的文字
import type { Balance, Category, TokenCounts } from '../../../shared/types'

export const CATEGORY_LABELS: Record<Category, string> = {
  subscription: '订阅',
  api: 'API',
  relay: '中转站'
}

export function formatTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`
  return Math.round(n).toLocaleString('zh-CN')
}

const CURRENCY_SYMBOLS: Record<string, string> = { USD: '$', CNY: '¥', EUR: '€', GBP: '£', JPY: '¥' }

export function formatMoney(balance: Pick<Balance, 'amount' | 'currency' | 'unlimited'>): string {
  if (balance.unlimited) return '无限额度'
  const symbol = CURRENCY_SYMBOLS[balance.currency]
  const value = balance.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return symbol ? `${symbol}${value}` : `${value} ${balance.currency}`
}

export function formatPercent(p: number): string {
  if (p > 0 && p < 1) return '<1%'
  return `${Math.round(p)}%`
}

export function formatDuration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时 ${minutes % 60} 分`
  const days = Math.floor(hours / 24)
  return `${days} 天 ${hours % 24} 小时`
}

export function formatResetIn(resetsAt: number | undefined, now: number): string | undefined {
  if (!resetsAt) return undefined
  const ms = resetsAt - now
  if (ms <= 0) return '即将重置'
  return `${formatDuration(ms)}后重置`
}

export function timeAgo(ts: number | undefined, now: number): string {
  if (!ts) return '还没有数据'
  const ms = now - ts
  if (ms < 60_000) return '刚刚'
  return `${formatDuration(ms)}前`
}

/** 用量等级：决定进度条颜色 */
export function usageLevel(usedPercent: number): 'ok' | 'warn' | 'danger' {
  if (usedPercent >= 90) return 'danger'
  if (usedPercent >= 70) return 'warn'
  return 'ok'
}

export function sumCounts(list: (TokenCounts | undefined)[]): number {
  return list.reduce((sum, c) => sum + (c?.total ?? 0), 0)
}
