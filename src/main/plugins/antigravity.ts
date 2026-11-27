// Antigravity（反重力）插件
//
// 做法和之前的 AIQuotaWidget 一样，全部走官方途径：
//   1. 写一份临时设置，把 agy 的状态栏命令指向我们的接收器 statusline-sink.exe；
//   2. 在隐藏的伪终端里启动 `agy --settings 临时设置`；
//   3. agy 启动后会把状态 JSON（含 quota 额度）推给接收器，接收器存成文件；
//   4. 读到文件就关掉 agy，删掉临时文件。
// 不读登录凭证，不调用任何非公开接口，也不改 agy 的真实配置。
//
// 注意：agy 每进入一个新文件夹都会先问"是否信任这个文件夹"。所以它固定在一个
// TokDeck 专用的空文件夹里启动；第一次被问到时，要用户在界面上点"信任"才继续。
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { QuotaWindow } from '../../shared/types'
import type { HiddenTuiResult } from '../core/cli'
import { agyFallbackPath, sinkCommand } from '../core/statusline'
import { tmpDir } from '../paths'
import { definePlugin, NeedsSetupError, requirePath, type Detection, type FetchResult } from './types'
import { clampPercent } from './util'

const EXE_HINT =
  '请选择 agy.exe：通常在 C:\\Users\\你的用户名\\AppData\\Local\\agy\\bin\\agy.exe。如果还没安装，需要先安装 Antigravity 的命令行工具 agy（只装 Antigravity 桌面 IDE 不够）。'

/** 猜 agy.exe 的位置，只用来帮用户预先填好 */
function guessExe(): string | undefined {
  const candidates = [path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')]
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) candidates.push(path.join(dir, 'agy.exe'))
  return candidates.find((file) => fs.existsSync(file))
}

/** TokDeck 专用的空文件夹（在 TokDeck 的数据文件夹里），agy 在这里启动 */
const workspaceDir = () => path.join(app.getPath('userData'), 'agy-workspace')
const TRUST_PROMPT = 'Do you trust the contents of this project'
/** agy 自己的设置文件，它的信任列表 trustedWorkspaces 记在这里 */
const agySettingsPath = () => path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json')

const BUCKET_LABELS: Record<string, string> = {
  'gemini-5h': 'Gemini · 5 小时',
  'gemini-weekly': 'Gemini · 每周',
  'gemini-argon-wtu-weekly': 'Gemini Argon · 每周',
  '3p-5h': 'Claude / GPT · 5 小时',
  '3p-weekly': 'Claude / GPT · 每周'
}

function bucketLabel(key: string): string {
  if (BUCKET_LABELS[key]) return BUCKET_LABELS[key]
  let label = key.replace('-wtu-', ' ').replace(/-/g, ' ')
  if (label.startsWith('3p ')) label = '第三方 ' + label.slice(3)
  return label.replace(/ 5h$/, ' · 5 小时').replace(/ weekly$/, ' · 每周')
}

function sortOrder(key: string): number {
  if (key === 'gemini-5h') return 1
  if (key === 'gemini-weekly') return 2
  if (key.startsWith('gemini-')) return 3
  if (key === '3p-5h') return 10
  if (key === '3p-weekly') return 11
  return 50
}

interface AgyStatus {
  plan_tier?: string
  email?: string
  quota?: Record<string, { remaining_fraction?: number; reset_in_seconds?: number; reset_time?: string }>
}

function parseStatus(status: AgyStatus, receivedAt: number): FetchResult {
  const quotas: QuotaWindow[] = []
  for (const [key, bucket] of Object.entries(status.quota ?? {})) {
    if (typeof bucket?.remaining_fraction !== 'number') continue
    let resetsAt: number | undefined
    if (bucket.reset_time && !Number.isNaN(Date.parse(bucket.reset_time))) resetsAt = Date.parse(bucket.reset_time)
    else if (typeof bucket.reset_in_seconds === 'number') resetsAt = receivedAt + bucket.reset_in_seconds * 1000
    quotas.push({
      id: key,
      label: bucketLabel(key),
      // agy 给的是"剩余比例"，我们统一成"已用百分比"
      usedPercent: clampPercent((1 - bucket.remaining_fraction) * 100),
      resetsAt
    })
  }
  quotas.sort((a, b) => sortOrder(a.id) - sortOrder(b.id) || a.id.localeCompare(b.id))
  if (quotas.length === 0) throw new Error('agy 没有返回额度数据，请确认已经登录。')
  return { plan: status.plan_tier, account: status.email, quotas, quotaUpdatedAt: receivedAt }
}

const OPEN_TERMINAL = '（在开始菜单搜索"终端"并打开，输入 agy 后按回车）'

/**
 * 没拿到数据时，根据 agy 屏幕上的文字判断是哪一步出了问题，
 * 给用户一句"发生了什么 + 接下来做什么"，而不是笼统地说"失败了"。
 */
function diagnose(run: HiddenTuiResult): string {
  const text = run.text.replace(/\s+/g, ' ')

  const statuslineError = text.match(/Statusline error:\s*(.+?)(?:Full logs|$)/i)
  if (statuslineError) {
    // 报错里的中文可能是乱码（编码不同），把乱码换成省略号
    const detail = statuslineError[1].replace(/�+/g, '…').trim().slice(0, 200)
    return `agy 已经正常启动并登录，但它调用 TokDeck 的接收器时失败了。这是 TokDeck 的问题，不是你的设置问题，请到项目的 GitHub 页面提交 issue，并附上这段信息：${detail}`
  }
  if (/sign in|log in|login with|authenticate/i.test(text)) {
    return `agy 还没有登录。请打开终端运行 agy${OPEN_TERMINAL}，按提示用 Google 账号登录，然后回来点"刷新"。`
  }
  if (run.exited) {
    return `agy 启动后马上退出了。请打开终端运行一次 agy${OPEN_TERMINAL}，看看它显示了什么错误。`
  }
  if (!text.trim()) {
    return `agy 没有任何输出。请打开终端运行一次 agy${OPEN_TERMINAL}，确认它能正常打开。`
  }
  return '等了 45 秒，agy 已经打开但没有推送额度数据，可能是网络比较慢。可以点"刷新"再试一次；如果一直这样，请到项目的 GitHub 页面提交 issue。'
}

function readIfFresh(file: string, since: number): AgyStatus | undefined {
  try {
    if (fs.statSync(file).mtimeMs < since) return undefined
    return JSON.parse(fs.readFileSync(file, 'utf8')) as AgyStatus
  } catch {
    return undefined
  }
}

export default definePlugin({
  id: 'antigravity',
  name: 'Antigravity',
  category: 'subscription',
  description: 'Google AI 订阅里的 Antigravity（反重力）。在后台隐藏启动官方 agy 命令行，读取它推送的额度。',
  fields: [
    {
      key: 'exePath',
      label: 'agy 程序（agy.exe）',
      kind: 'file',
      extensions: ['exe'],
      placeholder: 'C:\\Users\\你的用户名\\AppData\\Local\\agy\\bin\\agy.exe',
      help: 'Antigravity 的命令行工具。通常在 C:\\Users\\你的用户名\\AppData\\Local\\agy\\bin\\agy.exe。使用前请先在终端运行一次 agy，用 Google 账号登录。'
    }
  ],
  autoDetect: true,
  singleton: true,
  executables: ['agy'],

  async detect(): Promise<Detection> {
    const exePath = guessExe()
    return exePath
      ? { found: true, summary: '找到了 agy 程序', settings: { exePath } }
      : { found: false, summary: '没找到 agy 程序', settings: {} }
  },

  async fetch(ctx) {
    const exe = requirePath(ctx.settings.exePath, ' agy 程序', EXE_HINT)
    if (path.basename(exe).toLowerCase() !== 'agy.exe') {
      throw new NeedsSetupError(`"${path.basename(exe)}" 不是 agy 程序，请选择 agy.exe。`)
    }

    // 每次的临时文件（设置、输出）放在 TokDeck 数据文件夹的 tmp 里，用完就删
    const runDir = path.join(tmpDir(), `agy-${randomUUID()}`)
    const outFile = path.join(runDir, 'status.json')
    const settingsFile = path.join(runDir, 'settings.json')
    fs.mkdirSync(runDir, { recursive: true })
    ctx.cli.sinkPath() // 确认接收器在，不在会直接报错
    fs.writeFileSync(settingsFile, JSON.stringify({ statusLine: { type: 'command', command: sinkCommand('agy'), enabled: true } }))
    // agy 的工作文件夹必须固定：agy 每遇到一个新文件夹都会问"是否信任"
    const workspace = workspaceDir()
    fs.mkdirSync(workspace, { recursive: true })
    const trusted = ctx.settings.workspaceTrusted === 'yes'
    let askedTrust = false

    const startedAt = Date.now()
    const read = () => readIfFresh(outFile, 0) ?? readIfFresh(agyFallbackPath(), startedAt)
    try {
      const run = await ctx.cli.runHiddenTui(exe, {
        args: ['--settings', settingsFile],
        cwd: workspace,
        env: { TOKDECK_SINK_OUT: outFile },
        until: () => read() !== undefined || (askedTrust && !trusted),
        // agy 有时要先重新登录（刷新凭证），会多花十几秒
        timeoutMs: 45000,
        graceMs: 600,
        onOutput: (text, write) => {
          if (askedTrust || !text.includes(TRUST_PROMPT)) return
          askedTrust = true
          if (trusted) {
            // 用户在界面上点过"信任这个文件夹"：按回车选默认的"信任"
            write('\r')
          } else {
            // 用户还没同意：明确选"No, exit"（方向键下 + 回车）。
            // 不能直接关掉 agy：实测直接关掉时，agy 会把文件夹记成"已信任"
            write('\x1b[B')
            setTimeout(() => write('\r'), 150)
          }
        }
      })

      if (askedTrust && !trusted) {
        return {
          notes: [`agy 第一次在 TokDeck 的专用文件夹里运行，需要你确认信任这个文件夹。它是空的，只用来读取额度：${workspace}`],
          actions: [
            {
              id: 'trust-workspace',
              label: '信任这个文件夹',
              description: '点击后，agy 询问时 TokDeck 会替你选择"信任"。只针对上面这一个空文件夹，agy 记住后就不会再问。'
            }
          ]
        }
      }
      const status = read()
      if (run.done && status) return parseStatus(status, Date.now())
      throw new Error(diagnose(run))
    } finally {
      // agy 退出需要一点时间，等它松开文件再删
      setTimeout(() => fs.rm(runDir, { recursive: true, force: true, maxRetries: 3 }, () => {}), 5000)
    }
  },

  async runAction(actionId, ctx) {
    if (actionId !== 'trust-workspace') throw new Error(`未知操作：${actionId}`)
    ctx.saveSettings({ workspaceTrusted: 'yes' })
    return '好的，正在重新读取额度…'
  },

  /** 清空数据时：把 TokDeck 的专用文件夹从 agy 的信任列表里删掉，其他条目不动 */
  async cleanup() {
    const file = agySettingsPath()
    let settings: { trustedWorkspaces?: string[] } & Record<string, unknown>
    try {
      settings = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return undefined // 没有这个文件，或者不是合法 JSON：不碰它
    }
    const ours = workspaceDir().toLowerCase()
    const list = settings.trustedWorkspaces
    if (!Array.isArray(list) || !list.some((p) => String(p).toLowerCase() === ours)) return undefined
    settings.trustedWorkspaces = list.filter((p) => String(p).toLowerCase() !== ours)
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', 'utf8')
    return '已从 agy 的信任列表里删掉 TokDeck 的专用文件夹'
  }
})
