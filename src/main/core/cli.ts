// ─────────────────────────────────────────────────────────────
// 启动官方命令行工具（CLI）的三种方式：
//   1. find()          在 PATH 和候选路径里找到程序
//   2. jsonRpc()       用"一行一个 JSON"的方式和程序对话（Codex 的 app-server 就是这样）
//   3. runHiddenTui()  在看不见的伪终端里运行一个终端界面程序（反重力的 agy 需要这样）
// 插件只能启动自己在 executables 里声明过的程序。
// ─────────────────────────────────────────────────────────────
import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { getSinkPath, ensureSinkInstalled } from './statusline'

export interface JsonRpcClient {
  request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>
  notify(method: string, params?: unknown): void
  close(): void
}

export interface HiddenTuiOptions {
  args: string[]
  cwd: string
  /** 额外的环境变量 */
  env?: Record<string, string>
  /** 每隔一会儿检查一次，返回 true 就结束 */
  until: () => boolean
  timeoutMs: number
  /** until() 成立后再多等一会儿，让程序把数据写完 */
  graceMs?: number
  /** 每次收到输出时调用，可以根据屏幕上的文字回答提问（text 已去掉颜色等控制字符） */
  onOutput?: (text: string, write: (data: string) => void) => void
}

/** 去掉终端控制字符（颜色、光标移动等），只留下文字 */
export function stripAnsi(text: string): string {
  return text.replace(
    /\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b[=>]/g,
    ''
  )
}

export interface HiddenTuiResult {
  /** until() 成立了 */
  done: boolean
  /** 程序自己提前退出了 */
  exited: boolean
  /** 屏幕上最后显示的文字（已去掉控制字符），用来判断出了什么问题 */
  text: string
}

export interface CliTools {
  find(name: string, extraCandidates?: string[]): Promise<string | null>
  jsonRpc(exePath: string, args: string[]): JsonRpcClient
  runHiddenTui(exePath: string, options: HiddenTuiOptions): Promise<HiddenTuiResult>
  /** 状态栏接收器 statusline-sink.exe 的路径 */
  sinkPath(): string
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function createCliTools(allowedNames: string[]): CliTools {
  const allowed = new Set(allowedNames.map((n) => n.toLowerCase()))

  function assertAllowed(exePath: string) {
    const name = path.basename(exePath).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase()
    if (!allowed.has(name)) {
      throw new Error(`插件没有声明可以启动 ${name}，已被内核拦下`)
    }
  }

  return {
    async find(name, extraCandidates = []) {
      if (!allowed.has(name.toLowerCase())) throw new Error(`插件没有声明可以启动 ${name}`)
      const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
      const candidates = [...pathDirs.map((dir) => path.join(dir, `${name}.exe`)), ...extraCandidates]
      for (const candidate of candidates) {
        try {
          if (fs.statSync(candidate).isFile()) return candidate
        } catch {
          // 不存在就看下一个
        }
      }
      return null
    },

    jsonRpc(exePath, args) {
      assertAllowed(exePath)
      return startJsonRpc(exePath, args)
    },

    async runHiddenTui(exePath, options) {
      assertAllowed(exePath)
      return runInPseudoConsole(exePath, options)
    },

    sinkPath() {
      if (!ensureSinkInstalled()) {
        throw new Error('缺少 statusline-sink.exe。开发时请先运行 npm run build:sink')
      }
      return getSinkPath()
    }
  }
}

// ── JSON-RPC：一行发一个 JSON 请求，程序一行回一个 JSON ──────────────
function startJsonRpc(exePath: string, args: string[]): JsonRpcClient {
  const child = spawn(exePath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let nextId = 1
  let stderrTail = ''
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

  const failAll = (err: Error) => {
    for (const p of pending.values()) p.reject(err)
    pending.clear()
  }

  child.stderr.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-500)
  })
  child.on('error', (err) => failAll(new Error(`无法启动 ${path.basename(exePath)}：${err.message}`)))
  child.on('exit', (code) => {
    failAll(new Error(`${path.basename(exePath)} 已退出（代码 ${code}）${stderrTail ? '：' + stderrTail.trim() : ''}`))
  })

  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message: { id?: number; result?: unknown; error?: { message?: string } }
    try {
      message = JSON.parse(line)
    } catch {
      return // 不是 JSON 的行（比如日志）直接忽略
    }
    if (typeof message.id !== 'number' || !pending.has(message.id)) return
    const p = pending.get(message.id)!
    pending.delete(message.id)
    if (message.error) p.reject(new Error(message.error.message ?? '请求失败'))
    else p.resolve(message.result)
  })

  const send = (payload: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n')

  return {
    request<T>(method: string, params: unknown = {}, timeoutMs = 10000) {
      const id = nextId++
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`${method} 请求超时`))
        }, timeoutMs)
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer)
            resolve(v as T)
          },
          reject: (e) => {
            clearTimeout(timer)
            reject(e)
          }
        })
        send({ id, method, params })
      })
    },
    notify(method, params = {}) {
      send({ method, params })
    },
    close() {
      child.removeAllListeners('exit')
      failAll(new Error('连接已关闭'))
      if (!child.killed) child.kill()
    }
  }
}

// ── 伪终端：让需要终端窗口的程序以为自己开在终端里，但窗口是隐藏的 ─────────
async function runInPseudoConsole(exePath: string, options: HiddenTuiOptions): Promise<HiddenTuiResult> {
  // node-pty 是原生模块，按需加载：就算加载失败，也只影响用到它的插件
  const loaded = (await import('node-pty')) as typeof import('node-pty') & { default?: typeof import('node-pty') }
  const pty = typeof loaded.spawn === 'function' ? loaded : loaded.default!

  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  Object.assign(env, options.env)

  const term = pty.spawn(exePath, options.args, {
    name: 'xterm-256color',
    cols: 120,
    rows: 40,
    cwd: options.cwd,
    env
  })

  let exited = false
  let output = ''
  term.onExit(() => {
    exited = true
  })
  // 终端程序启动时会问"光标在哪""背景是什么颜色"，得有人回答，不然它会一直等
  term.onData((data) => {
    output = (output + data).slice(-64_000)
    if (data.includes('\x1b[6n')) term.write('\x1b[1;1R')
    if (data.includes('\x1b[c')) term.write('\x1b[?1;2c')
    if (data.includes('\x1b]10;?')) term.write('\x1b]10;rgb:ffff/ffff/ffff\x07')
    if (data.includes('\x1b]11;?')) term.write('\x1b]11;rgb:0000/0000/0000\x07')
    options.onOutput?.(stripAnsi(output), (d) => term.write(d))
  })

  const start = Date.now()
  let done = false
  try {
    while (Date.now() - start < options.timeoutMs && !exited) {
      if (options.until()) {
        await sleep(options.graceMs ?? 0)
        done = true
        break
      }
      await sleep(150)
    }
    return { done: done || options.until(), exited, text: stripAnsi(output) }
  } finally {
    try {
      term.kill()
    } catch {
      // 已经退出了
    }
    // 调试模式下，把程序在隐藏终端里输出的内容存下来，方便排查
    const debugDir = process.env.TOKDECK_DEBUG_DIR
    if (debugDir) {
      fs.mkdirSync(debugDir, { recursive: true })
      fs.writeFileSync(path.join(debugDir, `pty-${path.basename(exePath)}.log`), output)
    }
  }
}

// ── 查询 Microsoft Store 应用的安装位置（Codex 桌面版就装在那里） ─────────
const appxCache = new Map<string, { value: string | null; at: number }>()

export function appxInstallLocation(packageName: string): Promise<string | null> {
  const cached = appxCache.get(packageName)
  if (cached && (cached.value || Date.now() - cached.at < 10 * 60_000)) return Promise.resolve(cached.value)

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Command', `(Get-AppxPackage -Name '${packageName}' | Select-Object -First 1).InstallLocation`],
      { windowsHide: true, timeout: 8000 },
      (err, stdout) => {
        const value = !err && stdout.trim() ? stdout.trim() : null
        appxCache.set(packageName, { value, at: Date.now() })
        resolve(value)
      }
    )
  })
}
