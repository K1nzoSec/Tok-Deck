// ─────────────────────────────────────────────────────────────
// 调度中心：管理所有服务实例，按时刷新，把结果推给界面。
//
// 刷新一个服务的流程：
//   1. 找到它对应的插件；
//   2. 给插件准备一个"上下文"（只放行它声明过的域名和程序）；
//   3. 调用插件的 fetch()；
//   4. 把结果存成 Snapshot，通知界面更新。
// 刷新失败时保留上次的数据，只是标上错误信息。
// 如果是"还缺设置"（比如没选程序位置），状态标成 setup，界面会引导用户去填。
// ─────────────────────────────────────────────────────────────
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import type {
  AppState,
  DetectResult,
  InstancePatch,
  IpGuardState,
  NewInstanceInput,
  PluginInfo,
  SetupChoice,
  Snapshot
} from '../shared/types'
import { createCliTools } from './core/cli'
import { createHttpClient } from './core/http'
import { checkIpCountry } from './core/ip-guard'
import { LocalAccountingProxy } from './core/proxy'
import { builtinPlugins, findPlugin } from './plugins'
import { errorMessage, NeedsSetupError, type Plugin, type PluginContext, type RefreshTrigger } from './plugins/types'
import type { Store, StoredInstance } from './store'

function toInfo(p: Plugin): PluginInfo {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    description: p.description,
    fields: p.fields,
    autoDetect: p.autoDetect,
    singleton: p.singleton
  }
}

/** 检查用户填的值：必填项不能空，文件/文件夹必须存在 */
function validateFields(plugin: Plugin, settings: Record<string, string>, secrets: Record<string, string>) {
  for (const field of plugin.fields) {
    const value = (field.kind === 'secret' ? secrets[field.key] : settings[field.key])?.trim()
    if (!value) {
      if (!field.optional) throw new Error(`请填写"${field.label}"`)
      continue
    }
    if ((field.kind === 'file' || field.kind === 'folder') && !fs.existsSync(value)) {
      throw new Error(`"${field.label}"填写的位置不存在：${value}`)
    }
  }
}

export class Hub extends EventEmitter {
  private snapshots: Record<string, Snapshot> = {}
  private inFlight = new Map<string, Promise<void>>()
  private timer?: NodeJS.Timeout
  private ipGuard: IpGuardState = { status: 'idle' }
  private ipCheckInFlight?: Promise<IpGuardState>
  private proxy: LocalAccountingProxy

  constructor(
    private store: Store,
    private dataDir: string
  ) {
    super()
    this.proxy = new LocalAccountingProxy(dataDir, store.settings().proxy.port, () => this.changed())
  }

  getState(): AppState {
    return {
      plugins: builtinPlugins.map(toInfo),
      instances: this.store.instances().map((i) => ({ ...i, secretKeys: this.store.secretKeys(i.id) })),
      snapshots: this.snapshots,
      settings: this.store.settings(),
      setupDone: this.store.setupDone(),
      dataDir: this.dataDir,
      ipGuard: this.ipGuard,
      proxyStatus: this.proxy.getStatus(),
      proxyTokens: this.proxy.getStats()
    }
  }

  /** 按当前设置启动或停止本地记账转发口 */
  async syncProxy() {
    const { enabled, port } = this.store.settings().proxy
    await this.proxy.apply(enabled, port)
    this.changed()
  }

  async stopProxy() {
    await this.proxy.stop()
  }

  private changed() {
    this.emit('changed', this.getState())
  }

  // ── 首次设置 ──────────────────────────────────────────────────
  /** 在这台电脑上找一找各个本机服务装在哪里。只是"找"，不保存任何东西 */
  async detectServices(): Promise<DetectResult[]> {
    const results: DetectResult[] = []
    for (const plugin of builtinPlugins) {
      if (!plugin.autoDetect || !plugin.detect) continue
      try {
        const detection = await plugin.detect()
        results.push({ pluginId: plugin.id, ...detection })
      } catch (err) {
        results.push({ pluginId: plugin.id, found: false, summary: `检测失败：${errorMessage(err)}`, settings: {} })
      }
    }
    return results
  }

  /** 用户在设置向导里确认后：添加选中的服务，保存用户确认过的位置 */
  async completeSetup(choices: SetupChoice[]) {
    for (const choice of choices) {
      const plugin = findPlugin(choice.pluginId)
      if (!plugin) continue
      validateFields(plugin, choice.settings, {})
    }
    for (const choice of choices) {
      const plugin = findPlugin(choice.pluginId)!
      const existing = plugin.singleton ? this.store.instances().find((i) => i.pluginId === plugin.id) : undefined
      if (existing) this.store.updateInstance(existing.id, { settings: choice.settings })
      else this.store.addInstance(plugin.id, plugin.name, choice.settings)
    }
    this.store.markSetupDone()
    this.changed()
    void this.refresh(undefined, 'auto')
  }

  // ── 刷新与 IP 安全检测 ─────────────────────────────────────────
  /** 停止定时自动刷新 */
  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  /** 按设置里的间隔定时刷新（检测到中国大陆 IP 被拦截时不启动） */
  startTimer() {
    this.stopTimer()
    if (this.store.settings().blockChinaIp && this.ipGuard.status === 'blocked') return
    const minutes = this.store.settings().refreshMinutes
    if (minutes > 0) this.timer = setInterval(() => void this.refresh(undefined, 'auto'), minutes * 60_000)
  }

  /** 用户在设置里切换"中国 IP 自动停止刷新"开关时调用 */
  onIpGuardSettingChanged(enabled: boolean) {
    if (!enabled) {
      this.ipGuard = { status: 'idle' }
      this.startTimer()
      this.changed()
    } else {
      void this.ensureSafeIp()
    }
  }

  /**
   * 刷新前检测当前出口 IP 归属地。
   * 返回 true 表示允许继续刷新；返回 false 表示已拦截（中国大陆 IP 或检测失败）。
   */
  private async ensureSafeIp(): Promise<boolean> {
    if (!this.store.settings().blockChinaIp) {
      if (this.ipGuard.status !== 'idle') {
        this.ipGuard = { status: 'idle' }
        this.changed()
      }
      return true
    }

    if (!this.ipCheckInFlight) {
      this.ipGuard = { ...this.ipGuard, status: 'checking' }
      this.changed()
      this.ipCheckInFlight = checkIpCountry()
        .then((result) => {
          if (!this.store.settings().blockChinaIp) {
            this.ipGuard = { status: 'idle' }
            this.changed()
            return this.ipGuard
          }
          this.ipGuard = result
          if (result.status === 'blocked') {
            this.stopTimer()
          } else if (result.status === 'ok' && !this.timer) {
            this.startTimer()
          }
          this.changed()
          return result
        })
        .finally(() => {
          this.ipCheckInFlight = undefined
        })
    }

    const result = await this.ipCheckInFlight
    return !this.store.settings().blockChinaIp || result.status === 'ok'
  }

  async refresh(instanceId?: string, trigger: RefreshTrigger = 'manual') {
    const targets = instanceId
      ? this.store.instances().filter((i) => i.id === instanceId)
      : this.store.instances().filter((i) => i.enabled)
    if (targets.length === 0) return

    const safe = await this.ensureSafeIp()
    if (!safe) return

    await Promise.all(targets.map((i) => this.refreshOne(i, trigger)))
  }

  /** 同一个服务正在刷新时，不重复刷新 */
  private refreshOne(instance: StoredInstance, trigger: RefreshTrigger): Promise<void> {
    const running = this.inFlight.get(instance.id)
    if (running) return running
    const task = this.doRefresh(instance, trigger).finally(() => this.inFlight.delete(instance.id))
    this.inFlight.set(instance.id, task)
    return task
  }

  private async doRefresh(instance: StoredInstance, trigger: RefreshTrigger) {
    const plugin = findPlugin(instance.pluginId)
    const previous = this.snapshots[instance.id]
    if (!plugin) {
      this.snapshots[instance.id] = { instanceId: instance.id, status: 'error', error: `找不到插件 ${instance.pluginId}` }
      this.changed()
      return
    }

    this.snapshots[instance.id] = { ...previous, instanceId: instance.id, status: 'loading' }
    this.changed()
    try {
      const result = await plugin.fetch(this.contextFor(instance, plugin, trigger))
      this.snapshots[instance.id] = { instanceId: instance.id, status: 'ok', fetchedAt: Date.now(), ...result }
    } catch (err) {
      if (err instanceof NeedsSetupError) {
        // 还缺设置：不保留旧数据，直接引导用户去填
        this.snapshots[instance.id] = { instanceId: instance.id, status: 'setup', fetchedAt: Date.now(), error: err.message }
      } else {
        this.snapshots[instance.id] = {
          ...previous,
          instanceId: instance.id,
          status: 'error',
          fetchedAt: Date.now(),
          error: errorMessage(err)
        }
      }
    }
    this.changed()
  }

  /** 给插件准备上下文：只放行它声明过的域名和程序 */
  private contextFor(instance: StoredInstance, plugin: Plugin, trigger: RefreshTrigger): PluginContext {
    const hosts = [...(plugin.hosts ?? [])]
    if (plugin.hostFromSetting) {
      const raw = instance.settings[plugin.hostFromSetting]?.trim()
      if (raw) {
        try {
          hosts.push(new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname)
        } catch {
          // 地址填错了，插件请求时会报错
        }
      }
    }
    return {
      instanceId: instance.id,
      trigger,
      settings: instance.settings,
      secret: (key) => this.store.getSecret(instance.id, key),
      saveSettings: (patch) => this.store.updateInstance(instance.id, { settings: patch }),
      http: createHttpClient(hosts),
      cli: createCliTools(plugin.executables ?? [])
    }
  }

  // ── 界面发来的操作 ──────────────────────────────────────────────
  async addInstance(input: NewInstanceInput) {
    const plugin = findPlugin(input.pluginId)
    if (!plugin) throw new Error('找不到这个插件')
    if (plugin.singleton && this.store.instances().some((i) => i.pluginId === plugin.id)) {
      throw new Error(`${plugin.name} 已经添加过了`)
    }
    validateFields(plugin, input.settings, input.secrets)
    const instance = this.store.addInstance(plugin.id, input.name.trim() || plugin.name, input.settings)
    for (const [key, value] of Object.entries(input.secrets)) {
      if (value) this.store.setSecret(instance.id, key, value.trim())
    }
    this.changed()
    void this.refresh(instance.id, 'auto')
  }

  async updateInstance(id: string, patch: InstancePatch) {
    const instance = this.store.instance(id)
    const plugin = instance && findPlugin(instance.pluginId)
    if (instance && plugin && patch.settings) {
      // 只检查这次改了的文件/文件夹字段，避免旧的空字段挡住保存
      for (const field of plugin.fields) {
        const value = patch.settings[field.key]?.trim()
        if (value && (field.kind === 'file' || field.kind === 'folder') && !fs.existsSync(value)) {
          throw new Error(`"${field.label}"填写的位置不存在：${value}`)
        }
      }
    }
    this.store.updateInstance(id, patch)
    this.changed()
    void this.refresh(id, 'auto')
  }

  async removeInstance(id: string) {
    this.store.removeInstance(id)
    delete this.snapshots[id]
    this.changed()
  }

  async runAction(instanceId: string, actionId: string): Promise<string> {
    const instance = this.store.instance(instanceId)
    const plugin = instance && findPlugin(instance.pluginId)
    if (!instance || !plugin?.runAction) throw new Error('这个服务没有可执行的操作')
    const message = await plugin.runAction(actionId, this.contextFor(instance, plugin, 'manual'))
    await this.refresh(instanceId, 'manual')
    if (this.store.settings().blockChinaIp && this.ipGuard.status === 'blocked') {
      return '检测到中国大陆 IP，已自动停止本次查询以保护账号安全。'
    }
    if (this.store.settings().blockChinaIp && this.ipGuard.status === 'error') {
      return 'IP 检测失败，已暂停本次查询。'
    }
    return message
  }

  // ── 清空本地数据 ────────────────────────────────────────────────
  /** 清空前调用：让每个插件撤销它对其他软件做过的修改。返回做了哪些事 */
  async undoExternalChanges(): Promise<string[]> {
    const done: string[] = []
    for (const plugin of builtinPlugins) {
      if (!plugin.cleanup) continue
      // 服务被移除过也要撤销（比如 agy 的信任记录），所以按插件逐个调用
      const instance = this.store.instances().find((i) => i.pluginId === plugin.id)
      try {
        const message = await plugin.cleanup(instance?.settings ?? {})
        if (message) done.push(message)
      } catch (err) {
        done.push(`${plugin.name}：撤销修改时出错（${errorMessage(err)}）`)
      }
    }
    return done
  }
}
