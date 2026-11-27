// ─────────────────────────────────────────────────────────────
// 保存设置和密钥。文件放在 TokDeck 的数据文件夹里（程序旁边的 data\，见 paths.ts）：
//   config.json   普通设置、你添加了哪些服务
//   secrets.json  API Key 等密钥，用 Electron 的 safeStorage 加密
//
// safeStorage 在 Windows 上用的是系统自带的 DPAPI：
// 加密结果和你的 Windows 账户绑定，文件被拷到别的电脑或别的账户上也解不开。
// ─────────────────────────────────────────────────────────────
import { app, safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AppSettings, InstancePatch } from '../shared/types'

export interface StoredInstance {
  id: string
  pluginId: string
  name: string
  enabled: boolean
  settings: Record<string, string>
}

interface ConfigFile {
  version: 1
  settings: AppSettings
  instances: StoredInstance[]
  /** 是否已经完成首次设置向导 */
  setupDone: boolean
}

const DEFAULT_SETTINGS: AppSettings = {
  refreshMinutes: 15,
  openAtLogin: false,
  blockChinaIp: true,
  proxy: { enabled: false, port: 18420 },
  floating: { visible: false, mode: 'top' }
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

function writeJsonAtomic(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, file)
}

export class Store {
  private readonly configPath = path.join(app.getPath('userData'), 'config.json')
  private readonly secretsPath = path.join(app.getPath('userData'), 'secrets.json')
  private config: ConfigFile
  /** instanceId → 字段名 → 加密后的密文（base64） */
  private secrets: Record<string, Record<string, string>>

  constructor() {
    const loaded = readJson<Partial<ConfigFile>>(this.configPath)
    this.config = {
      version: 1,
      settings: {
        ...DEFAULT_SETTINGS,
        ...loaded?.settings,
        proxy: { ...DEFAULT_SETTINGS.proxy, ...loaded?.settings?.proxy },
        floating: { ...DEFAULT_SETTINGS.floating, ...loaded?.settings?.floating }
      },
      instances: loaded?.instances ?? [],
      setupDone: loaded?.setupDone ?? false
    }
    this.secrets = readJson(this.secretsPath) ?? {}
  }

  private save() {
    writeJsonAtomic(this.configPath, this.config)
  }

  // ── 设置 ──
  settings(): AppSettings {
    return this.config.settings
  }

  updateSettings(patch: Partial<AppSettings>) {
    this.config.settings = {
      ...this.config.settings,
      ...patch,
      proxy: { ...this.config.settings.proxy, ...patch.proxy },
      floating: { ...this.config.settings.floating, ...patch.floating }
    }
    this.save()
  }

  // ── 服务实例 ──
  instances(): StoredInstance[] {
    return this.config.instances
  }

  instance(id: string): StoredInstance | undefined {
    return this.config.instances.find((i) => i.id === id)
  }

  addInstance(pluginId: string, name: string, settings: Record<string, string>): StoredInstance {
    const instance: StoredInstance = { id: randomUUID(), pluginId, name, enabled: true, settings }
    this.config.instances.push(instance)
    this.save()
    return instance
  }

  updateInstance(id: string, patch: InstancePatch) {
    const instance = this.instance(id)
    if (!instance) throw new Error('找不到这个服务')
    if (patch.name !== undefined) instance.name = patch.name
    if (patch.enabled !== undefined) instance.enabled = patch.enabled
    if (patch.settings) instance.settings = { ...instance.settings, ...patch.settings }
    this.save()
    for (const [key, value] of Object.entries(patch.secrets ?? {})) this.setSecret(id, key, value)
  }

  removeInstance(id: string) {
    this.config.instances = this.config.instances.filter((i) => i.id !== id)
    this.save()
    delete this.secrets[id]
    writeJsonAtomic(this.secretsPath, this.secrets)
  }

  // ── 首次设置 ──
  setupDone(): boolean {
    return this.config.setupDone
  }

  markSetupDone() {
    this.config.setupDone = true
    this.save()
  }

  // ── 密钥 ──
  setSecret(instanceId: string, key: string, value: string) {
    const bucket = (this.secrets[instanceId] ??= {})
    if (value === '') {
      delete bucket[key]
    } else {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密功能不可用，无法安全保存密钥')
      bucket[key] = safeStorage.encryptString(value).toString('base64')
    }
    writeJsonAtomic(this.secretsPath, this.secrets)
  }

  getSecret(instanceId: string, key: string): string | undefined {
    const encrypted = this.secrets[instanceId]?.[key]
    if (!encrypted) return undefined
    try {
      return safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
    } catch {
      return undefined // 换了 Windows 账户等情况，解不开
    }
  }

  secretKeys(instanceId: string): string[] {
    return Object.keys(this.secrets[instanceId] ?? {})
  }
}
