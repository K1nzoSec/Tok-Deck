// 应用设置
import { Check, Copy, FolderOpen, Trash } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppSettings, FloatingMode, IpGuardState, ProxyStatus, TokenStats } from '../../../shared/types'
import { formatTokens } from '../lib/format'
import { api } from '../lib/state'

const INTERVALS = [
  { value: 0, label: '只手动刷新' },
  { value: 5, label: '每 5 分钟' },
  { value: 15, label: '每 15 分钟' },
  { value: 30, label: '每 30 分钟' },
  { value: 60, label: '每小时' }
]

const PROXY_GUIDE = [
  { label: 'DeepSeek', path: '/deepseek/v1' },
  { label: 'OpenRouter', path: '/openrouter/v1' },
  { label: '通义千问 Qwen（阿里百炼）', path: '/qwen/v1' },
  { label: '豆包 Seed（火山方舟）', path: '/seed' },
  { label: '小米 MiMo', path: '/mimo/v1' },
  { label: '智谱 GLM', path: '/glm' },
  { label: 'Kimi（月之暗面）', path: '/moonshot/v1' },
  { label: '硅基流动', path: '/siliconflow/v1' },
  { label: 'OpenAI', path: '/openai/v1' },
  { label: 'Anthropic', path: '/anthropic' },
  { label: '任意自定义 / 中转站', path: '/to/https://你的站点/v1' }
]

function ipGuardSummary(ipGuard: IpGuardState): string {
  if (ipGuard.status === 'checking') return '正在检测当前出口 IP…'
  if (ipGuard.status === 'ok') {
    const place = ipGuard.countryName ? `${ipGuard.countryName} (${ipGuard.country})` : ipGuard.country
    return `最近检测通过：${place}`
  }
  if (ipGuard.status === 'blocked') {
    const place = ipGuard.countryName ? `${ipGuard.countryName} (${ipGuard.country})` : ipGuard.country
    return `已拦截：检测到${place} IP，刷新已自动停止`
  }
  if (ipGuard.status === 'error') return '最近一次 IP 检测失败，刷新已暂停'
  return '尚未检测（将在下次刷新前自动检测）'
}

export function SettingsView({
  settings,
  dataDir,
  ipGuard,
  proxyStatus,
  proxyTokens
}: {
  settings: AppSettings
  dataDir: string
  ipGuard: IpGuardState
  proxyStatus: ProxyStatus
  proxyTokens?: TokenStats
}) {
  const [portInput, setPortInput] = useState(String(settings.proxy.port))
  const [portError, setPortError] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  useEffect(() => {
    setPortInput(String(settings.proxy.port))
  }, [settings.proxy.port])

  function applyPort() {
    const num = Number.parseInt(portInput.trim(), 10)
    if (!Number.isInteger(num) || num < 1024 || num > 65535) {
      setPortError('端口号必须在 1024 到 65535 之间')
      return
    }
    setPortError(null)
    if (num !== settings.proxy.port) {
      void api.updateSettings({ proxy: { ...settings.proxy, port: num } })
    }
  }

  function copyUrl(key: string, url: string) {
    void navigator.clipboard.writeText(url)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500)
  }
  return (
    <div className="page">
      <div className="page-head">
        <h1>设置</h1>
      </div>
      <div className="card">
        <div className="form">
          <div className="field">
            <label>自动刷新</label>
            <select
              className="select"
              value={settings.refreshMinutes}
              onChange={(e) => api.updateSettings({ refreshMinutes: Number(e.target.value) })}
            >
              {INTERVALS.map((i) => (
                <option key={i.value} value={i.value}>
                  {i.label}
                </option>
              ))}
            </select>
            <div className="help">反重力每次刷新都要在后台启动一次 agy，间隔太短会多占一些资源。</div>
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={settings.floating.visible}
              onChange={(e) => api.setFloatingVisible(e.target.checked)}
            />
            显示悬浮条
          </label>

          <div className="field">
            <label>悬浮条位置</label>
            <select
              className="select"
              value={settings.floating.mode}
              onChange={(e) =>
                api.updateSettings({ floating: { ...settings.floating, mode: e.target.value as FloatingMode } })
              }
            >
              <option value="top">始终在最上层</option>
              <option value="normal">普通窗口（会被其他窗口挡住）</option>
            </select>
          </div>

          <div className="field">
            <label className="check">
              <input
                type="checkbox"
                checked={settings.blockChinaIp}
                onChange={(e) => api.updateSettings({ blockChinaIp: e.target.checked })}
              />
              刷新前检测 IP，检测到中国大陆 IP 自动停止刷新
            </label>
            <div className="help">
              每次打开程序和刷新前，会查询一次当前出口 IP 的国家代码（走 Windows 系统代理，不保存具体 IP 地址）。检测到中国大陆 IP（CN）或无法检测时，会自动停止本次刷新和定时刷新，保护海外 AI 账号安全。
              {settings.blockChinaIp && (
                <>
                  <br />
                  当前状态：{ipGuardSummary(ipGuard)}
                </>
              )}
            </div>
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={settings.openAtLogin}
              onChange={(e) => api.updateSettings({ openAtLogin: e.target.checked })}
            />
            开机自动启动（启动后只在托盘里，不弹出窗口）
          </label>
        </div>
      </div>

      <div className="section">
        <h2 className="section-title">API 本地记账转发口</h2>
        <div className="card">
          <div className="form" style={{ maxWidth: 'none' }}>
            <div className="field">
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.proxy.enabled}
                  onChange={(e) => api.updateSettings({ proxy: { ...settings.proxy, enabled: e.target.checked } })}
                />
                启用本地记账转发口（默认关闭，用于统计各家 API 计费的 Token 数量）
              </label>
              <div className="help">
                仅监听本机 127.0.0.1，原样把请求转给官方服务器（走 Windows 系统代理）；只把时间、模型名和 Token 数量记进 data\proxy-usage.jsonl，绝不记录对话内容和 API Key。
              </div>
            </div>

            <div className="port-row">
              <div className="field" style={{ width: 160 }}>
                <label>本机端口</label>
                <input
                  className="input"
                  value={portInput}
                  onChange={(e) => {
                    setPortInput(e.target.value)
                    setPortError(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyPort()
                  }}
                />
              </div>
              <button className="btn" type="button" style={{ marginTop: 22 }} onClick={applyPort}>
                应用端口
              </button>
              <span
                className={`badge ${proxyStatus.running ? 'badge-ok' : proxyStatus.error ? 'badge-warn' : ''}`}
                style={{ marginTop: 22 }}
              >
                {proxyStatus.running
                  ? `运行中 · 127.0.0.1:${proxyStatus.port}`
                  : proxyStatus.error
                    ? '启动失败'
                    : '未启动'}
              </span>
              {proxyTokens && (
                <span className="muted" style={{ fontSize: 12, marginTop: 22 }}>
                  近 30 天已记账 {formatTokens(proxyTokens.last30d.total)} tokens
                </span>
              )}
            </div>
            {portError && <div className="form-error">{portError}</div>}
            {proxyStatus.error && <div className="form-error">{proxyStatus.error}</div>}

            {settings.proxy.enabled && (
              <div>
                <div className="help" style={{ marginBottom: 8 }}>
                  用法：把你其他 AI 软件或脚本里的 Base URL 改成下面对应的地址（API Key 保持原样填写），每次请求完成后 Token 数量就会实时汇总到总览页：
                </div>
                <div className="proxy-routes">
                  {PROXY_GUIDE.map((item) => {
                    const fullUrl = `http://127.0.0.1:${proxyStatus.port}${item.path}`
                    const isCopied = copiedKey === item.label
                    return (
                      <div className="proxy-route-row" key={item.label}>
                        <span className="proxy-route-label">{item.label}</span>
                        <code className="proxy-route-url">{fullUrl}</code>
                        <button className="btn" type="button" onClick={() => copyUrl(item.label, fullUrl)}>
                          {isCopied ? <Check size={12} /> : <Copy size={12} />}
                          {isCopied ? '已复制' : '复制'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="section">
        <h2 className="section-title">本地数据</h2>
        <div className="card">
          <p style={{ margin: '0 0 4px' }}>TokDeck 的所有数据（设置、添加的服务、加密后的 API Key、缓存）都保存在这个文件夹里，不会上传到任何地方：</p>
          <p className="mono-path">{dataDir}</p>
          <div className="form-actions" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => api.openDataDir()}>
              <FolderOpen size={14} />
              打开数据文件夹
            </button>
          </div>
          <div className="danger-zone">
            <div>
              <div style={{ fontWeight: 600 }}>清空本地数据</div>
              <div className="muted" style={{ fontSize: 12 }}>
                删除上面这个文件夹里的全部内容，并撤销 TokDeck 对其他软件做过的修改（Claude Code 限额同步、agy 的信任记录），然后重启，回到第一次打开时的样子。点了以后会先让你确认。
              </div>
            </div>
            <button className="btn danger" onClick={() => api.resetData()}>
              <Trash size={14} />
              清空本地数据
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
