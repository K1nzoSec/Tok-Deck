// 自定义 API 余额插件
// 适用于任何提供 GET JSON 余额查询接口的平台：
//   - 用户填写接口地址和 API Key（只放行用户填写的那一个域名）；
//   - 支持手动指定 JSON 字段路径（如 data.balance），留空则自动查找常见余额字段；
//   - 支持自定义认证请求头（默认 Authorization: Bearer <Key>）、货币单位和换算除数。
import { definePlugin } from './types'

const AUTO_BALANCE_KEYS = [
  'available_balance',
  'availableBalance',
  'total_available',
  'total_balance',
  'totalBalance',
  'remaining_credits',
  'remaining_balance',
  'remaining',
  'balance',
  'credits',
  'quota'
]

function normalizeUrl(raw: string | undefined): string {
  if (!raw?.trim()) throw new Error('还没有填写余额接口地址')
  const trimmed = raw.trim()
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
}

/** 按点号路径取值，支持数组下标，例如 data.balance_infos.0.total_balance */
function getByPath(root: unknown, pathStr: string): unknown {
  let cur: unknown = root
  for (const seg of pathStr.split('.').map((s) => s.trim()).filter(Boolean)) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.trim())
    if (Number.isFinite(n)) return n
  }
  return undefined
}

/** 未填字段路径时，按优先级在 JSON 里自动寻找常见余额字段（最多 4 层） */
function autoFindBalance(root: unknown): { path: string; value: number } | undefined {
  const queue: { node: unknown; prefix: string; depth: number }[] = [{ node: root, prefix: '', depth: 0 }]
  const found = new Map<string, { path: string; value: number }>()

  while (queue.length > 0) {
    const { node, prefix, depth } = queue.shift()!
    if (node == null || typeof node !== 'object' || depth > 4) continue
    if (Array.isArray(node)) {
      node.slice(0, 5).forEach((item, idx) => {
        queue.push({ node: item, prefix: prefix ? `${prefix}.${idx}` : String(idx), depth: depth + 1 })
      })
      continue
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const fullPath = prefix ? `${prefix}.${k}` : k
      const num = toFiniteNumber(v)
      if (num !== undefined && AUTO_BALANCE_KEYS.includes(k) && !found.has(k)) {
        found.set(k, { path: fullPath, value: num })
      } else if (v && typeof v === 'object') {
        queue.push({ node: v, prefix: fullPath, depth: depth + 1 })
      }
    }
  }

  for (const key of AUTO_BALANCE_KEYS) {
    const hit = found.get(key)
    if (hit) return hit
  }
  return undefined
}

export default definePlugin({
  id: 'custom-api',
  name: '自定义 API',
  category: 'api',
  description: '填写任意提供 JSON 余额查询接口的平台地址和 API Key，支持自动识别余额字段或手动指定路径。',
  fields: [
    {
      key: 'endpointUrl',
      label: '余额查询接口地址',
      kind: 'url',
      placeholder: 'https://api.example.com/v1/user/balance',
      help: '完整的 GET 接口地址（返回 JSON）。TokDeck 只会向这个域名发请求。'
    },
    {
      key: 'apiKey',
      label: 'API Key / 令牌',
      kind: 'secret',
      placeholder: 'sk-...'
    },
    {
      key: 'balancePath',
      label: '余额字段路径',
      kind: 'text',
      optional: true,
      placeholder: '例如 data.available_balance（留空自动识别）',
      help: '用点号连接 JSON 层级（数组可用下标，如 balance_infos.0.total_balance）。留空时自动尝试常见余额字段名。'
    },
    {
      key: 'currency',
      label: '货币或单位',
      kind: 'text',
      optional: true,
      placeholder: 'CNY（留空默认人民币，也可填 USD、点数等）'
    },
    {
      key: 'divisor',
      label: '换算除数',
      kind: 'text',
      optional: true,
      placeholder: '1（若接口返回单位是“分”，可填 100）'
    },
    {
      key: 'authHeader',
      label: '认证请求头名称',
      kind: 'text',
      optional: true,
      placeholder: '留空默认 Authorization: Bearer <Key>',
      help: '仅当平台不用 Bearer 鉴权时填写，例如 x-api-key 或 api-key（填了后会直接把密钥作为该请求头的值发送）。'
    }
  ],
  hostFromSetting: 'endpointUrl',

  async fetch(ctx) {
    const url = normalizeUrl(ctx.settings.endpointUrl)
    const key = ctx.secret('apiKey')
    if (!key) throw new Error('还没有填写 API Key')

    const customHeader = ctx.settings.authHeader?.trim()
    const headers: Record<string, string> = customHeader ? { [customHeader]: key } : { Authorization: `Bearer ${key}` }

    const data = await ctx.http.getJson<unknown>(url, { headers })

    const explicitPath = ctx.settings.balancePath?.trim()
    let matchedPath: string
    let rawValue: number | undefined

    if (explicitPath) {
      matchedPath = explicitPath
      rawValue = toFiniteNumber(getByPath(data, explicitPath))
      if (rawValue === undefined) {
        throw new Error(`接口返回了 JSON，但在路径 "${explicitPath}" 里没有找到数字余额，请检查字段路径是否正确。`)
      }
    } else {
      const hit = autoFindBalance(data)
      if (!hit) {
        throw new Error('接口返回了 JSON，但没能自动识别出余额字段。请在下方“余额字段路径”里手动指定（如 data.balance）。')
      }
      matchedPath = hit.path
      rawValue = hit.value
    }

    const divisorRaw = ctx.settings.divisor?.trim()
    const divisor = divisorRaw ? Number(divisorRaw) : 1
    if (!Number.isFinite(divisor) || divisor <= 0) {
      throw new Error(`换算除数 "${divisorRaw}" 必须是大于 0 的数字`)
    }

    const currency = ctx.settings.currency?.trim() || 'CNY'
    return {
      balances: [{ currency, amount: rawValue / divisor }],
      notes: [`读取字段：${matchedPath}${divisor !== 1 ? `（已除以 ${divisor}）` : ''}。`]
    }
  }
})
