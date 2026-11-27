// ─────────────────────────────────────────────────────────────
// 带"域名白名单"的网络请求。
// 插件不能随便联网：只能访问它在声明里写过的域名。
// 这里用 Electron 的 net.fetch 而不是 Node 自带的 fetch，
// 因为它走 Windows 的系统代理设置（很多人访问海外 API 需要代理）。
// ─────────────────────────────────────────────────────────────
import { app, net } from 'electron'

export interface HttpClient {
  getJson<T = unknown>(url: string, options?: { headers?: Record<string, string>; timeoutMs?: number }): Promise<T>
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

export function createHttpClient(allowedHosts: string[]): HttpClient {
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()))

  return {
    async getJson<T>(url: string, options: { headers?: Record<string, string>; timeoutMs?: number } = {}) {
      const parsed = new URL(url)
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error(`不支持的地址：${url}`)
      }
      if (!allowed.has(parsed.hostname.toLowerCase())) {
        throw new Error(`插件没有声明可以访问 ${parsed.hostname}，请求被内核拦下了`)
      }

      let response: Response
      try {
        response = await net.fetch(url, {
          // 默认的 User-Agent 会带上 Windows、Chrome、Electron 的版本号；
          // 服务器用不着这些，只告诉它"这是 TokDeck 哪个版本"，少暴露一点信息
          headers: { Accept: 'application/json', 'User-Agent': `TokDeck/${app.getVersion()}`, ...options.headers },
          signal: AbortSignal.timeout(options.timeoutMs ?? 15000)
        })
      } catch (err) {
        const reason = err instanceof Error && err.name === 'TimeoutError' ? '请求超时' : '网络连接失败'
        throw new Error(`${reason}（${parsed.hostname}）。如果需要代理，请检查系统代理设置。`)
      }

      if (!response.ok) {
        const hint =
          response.status === 401 || response.status === 403 ? '：密钥无效或没有权限' : ''
        throw new HttpError(response.status, `${parsed.hostname} 返回 HTTP ${response.status}${hint}`)
      }
      try {
        return (await response.json()) as T
      } catch {
        throw new Error(`${parsed.hostname} 返回的不是 JSON，地址可能填错了`)
      }
    }
  }
}
