// ─────────────────────────────────────────────────────────────
// 插件接口：每个内置插件都按这个格式来写。
//
// 插件只做这几件事：
//   1. 声明自己是谁、需要用户填什么、能访问哪些域名、能启动哪些程序；
//   2. detect()：（可选）在这台电脑上找一找有没有装、装在哪里，找到了就把位置交给用户确认；
//   3. fetch()：按用户确认过的设置把数据取回来，整理成统一格式（Snapshot）；
//   4. cleanup()：（可选）用户清空本地数据时，撤销插件对其他软件做过的修改。
//
// 联网、启动程序、读密钥这些敏感操作都通过 ctx（上下文）交给内核去做，
// 内核会检查插件有没有提前声明过，没声明就拒绝。
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs'
import type { Category, FieldSpec, Snapshot } from '../../shared/types'
import type { HttpClient } from '../core/http'
import type { CliTools } from '../core/cli'

/** fetch() 的返回值：Snapshot 去掉由内核负责填的几个字段 */
export type FetchResult = Omit<Snapshot, 'instanceId' | 'status' | 'fetchedAt'>

export type RefreshTrigger = 'auto' | 'manual'

export interface PluginContext {
  instanceId: string
  /** 本次刷新是如何触发的：auto（启动/定时/保存设置）或 manual（用户手动点击刷新/查询） */
  trigger: RefreshTrigger
  /** 用户填写的非敏感设置（包括程序位置、数据文件夹） */
  settings: Record<string, string>
  /** 读取已加密保存的密钥 */
  secret(key: string): string | undefined
  /** 保存插件自己的非敏感设置（比如"用户已同意某件事"） */
  saveSettings(patch: Record<string, string>): void
  /** 只能访问插件声明过的域名 */
  http: HttpClient
  /** 只能启动插件声明过的程序 */
  cli: CliTools
}

/** detect() 的结果 */
export interface Detection {
  found: boolean
  summary: string
  /** 找到的位置，会作为默认值填进设置里，用户可以改 */
  settings: Record<string, string>
}

export interface Plugin {
  id: string
  name: string
  category: Category
  description: string
  fields: FieldSpec[]
  autoDetect?: boolean
  singleton?: boolean

  /** 允许访问的固定域名 */
  hosts?: string[]
  /** 允许访问用户在某个字段里填写的域名（中转站用） */
  hostFromSetting?: string
  /** 允许启动的程序名（不带 .exe） */
  executables?: string[]

  /** 自动检测：本机有没有装这个工具、装在哪里 */
  detect?(): Promise<Detection>
  /** 取数据 */
  fetch(ctx: PluginContext): Promise<FetchResult>
  /** 执行操作按钮，返回给用户看的结果 */
  runAction?(actionId: string, ctx: PluginContext): Promise<string>
  /** 清空本地数据时调用：撤销对其他软件的修改，返回给用户看的说明 */
  cleanup?(settings: Record<string, string>): Promise<string | undefined>
}

/** 一个什么都不做的函数，只是让编辑器能检查插件写得对不对 */
export function definePlugin(plugin: Plugin): Plugin {
  return plugin
}

/**
 * "还缺设置"：比如没找到程序、没选数据文件夹。
 * 和普通错误不同，界面会把它显示成"需要设置"，并引导用户去填。
 */
export class NeedsSetupError extends Error {}

/** 把错误对象转成给人看的一句话 */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 检查用户填的路径存在；不存在就抛出"需要设置" */
export function requirePath(value: string | undefined, what: string, hint: string): string {
  if (!value?.trim()) throw new NeedsSetupError(`还没有设置${what}。${hint}`)
  if (!fs.existsSync(value)) throw new NeedsSetupError(`找不到${what}：${value}。${hint}`)
  return value
}
