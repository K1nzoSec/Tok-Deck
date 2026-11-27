// ─────────────────────────────────────────────────────────────
// 状态栏接收器（statusline-sink.exe）的管理。
//
// Claude Code 和反重力的 agy 都支持"状态栏命令"：它们会定期运行一个你指定的程序，
// 通过标准输入把一段 JSON（里面有限额数据）交给它。我们的接收器就是这个程序，
// 它把 JSON 存成文件，TokDeck 再去读这个文件。
//
// 接收器会被复制到 TokDeck 数据文件夹里的 bin\（见 paths.ts），
// Claude Code 的设置里记的就是这个位置。如果你把 TokDeck 挪了地方，
// 下次刷新时会自动把 Claude Code 里的命令改成新位置。
// ─────────────────────────────────────────────────────────────
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SINK_NAME = 'statusline-sink.exe'

function bundledSinkPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'bin', SINK_NAME)
    : path.join(app.getAppPath(), 'resources', 'bin', SINK_NAME)
}

export function getSinkPath(): string {
  return path.join(app.getPath('userData'), 'bin', SINK_NAME)
}

/**
 * 交给 Claude Code / agy 的状态栏命令，比如：
 *   C:/Users/<用户名>/AppData/Roaming/TokDeck/bin/statusline-sink.exe agy
 *
 * 注意：路径两边【不能加引号】。agy 是用 Go 写的，Go 会把引号转义成 \"，
 * 而 Windows 的 cmd 不认识这种写法，就会报"不是内部或外部命令"。
 * 用正斜杠 / 是为了让 cmd、PowerShell、bash 三种终端都能直接运行。
 * 路径里有空格时，换成 Windows 的 8.3 短路径（比如 C:/Users/ZHANGS~1/...）来避开空格。
 */
export function sinkCommand(mode: 'claude' | 'agy'): string {
  let exe = getSinkPath()
  if (/\s/.test(exe)) exe = shortPath(exe) ?? `"${exe}"`
  return `${exe.replace(/\\/g, '/')} ${mode}`
}

function shortPath(longPath: string): string | undefined {
  // windowsVerbatimArguments：命令行原样交给 cmd，不让 Node 再加一层引号
  const result = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${longPath}") do @echo %~sI"`], {
    windowsVerbatimArguments: true,
    windowsHide: true,
    encoding: 'utf8'
  })
  const out = result.status === 0 ? result.stdout.trim() : ''
  return out && !/\s/.test(out) ? out : undefined
}

/** 接收器把数据写在 bin 旁边的 statusline 文件夹里（接收器自己也按这个规则找） */
export function statuslineDir(): string {
  return path.join(app.getPath('userData'), 'statusline')
}

const fileHash = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

/**
 * 把打包带的接收器复制到固定位置。返回接收器是否可用。
 * 直接比较文件内容来判断要不要更新：Windows 复制文件时会保留原来的修改时间，
 * 用修改时间来判断新旧并不可靠。
 */
export function ensureSinkInstalled(): boolean {
  const src = bundledSinkPath()
  const dest = getSinkPath()
  if (fs.existsSync(src)) {
    try {
      if (!fs.existsSync(dest) || fileHash(src) !== fileHash(dest)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.copyFileSync(src, dest)
      }
    } catch (err) {
      // 接收器正被 Claude Code 或 agy 调用时会复制失败，下次启动再试，这次先用旧的
      console.warn('更新 statusline-sink.exe 失败：', err)
    }
  }
  return fs.existsSync(dest)
}

// ── 读写 JSON 的小工具 ─────────────────────────────────────────
function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

/** 先写临时文件再改名，避免写到一半断电导致文件损坏 */
function writeJsonAtomic(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
}

// ── Claude Code ───────────────────────────────────────────────
interface StatusLineSetting {
  type?: string
  command?: string
  padding?: number
}

// 下面的函数都要传入 claudeDir：Claude Code 的数据文件夹（用户在 TokDeck 里选的那个，
// 通常是 C:\Users\用户名\.claude），它的 settings.json 就在这个文件夹里。
const claudeSettingsPath = (claudeDir: string) => path.join(claudeDir, 'settings.json')
const claudeOriginalPath = () => path.join(statuslineDir(), 'claude-original.json')
const claudeLimitsPath = () => path.join(statuslineDir(), 'claude-code.json')

function isOurs(statusLine: StatusLineSetting | undefined): boolean {
  return typeof statusLine?.command === 'string' && statusLine.command.includes(SINK_NAME)
}

export function isClaudeSyncEnabled(claudeDir: string): boolean {
  const settings = readJson<{ statusLine?: StatusLineSetting }>(claudeSettingsPath(claudeDir))
  return isOurs(settings?.statusLine)
}

/**
 * 启用限额同步：把 Claude Code 的状态栏命令换成我们的接收器。
 * 你原来的状态栏命令会被记下来，接收器每次都会替你转交给它，所以显示效果不变。
 */
export function enableClaudeSync(claudeDir: string): string {
  if (!ensureSinkInstalled()) {
    throw new Error('缺少 statusline-sink.exe。开发时请先运行 npm run build:sink')
  }
  const file = claudeSettingsPath(claudeDir)
  let settings: Record<string, unknown> & { statusLine?: StatusLineSetting } = {}
  if (fs.existsSync(file)) {
    const parsed = readJson<typeof settings>(file)
    if (!parsed) throw new Error('Claude Code 的 settings.json 不是合法的 JSON。为了不弄坏它，这次没有修改。')
    settings = parsed
    const backup = `${file}.tokdeck-backup`
    if (!fs.existsSync(backup)) fs.copyFileSync(file, backup)
  }
  if (isOurs(settings.statusLine)) return '限额同步已经是启用状态。'

  writeJsonAtomic(claudeOriginalPath(), { statusLine: settings.statusLine ?? null })
  const next: StatusLineSetting = { type: 'command', command: sinkCommand('claude') }
  if (settings.statusLine?.padding !== undefined) next.padding = settings.statusLine.padding
  settings.statusLine = next
  writeJsonAtomic(file, settings)
  return '已启用。下次在 Claude Code 里收到回复后，限额就会同步过来。'
}

/** 停用限额同步：恢复你原来的状态栏设置 */
export function disableClaudeSync(claudeDir: string): string {
  const file = claudeSettingsPath(claudeDir)
  const settings = readJson<Record<string, unknown> & { statusLine?: StatusLineSetting }>(file)
  if (!settings || !isOurs(settings.statusLine)) return '限额同步本来就没有启用。'

  const original = readJson<{ statusLine: StatusLineSetting | null }>(claudeOriginalPath())?.statusLine
  if (original) settings.statusLine = original
  else delete settings.statusLine
  // settings.json 本来不存在、是启用同步时才建的：恢复成"没有这个文件"
  if (Object.keys(settings).length === 0 && !fs.existsSync(`${file}.tokdeck-backup`)) {
    fs.rmSync(file, { force: true })
  } else {
    writeJsonAtomic(file, settings)
  }
  return '已停用，并恢复了你原来的 Claude Code 设置。'
}

/** 如果已启用、但命令写法或位置变了（比如 TokDeck 挪了文件夹），就更新成新的 */
export function repairClaudeSyncCommand(claudeDir: string) {
  const file = claudeSettingsPath(claudeDir)
  const settings = readJson<Record<string, unknown> & { statusLine?: StatusLineSetting }>(file)
  if (!settings || !isOurs(settings.statusLine)) return
  const expected = sinkCommand('claude')
  if (settings.statusLine!.command === expected) return
  settings.statusLine = { ...settings.statusLine, command: expected }
  writeJsonAtomic(file, settings)
}

/** 接收器每次被 Claude Code 调用都会记一笔：用来判断"从没被调用"还是"调用了但没有限额数据" */
export function readClaudePing(): { at: number; hasLimits: boolean } | undefined {
  return readJson(path.join(statuslineDir(), 'claude-ping.json'))
}

/** 命令行版 Claude Code 装了没有（桌面 app 不运行状态栏命令，只有命令行版会） */
export function claudeCliInstalled(): boolean {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  dirs.push(path.join(os.homedir(), '.local', 'bin'))
  return dirs.some((dir) => ['claude.exe', 'claude.cmd'].some((name) => fs.existsSync(path.join(dir, name))))
}

export interface ClaudeLimitWindow {
  used_percentage?: number
  resets_at?: number
}

export interface ClaudeLimitSnapshot {
  receivedAt: number
  rate_limits: Record<string, ClaudeLimitWindow | null>
}

export function readClaudeLimits(): ClaudeLimitSnapshot | undefined {
  return readJson<ClaudeLimitSnapshot>(claudeLimitsPath())
}

// ── 反重力 agy：接收器在拿不到输出路径时，会写到这个备用位置 ─────────────
export const agyFallbackPath = () => path.join(statuslineDir(), 'agy.json')
