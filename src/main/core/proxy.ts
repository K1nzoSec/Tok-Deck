// ─────────────────────────────────────────────────────────────
// 本地记账转发口（默认关闭，用户主动开启后才监听本机端口）。
//
// 作用：很多 API 平台（DeepSeek、Kimi、硅基流动、阿里百炼 Qwen、火山 Seed、中转站等）
// 官方不提供“用 API Key 查历史 Token 数”的接口。开启本模块后，用户把 AI 客户端里的
// Base URL 指向 http://127.0.0.1:<端口>/<平台>，TokDeck 原样把请求转给官方服务器，
// 顺手从返回包的 usage 字段里提取输入/输出/缓存 Token 数记进本地 data\proxy-usage.jsonl。
//
// 安全与隐私保证：
//   - 仅绑定 127.0.0.1（本机回环），局域网和公网无法访问；
//   - 绝不记录对话内容、提示词、回复文本和 API Key；
//   - 默认不转发回 127.0.0.1/localhost，防止无限循环；
//   - 通过 Electron net.fetch 转发，自动跟随 Windows 系统代理设置。
// ─────────────────────────────────────────────────────────────
import { net } from 'electron'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import type { ProxyStatus, TokenStats } from '../../shared/types'
import { summarize, type UsageEvent } from './logs'

export interface ProxyRouteSpec {
  id: string
  label: string
  upstream: string
  /** 部分平台自带 /v3 或 /v4 版本前缀，若客户端又拼了 /v1，自动去掉重复的 /v1 */
  stripLeadingV1?: boolean
  /** 给用户展示的推荐 Base URL 后缀（不含 http://127.0.0.1:port） */
  sampleBasePath: string
}

export const PROXY_ROUTES: ProxyRouteSpec[] = [
  { id: 'deepseek', label: 'DeepSeek', upstream: 'https://api.deepseek.com', sampleBasePath: '/deepseek/v1' },
  { id: 'openrouter', label: 'OpenRouter', upstream: 'https://openrouter.ai/api', sampleBasePath: '/openrouter/v1' },
  { id: 'qwen', label: '通义千问 Qwen（阿里百炼）', upstream: 'https://dashscope.aliyuncs.com/compatible-mode', sampleBasePath: '/qwen/v1' },
  { id: 'seed', label: '豆包 Seed（火山方舟）', upstream: 'https://ark.cn-beijing.volces.com/api/v3', stripLeadingV1: true, sampleBasePath: '/seed' },
  { id: 'mimo', label: '小米 MiMo', upstream: 'https://api.xiaomimimo.com', sampleBasePath: '/mimo/v1' },
  { id: 'glm', label: '智谱 GLM', upstream: 'https://open.bigmodel.cn/api/paas/v4', stripLeadingV1: true, sampleBasePath: '/glm' },
  { id: 'moonshot', label: 'Kimi（月之暗面）', upstream: 'https://api.moonshot.cn', sampleBasePath: '/moonshot/v1' },
  { id: 'siliconflow', label: '硅基流动', upstream: 'https://api.siliconflow.cn', sampleBasePath: '/siliconflow/v1' },
  { id: 'openai', label: 'OpenAI', upstream: 'https://api.openai.com', sampleBasePath: '/openai/v1' },
  { id: 'anthropic', label: 'Anthropic', upstream: 'https://api.anthropic.com', sampleBasePath: '/anthropic' }
]

const ROUTE_MAP = new Map(PROXY_ROUTES.map((r) => [r.id, r]))
const DAY = 24 * 60 * 60 * 1000
const MAX_JSON_CAPTURE = 4 * 1024 * 1024

interface LedgerEntry {
  ts: number
  provider: string
  model: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

interface ExtractedUsage {
  model?: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

const REQUEST_HOP_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'accept-encoding'
])

const RESPONSE_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length',
  'upgrade'
])

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.startsWith('127.')
}

function resolveTarget(rawUrl: string): { targetUrl: string; provider: string } | { error: string; status: number } {
  const qIndex = rawUrl.indexOf('?')
  const pathname = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl
  const search = qIndex >= 0 ? rawUrl.slice(qIndex) : ''

  // 通用自定义/中转站转发：/to/https://api.example.com/v1/chat/completions
  if (pathname.startsWith('/to/')) {
    let targetRaw = pathname.slice(4) + search
    // 某些客户端会把 URL 里的 https:// 规范化成 https:/
    targetRaw = targetRaw.replace(/^(https?):\/(?!\/)/i, '$1://')
    let parsed: URL
    try {
      parsed = new URL(targetRaw)
    } catch {
      return { status: 400, error: '无效的目标地址，格式应为 /to/https://你的站点/v1/...' }
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { status: 400, error: '仅支持 http 或 https 目标地址' }
    }
    if (isLoopbackHost(parsed.hostname) && process.env.TOKDECK_ALLOW_LOOPBACK_PROXY !== '1') {
      return { status: 403, error: '为防止循环转发，默认禁止转发回本机地址' }
    }
    return { targetUrl: parsed.toString(), provider: parsed.hostname }
  }

  // 内置平台转发：/<provider>/...
  const match = pathname.match(/^\/([a-z0-9-]+)(\/.*)?$/i)
  if (!match) return { status: 404, error: '未知路径，请使用 /deepseek/v1、/qwen/v1 等预设路径或 /to/https://...' }
  const route = ROUTE_MAP.get(match[1].toLowerCase())
  if (!route) return { status: 404, error: `未知平台前缀 /${match[1]}` }

  let rest = match[2] ?? ''
  if (route.stripLeadingV1 && /^\/v1(\/|$)/i.test(rest)) {
    rest = rest.slice(3)
  }
  const base = route.upstream.replace(/\/+$/, '')
  const suffix = rest.startsWith('/') || rest === '' ? rest : `/${rest}`
  return { targetUrl: `${base}${suffix}${search}`, provider: route.id }
}

/** 从 OpenAI Chat / OpenAI Responses / Anthropic Messages 的 JSON 对象里提取 Token 数 */
function extractFromObject(obj: any): ExtractedUsage | null {
  if (!obj || typeof obj !== 'object') return null

  // 1. OpenAI Responses API（如 response.completed 事件里的 response.usage）
  const respObj = obj.response && typeof obj.response === 'object' ? obj.response : obj
  const usage = respObj.usage ?? obj.usage
  const model = typeof respObj.model === 'string' ? respObj.model : typeof obj.model === 'string' ? obj.model : undefined

  // 2. Anthropic SSE message_start（usage 在 message.usage 里）
  const msgUsage = obj.message?.usage
  const msgModel = typeof obj.message?.model === 'string' ? obj.message.model : undefined

  const u = usage ?? msgUsage
  if (!u || typeof u !== 'object') return null

  // OpenAI Chat Completions 格式（含 DeepSeek / Kimi / Qwen / Seed / MiMo / GLM / OpenRouter / New API）
  if (typeof u.prompt_tokens === 'number' || typeof u.completion_tokens === 'number') {
    const prompt = Number(u.prompt_tokens ?? 0) || 0
    const output = Number(u.completion_tokens ?? 0) || 0
    const cacheRead =
      Number(u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0) || 0
    const input =
      typeof u.prompt_cache_miss_tokens === 'number'
        ? Math.max(0, Number(u.prompt_cache_miss_tokens))
        : Math.max(0, prompt - cacheRead)
    if (input + output + cacheRead <= 0) return null
    return { model: model ?? msgModel, input, output, cacheRead, cacheWrite: 0 }
  }

  // Anthropic Messages / OpenAI Responses 格式
  if (
    typeof u.input_tokens === 'number' ||
    typeof u.output_tokens === 'number' ||
    typeof u.cache_read_input_tokens === 'number' ||
    typeof u.cache_creation_input_tokens === 'number'
  ) {
    const rawInput = Number(u.input_tokens ?? 0) || 0
    const output = Number(u.output_tokens ?? 0) || 0
    const respCached = Number(u.input_tokens_details?.cached_tokens ?? 0) || 0
    const cacheRead = Number(u.cache_read_input_tokens ?? respCached) || 0
    const cacheWrite = Number(u.cache_creation_input_tokens ?? 0) || 0
    // OpenAI Responses API 的 input_tokens 包含 cached_tokens；Anthropic 的 input_tokens 不包含 cache_*
    const input = respCached > 0 && u.cache_read_input_tokens === undefined ? Math.max(0, rawInput - respCached) : rawInput
    if (input + output + cacheRead + cacheWrite <= 0) return null
    return { model: model ?? msgModel, input, output, cacheRead, cacheWrite }
  }

  return null
}

/** 扫描 SSE 流里的每一行，合并 OpenAI / Responses / Anthropic 的流式用量 */
class SseUsageAccumulator {
  private carry = ''
  private model?: string
  private input = 0
  private output = 0
  private cacheRead = 0
  private cacheWrite = 0
  private hasData = false

  feed(chunk: string) {
    const combined = this.carry + chunk
    const lines = combined.split(/\r?\n/)
    this.carry = lines.pop() ?? ''
    for (const line of lines) this.processLine(line)
  }

  finish(): ExtractedUsage | null {
    if (this.carry.trim()) this.processLine(this.carry)
    this.carry = ''
    if (!this.hasData || this.input + this.output + this.cacheRead + this.cacheWrite <= 0) return null
    return {
      model: this.model,
      input: this.input,
      output: this.output,
      cacheRead: this.cacheRead,
      cacheWrite: this.cacheWrite
    }
  }

  private processLine(line: string) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) return
    const payload = trimmed.slice(5).trim()
    if (!payload || payload === '[DONE]') return
    if (!payload.includes('"usage"') && !payload.includes('"model"')) return
    let obj: any
    try {
      obj = JSON.parse(payload)
    } catch {
      return
    }
    if (!this.model) {
      if (typeof obj.model === 'string') this.model = obj.model
      else if (typeof obj.message?.model === 'string') this.model = obj.message.model
      else if (typeof obj.response?.model === 'string') this.model = obj.response.model
    }
    const extracted = extractFromObject(obj)
    if (!extracted) return
    this.hasData = true
    if (extracted.model) this.model = extracted.model
    // Anthropic 流式里 message_start 给 input/cache，message_delta 给最终 output；
    // OpenAI 流式里最后一个 chunk 给完整 usage；取最大值即可兼容两者
    if (extracted.input > 0) this.input = Math.max(this.input, extracted.input)
    if (extracted.output > 0) this.output = Math.max(this.output, extracted.output)
    if (extracted.cacheRead > 0) this.cacheRead = Math.max(this.cacheRead, extracted.cacheRead)
    if (extracted.cacheWrite > 0) this.cacheWrite = Math.max(this.cacheWrite, extracted.cacheWrite)
  }
}

export class LocalAccountingProxy {
  private server: http.Server | null = null
  private status: ProxyStatus
  private readonly ledgerPath: string
  private onChange: () => void

  constructor(dataDir: string, initialPort: number, onChange: () => void) {
    this.ledgerPath = path.join(dataDir, 'proxy-usage.jsonl')
    this.status = { running: false, port: initialPort }
    this.onChange = onChange
  }

  getStatus(): ProxyStatus {
    return { ...this.status }
  }

  /** 读取近 30 天明细与近 365 天热力图的本地记账 Token 统计 */
  getStats(now = Date.now()): TokenStats | undefined {
    if (!fs.existsSync(this.ledgerPath)) return undefined
    let raw: string
    try {
      raw = fs.readFileSync(this.ledgerPath, 'utf8')
    } catch {
      return undefined
    }
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    const since30d = d.getTime() - 29 * DAY
    const sinceYear = d.getTime() - 364 * DAY

    const events: UsageEvent[] = []
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      try {
        const rec = JSON.parse(line) as LedgerEntry
        if (!Number.isFinite(rec.ts) || rec.ts < sinceYear) continue
        events.push({
          ts: rec.ts,
          model: `${rec.provider} · ${rec.model || 'unknown'}`,
          input: rec.input || 0,
          output: rec.output || 0,
          cacheRead: rec.cacheRead || 0,
          cacheWrite: rec.cacheWrite || 0
        })
      } catch {
        // 跳过坏行
      }
    }
    if (events.length === 0) return undefined
    return summarize(events, since30d, now, sinceYear)
  }

  private record(entry: LedgerEntry) {
    try {
      fs.mkdirSync(path.dirname(this.ledgerPath), { recursive: true })
      fs.appendFileSync(this.ledgerPath, JSON.stringify(entry) + '\n', 'utf8')
      this.onChange()
    } catch {
      // 写账本失败不影响正常转发
    }
  }

  async apply(enabled: boolean, port: number): Promise<ProxyStatus> {
    const safePort = Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 18420
    if (!enabled) {
      await this.stop()
      this.status = { running: false, port: safePort }
      return this.getStatus()
    }
    if (this.server && this.status.running && this.status.port === safePort) {
      return this.getStatus()
    }
    await this.stop()
    return this.start(safePort)
  }

  async stop(): Promise<void> {
    const srv = this.server
    this.server = null
    if (!srv) return
    await new Promise<void>((resolve) => {
      srv.close(() => resolve())
      setTimeout(resolve, 1000)
    })
    this.status = { running: false, port: this.status.port }
  }

  private start(port: number): Promise<ProxyStatus> {
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res)
      })
      server.once('error', (err: NodeJS.ErrnoException) => {
        this.server = null
        const msg =
          err.code === 'EADDRINUSE'
            ? `端口 ${port} 已被其他程序占用，请在设置里换一个端口（如 18421）`
            : `启动失败：${err.message}`
        this.status = { running: false, port, error: msg }
        resolve(this.getStatus())
      })
      server.listen(port, '127.0.0.1', () => {
        this.server = server
        this.status = { running: true, port }
        resolve(this.getStatus())
      })
    })
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = req.url ?? '/'
    if (req.method === 'GET' && (url === '/health' || url === '/')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, service: 'tokdeck-proxy', port: this.status.port }))
      return
    }

    const resolved = resolveTarget(url)
    if ('error' in resolved) {
      res.writeHead(resolved.status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: resolved.error }))
      return
    }

    // 读取客户端请求体
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    }
    const bodyBuf = chunks.length > 0 ? Buffer.concat(chunks) : undefined

    // 仅尝试读取请求体里的 model 名称作为备用（不记录任何提示词内容）
    let requestModel: string | undefined
    if (bodyBuf && bodyBuf.length < MAX_JSON_CAPTURE && (req.headers['content-type'] ?? '').includes('json')) {
      try {
        const parsed = JSON.parse(bodyBuf.toString('utf8')) as { model?: unknown }
        if (typeof parsed.model === 'string') requestModel = parsed.model
      } catch {
        // 忽略非 JSON
      }
    }

    // 组装转发请求头（过滤掉逐跳头和浏览器/Node 自动附加的 sec-* 限制头）
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase()
      if (v === undefined || REQUEST_HOP_HEADERS.has(lower) || lower.startsWith('sec-') || lower.startsWith('proxy-')) {
        continue
      }
      headers[k] = Array.isArray(v) ? v.join(', ') : v
    }

    const method = req.method ?? 'GET'
    const hasBody = method !== 'GET' && method !== 'HEAD' && bodyBuf && bodyBuf.length > 0

    let upstream: Response
    try {
      upstream = await net.fetch(resolved.targetUrl, {
        method,
        headers,
        body: hasBody ? new Uint8Array(bodyBuf) : undefined
      })
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: `转发请求失败：${err instanceof Error ? err.message : String(err)}` }))
      return
    }

    // 透传响应头（去掉编码与长度头，因为 net.fetch 已自动解压）
    const respHeaders: Record<string, string> = {}
    upstream.headers.forEach((value, key) => {
      if (!RESPONSE_HOP_HEADERS.has(key.toLowerCase())) respHeaders[key] = value
    })
    res.writeHead(upstream.status, respHeaders)

    if (!upstream.body) {
      res.end()
      return
    }

    const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase()
    const isSse = contentType.includes('text/event-stream')
    const isJson = contentType.includes('application/json')
    const sseAcc = isSse ? new SseUsageAccumulator() : null
    const jsonChunks: Buffer[] = []
    let jsonSize = 0
    const decoder = new TextDecoder('utf-8')

    const reader = upstream.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const buf = Buffer.from(value)
        res.write(buf)
        if (sseAcc) {
          sseAcc.feed(decoder.decode(value, { stream: true }))
        } else if (isJson && jsonSize + buf.length <= MAX_JSON_CAPTURE) {
          jsonChunks.push(buf)
          jsonSize += buf.length
        }
      }
      if (sseAcc) {
        const tail = decoder.decode()
        if (tail) sseAcc.feed(tail)
      }
    } catch {
      // 客户端提前断开或上游中断
    } finally {
      res.end()
    }

    // 仅在 HTTP 2xx 时提取并记录 Token 数量（不记录任何正文或密钥）
    if (upstream.ok) {
      let extracted: ExtractedUsage | null = null
      if (sseAcc) {
        extracted = sseAcc.finish()
      } else if (isJson && jsonChunks.length > 0) {
        try {
          extracted = extractFromObject(JSON.parse(Buffer.concat(jsonChunks).toString('utf8')))
        } catch {
          // 忽略非标准 JSON
        }
      }
      if (extracted) {
        this.record({
          ts: Date.now(),
          provider: resolved.provider,
          model: extracted.model ?? requestModel ?? 'unknown',
          input: extracted.input,
          output: extracted.output,
          cacheRead: extracted.cacheRead,
          cacheWrite: extracted.cacheWrite
        })
      }
    }
  }
}
