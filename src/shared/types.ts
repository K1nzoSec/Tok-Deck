// ─────────────────────────────────────────────────────────────
// 统一数据模型：主进程和界面共用的"数据格式约定"。
// 不管是哪家服务，插件都必须把数据整理成这里定义的格式，
// 这样界面只需要认识一种格式，加新服务时不用改界面。
// ─────────────────────────────────────────────────────────────

/** 服务分三类，对应侧边栏的三个分组 */
export type Category = 'subscription' | 'api' | 'relay'

/** 插件需要用户填写的一个字段，比如 API Key、程序位置 */
export interface FieldSpec {
  key: string
  label: string
  /**
   * text / url：普通文字
   * secret：密钥，加密保存，永远不会发回界面
   * file / folder：电脑上的一个文件或文件夹，界面会显示"浏览…"按钮
   * boolean：开关复选框（值为 'yes' 或 ''）
   */
  kind: 'text' | 'url' | 'secret' | 'file' | 'folder' | 'boolean'
  placeholder?: string
  help?: string
  optional?: boolean
  /** file 类型可以限制文件类型，比如只能选 .exe */
  extensions?: string[]
}

/** 插件提供的操作按钮，比如"启用限额同步" */
export interface ActionSpec {
  id: string
  label: string
  description?: string
}

/** 插件的"说明书"：界面靠它知道这个插件叫什么、要填什么 */
export interface PluginInfo {
  id: string
  name: string
  category: Category
  description: string
  fields: FieldSpec[]
  /** 本机程序类插件：可以自动检测位置 */
  autoDetect?: boolean
  /** 只能添加一个（比如订阅），中转站可以添加多个 */
  singleton?: boolean
}

/** 用户添加的一个服务实例。同一个插件可以有多个实例（比如两个中转站） */
export interface Instance {
  id: string
  pluginId: string
  name: string
  enabled: boolean
  /** 非敏感设置，比如中转站地址、程序位置 */
  settings: Record<string, string>
  /** 已保存了哪些密钥（只有名字，没有值） */
  secretKeys: string[]
}

/** 一个限额窗口，比如"5 小时窗口已用 42%" */
export interface QuotaWindow {
  id: string
  label: string
  /** 已用百分比，0–100 */
  usedPercent: number
  /** 重置时间（毫秒时间戳） */
  resetsAt?: number
}

/** 余额 */
export interface Balance {
  label?: string
  /** 'USD'、'CNY' 等 */
  currency: string
  amount: number
  /** 中转站的"无限额度"令牌 */
  unlimited?: boolean
}

/** 一组 token 计数 */
export interface TokenCounts {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  total: number
}

/** token 统计：今天、近 30 天、按模型、按天、近一年每日热力图 */
export interface TokenStats {
  today: TokenCounts
  last30d: TokenCounts
  byModel: { model: string; counts: TokenCounts }[]
  daily: { date: string; total: number }[]
  /** 近一年有消耗的日期 → 当天总 tokens（YYYY-MM-DD → 数量），用于渲染贡献热力图 */
  heatmap?: Record<string, number>
}

/** 某个服务实例的一次数据快照，界面上显示的所有数字都来自这里 */
export interface Snapshot {
  instanceId: string
  /** setup：还缺设置（比如没找到程序位置），需要用户去填 */
  status: 'idle' | 'loading' | 'ok' | 'error' | 'setup'
  fetchedAt?: number
  /** 套餐，比如 'ChatGPT Plus' */
  plan?: string
  account?: string
  quotas?: QuotaWindow[]
  /** 限额数据的更新时间（被动数据可能不是最新的） */
  quotaUpdatedAt?: number
  balances?: Balance[]
  tokens?: TokenStats
  /** 给用户看的提示，比如"限额同步未启用" */
  notes?: string[]
  /** 当前可用的操作按钮 */
  actions?: ActionSpec[]
  /** status 为 error 或 setup 时，告诉用户哪里不对、该怎么做 */
  error?: string
}

/** 自动检测的结果：在这台电脑上有没有找到某个服务，找到了就带上位置 */
export interface DetectResult {
  pluginId: string
  found: boolean
  /** 一句话说明，比如"找到了 agy 程序" */
  summary: string
  /** 找到的位置，直接作为这个服务的设置 */
  settings: Record<string, string>
}

export type FloatingMode = 'top' | 'normal'

export interface ProxySettings {
  /** 是否启用本地记账转发口（默认关闭，不监听端口） */
  enabled: boolean
  /** 本机监听端口（仅绑定 127.0.0.1） */
  port: number
}

export interface ProxyStatus {
  running: boolean
  port: number
  error?: string
}

export interface AppSettings {
  /** 自动刷新间隔（分钟），0 表示只手动刷新 */
  refreshMinutes: number
  openAtLogin: boolean
  /** 刷新前检测 IP 归属地：检测到中国大陆 IP 时自动停止刷新，保护海外账号安全 */
  blockChinaIp: boolean
  /** 本地记账转发口设置（默认关闭） */
  proxy: ProxySettings
  floating: {
    visible: boolean
    mode: FloatingMode
    x?: number
    y?: number
  }
}

/** IP 安全检测状态：每次打开和刷新前检测出口 IP，检测到中国大陆 IP 时自动停止刷新 */
export interface IpGuardState {
  status: 'idle' | 'checking' | 'ok' | 'blocked' | 'error'
  /** 两位国家/地区代码，如 'US'、'CN'、'JP'（不保存具体 IP 地址） */
  country?: string
  /** 中文地区名，如 '中国大陆'、'美国' */
  countryName?: string
  /** 检测来源域名，如 'www.cloudflare.com' */
  source?: string
  /** 上次检测的时间戳（毫秒） */
  checkedAt?: number
  /** 被拦截或检测失败时的提示文字 */
  message?: string
}

/** 界面需要的全部状态 */
export interface AppState {
  plugins: PluginInfo[]
  instances: Instance[]
  snapshots: Record<string, Snapshot>
  settings: AppSettings
  /** 是否已经完成首次设置；没完成时界面显示设置向导 */
  setupDone: boolean
  /** TokDeck 的数据文件夹 */
  dataDir: string
  /** IP 安全检测状态 */
  ipGuard: IpGuardState
  /** 本地记账转发口运行状态 */
  proxyStatus: ProxyStatus
  /** 本地记账转发口统计到的 API Token 用量（无记录时为 undefined） */
  proxyTokens?: TokenStats
}

export interface NewInstanceInput {
  pluginId: string
  name: string
  settings: Record<string, string>
  secrets: Record<string, string>
}

export interface InstancePatch {
  name?: string
  enabled?: boolean
  settings?: Record<string, string>
  /** 空字符串表示删除这个密钥 */
  secrets?: Record<string, string>
}

/** 首次设置时，用户确认要使用的一个服务 */
export interface SetupChoice {
  pluginId: string
  settings: Record<string, string>
}

export interface PickPathOptions {
  kind: 'file' | 'folder'
  title: string
  defaultPath?: string
  extensions?: string[]
}

/**
 * 预加载脚本暴露给界面的 API（window.tokdeck）。
 * 界面只能通过这些函数请主进程做事，不能直接读文件或联网。
 */
export interface TokDeckApi {
  getState(): Promise<AppState>
  refresh(instanceId?: string): Promise<void>
  addInstance(input: NewInstanceInput): Promise<void>
  updateInstance(id: string, patch: InstancePatch): Promise<void>
  removeInstance(id: string): Promise<void>
  runAction(instanceId: string, actionId: string): Promise<string>
  updateSettings(patch: Partial<AppSettings>): Promise<void>
  setFloatingVisible(visible: boolean): Promise<void>
  resizeFloating(width: number, height: number): Promise<void>
  showMain(): Promise<void>
  openExternal(url: string): Promise<void>
  /** 检测本机装了哪些服务、在哪里 */
  detectServices(): Promise<DetectResult[]>
  /** 完成首次设置 */
  completeSetup(choices: SetupChoice[]): Promise<void>
  /** 打开"选择文件/文件夹"对话框，返回选中的路径（取消返回 null） */
  pickPath(options: PickPathOptions): Promise<string | null>
  /** 打开数据文件夹 */
  openDataDir(): Promise<void>
  /** 清空本地数据（会先弹出确认框），确认后应用会重启 */
  resetData(): Promise<boolean>
  onState(callback: (state: AppState) => void): () => void
}
