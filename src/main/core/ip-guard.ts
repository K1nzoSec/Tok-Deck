// ─────────────────────────────────────────────────────────────
// IP 安全检测：每次打开和刷新前检测当前出口 IP 所在国家/地区。
// 如果检测到是中国大陆 IP（CN）或无法确认（网络异常/超时），
// 自动停止刷新，防止海外 AI 账号因直连国内 IP 触发风控或封号。
//
// 隐私原则：
//   - 使用 Electron 的 net.fetch，自动跟随 Windows 系统代理设置；
//   - User-Agent 只写 TokDeck/版本号；
//   - 只提取两位国家代码（如 CN / US / JP），不保存也不在界面展示具体 IP 地址。
// ─────────────────────────────────────────────────────────────
import { app, net } from 'electron'
import type { IpGuardState } from '../../shared/types'

/** 需要自动停止刷新的国家/地区代码（ISO 3166-1 alpha-2） */
const BLOCKED_COUNTRIES = new Set(['CN'])

const COMMON_NAMES: Record<string, string> = {
  CN: '中国大陆',
  HK: '中国香港',
  MO: '中国澳门',
  TW: '中国台湾',
  US: '美国',
  JP: '日本',
  SG: '新加坡',
  KR: '韩国',
  GB: '英国',
  DE: '德国',
  CA: '加拿大',
  AU: '澳大利亚',
  NL: '荷兰',
  FR: '法国'
}

function countryName(code: string): string {
  if (COMMON_NAMES[code]) return COMMON_NAMES[code]
  try {
    return new Intl.DisplayNames(['zh-CN'], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

function parseCode(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const code = raw.trim().toUpperCase()
  // Cloudflare 在无法识别时会返回 XX，忽略它以便退回下一个检测源
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX') return undefined
  return code
}

interface Provider {
  source: string
  url: string
  parse(text: string): string | undefined
}

/** 检测源列表：按顺序尝试，第一个成功就停止（通常只请求第一个） */
const PROVIDERS: Provider[] = [
  {
    source: 'www.cloudflare.com',
    url: 'https://www.cloudflare.com/cdn-cgi/trace',
    parse(text) {
      const match = text.match(/^loc=([A-Za-z]{2})\s*$/m)
      return parseCode(match?.[1])
    }
  },
  {
    source: 'api.country.is',
    url: 'https://api.country.is/',
    parse(text) {
      const data = JSON.parse(text) as { country?: unknown }
      return parseCode(data?.country)
    }
  },
  {
    source: 'ipinfo.io',
    url: 'https://ipinfo.io/json',
    parse(text) {
      const data = JSON.parse(text) as { country?: unknown }
      return parseCode(data?.country)
    }
  }
]

function buildResult(country: string, source: string, checkedAt: number): IpGuardState {
  const name = countryName(country)
  if (BLOCKED_COUNTRIES.has(country)) {
    return {
      status: 'blocked',
      country,
      countryName: name,
      source,
      checkedAt,
      message: `检测到当前出口为${name} IP（${country}），为保护账号安全已自动停止本次刷新并暂停定时刷新。请开启代理或切换海外节点后，点击“重新检测并刷新”。`
    }
  }
  return {
    status: 'ok',
    country,
    countryName: name,
    source,
    checkedAt
  }
}

/** 检测当前出口 IP 的国家/地区 */
export async function checkIpCountry(): Promise<IpGuardState> {
  const checkedAt = Date.now()

  // 调试/测试开关：设置环境变量 TOKDECK_MOCK_IP_COUNTRY（如 CN、US、ERROR）可模拟检测结果，
  // 方便在不关闭本机代理的情况下安全测试拦截流程。正常启动不会设置此变量。
  const mock = process.env.TOKDECK_MOCK_IP_COUNTRY?.trim().toUpperCase()
  if (mock) {
    if (mock === 'ERROR') {
      return {
        status: 'error',
        source: 'mock',
        checkedAt,
        message: '无法检测当前 IP 归属地（模拟网络异常）。为保护账号安全，已暂停本次刷新。请检查网络或系统代理后重试。'
      }
    }
    const code = parseCode(mock)
    if (code) return buildResult(code, 'mock', checkedAt)
  }

  const ua = `TokDeck/${app.getVersion()}`
  for (const provider of PROVIDERS) {
    try {
      const res = await net.fetch(provider.url, {
        headers: { 'User-Agent': ua },
        signal: AbortSignal.timeout(6000)
      })
      if (!res.ok) continue
      const text = await res.text()
      const code = provider.parse(text)
      if (code) return buildResult(code, provider.source, Date.now())
    } catch {
      // 当前检测源超时或不可达，继续尝试下一个
    }
  }

  return {
    status: 'error',
    checkedAt: Date.now(),
    message: '无法检测当前 IP 归属地（网络连接失败或超时）。为保护账号安全，已暂停本次刷新。请检查网络或 Windows 系统代理设置后重试。'
  }
}
