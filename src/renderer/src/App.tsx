// 主窗口：左边侧边栏，右边内容。用一个 view 状态记住现在在看哪一页。
import { LayoutDashboard, LoaderCircle, PictureInPicture2, Plus, RefreshCw, Settings, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import type { AppState, Category, Instance, IpGuardState } from '../../shared/types'
import { PluginIcon, StatusDot } from './components/bits'
import { CATEGORY_LABELS, formatMoney, formatPercent } from './lib/format'
import { api, useAppState } from './lib/state'
import { AddService } from './views/AddService'
import { Overview } from './views/Overview'
import { ServiceView } from './views/ServiceView'
import { SettingsView } from './views/SettingsView'
import { Welcome } from './views/Welcome'

type View = { kind: 'overview' } | { kind: 'service'; id: string } | { kind: 'add' } | { kind: 'settings' }

export default function App() {
  const state = useAppState()
  const [view, setView] = useState<View>({ kind: 'overview' })
  if (!state) return null

  // 还没完成首次设置：只显示设置向导
  if (!state.setupDone) {
    return (
      <div className="welcome-shell">
        <header className="topbar drag">
          <Logo />
          <span className="title">TokDeck</span>
        </header>
        <div className="content">
          <Welcome state={state} />
        </div>
      </div>
    )
  }

  const instance = view.kind === 'service' ? state.instances.find((i) => i.id === view.id) : undefined
  // 正在看的服务被移除了，就回到总览
  const current: View = view.kind === 'service' && !instance ? { kind: 'overview' } : view
  const ipChecking = state.settings.blockChinaIp && state.ipGuard.status === 'checking'
  const refreshing = ipChecking || Object.values(state.snapshots).some((s) => s.status === 'loading')
  const floatingOn = state.settings.floating.visible
  const showIpBanner =
    state.settings.blockChinaIp && (state.ipGuard.status === 'blocked' || state.ipGuard.status === 'error')

  const title =
    current.kind === 'overview'
      ? '总览'
      : current.kind === 'add'
        ? '添加服务'
        : current.kind === 'settings'
          ? '设置'
          : instance?.name

  return (
    <div className="app">
      <Sidebar state={state} view={current} onNavigate={setView} />
      <main className="main">
        <header className="topbar drag">
          <span className="title">{title}</span>
          {state.settings.blockChinaIp && <IpBadge ipGuard={state.ipGuard} />}
          <button className="btn ghost icon-btn" title="立即刷新全部" onClick={() => api.refresh()}>
            <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
          </button>
          <button
            className="btn ghost icon-btn"
            title={floatingOn ? '隐藏悬浮条' : '显示悬浮条'}
            onClick={() => api.setFloatingVisible(!floatingOn)}
            style={floatingOn ? { color: 'var(--accent)' } : undefined}
          >
            <PictureInPicture2 size={15} />
          </button>
        </header>
        <div className="content">
          {showIpBanner && <IpGuardBanner ipGuard={state.ipGuard} checking={ipChecking} />}
          {current.kind === 'overview' && (
            <Overview
              state={state}
              onOpen={(id) => setView({ kind: 'service', id })}
              onAdd={() => setView({ kind: 'add' })}
            />
          )}
          {current.kind === 'service' && instance && <ServiceView state={state} instance={instance} />}
          {current.kind === 'add' && <AddService state={state} onDone={() => setView({ kind: 'overview' })} />}
          {current.kind === 'settings' && (
            <SettingsView
              settings={state.settings}
              dataDir={state.dataDir}
              ipGuard={state.ipGuard}
              proxyStatus={state.proxyStatus}
              proxyTokens={state.proxyTokens}
            />
          )}
        </div>
      </main>
    </div>
  )
}

/** 顶栏右侧的 IP 地区小标签：一眼看到当前出口是否安全 */
function IpBadge({ ipGuard }: { ipGuard: IpGuardState }) {
  if (ipGuard.status === 'idle') return null
  if (ipGuard.status === 'checking') {
    return (
      <span className="ip-pill no-drag" title="刷新前正在检测当前出口 IP 归属地">
        <LoaderCircle size={12} className="spin" />
        检测 IP…
      </span>
    )
  }
  if (ipGuard.status === 'ok') {
    const label = ipGuard.countryName ? `${ipGuard.countryName} (${ipGuard.country})` : ipGuard.country
    return (
      <span className="ip-pill ok no-drag" title={`上次刷新前 IP 检测通过：${label}`}>
        <ShieldCheck size={12} />
        {ipGuard.country}
      </span>
    )
  }
  if (ipGuard.status === 'blocked') {
    return (
      <span className="ip-pill danger no-drag" title={ipGuard.message}>
        <ShieldAlert size={12} />
        CN · 已暂停
      </span>
    )
  }
  return (
    <span className="ip-pill warn no-drag" title={ipGuard.message}>
      <ShieldAlert size={12} />
      IP 检测失败
    </span>
  )
}

/** IP 被拦截或检测失败时的全局提示条 */
function IpGuardBanner({ ipGuard, checking }: { ipGuard: IpGuardState; checking: boolean }) {
  const isBlocked = ipGuard.status === 'blocked'
  return (
    <div className={`ip-banner ${isBlocked ? 'danger' : 'warn'}`}>
      <ShieldAlert size={16} />
      <div className="ip-banner-body">
        <div className="ip-banner-title">
          {isBlocked ? '检测到中国大陆 IP，已自动停止刷新' : '无法检测当前 IP，已暂停刷新'}
        </div>
        <div className="ip-banner-msg">{ipGuard.message}</div>
      </div>
      <button className="btn" onClick={() => api.refresh()} disabled={checking}>
        <RefreshCw size={13} className={checking ? 'spin' : ''} />
        重新检测并刷新
      </button>
    </div>
  )
}

const GROUPS: Category[] = ['subscription', 'api', 'relay']

function Sidebar({ state, view, onNavigate }: { state: AppState; view: View; onNavigate(v: View): void }) {
  const categoryOf = (i: Instance) => state.plugins.find((p) => p.id === i.pluginId)?.category
  return (
    <aside className="sidebar">
      <div className="sidebar-head drag">
        <Logo />
        TokDeck
      </div>
      <nav className="sidebar-nav">
        <button
          className={`nav-item ${view.kind === 'overview' ? 'active' : ''}`}
          onClick={() => onNavigate({ kind: 'overview' })}
        >
          <LayoutDashboard size={15} strokeWidth={1.75} />
          <span className="label">总览</span>
        </button>
        {GROUPS.map((category) => {
          const items = state.instances.filter((i) => categoryOf(i) === category)
          if (items.length === 0) return null
          return (
            <div key={category}>
              <div className="nav-group">{CATEGORY_LABELS[category]}</div>
              {items.map((i) => (
                <button
                  key={i.id}
                  className={`nav-item ${view.kind === 'service' && view.id === i.id ? 'active' : ''}`}
                  onClick={() => onNavigate({ kind: 'service', id: i.id })}
                  style={i.enabled ? undefined : { opacity: 0.5 }}
                >
                  <PluginIcon pluginId={i.pluginId} />
                  <span className="label">{i.name}</span>
                  <span className="meta">{shortValue(state, i)}</span>
                  <StatusDot snapshot={state.snapshots[i.id]} />
                </button>
              ))}
            </div>
          )
        })}
      </nav>
      <div className="sidebar-foot">
        <button className={`nav-item ${view.kind === 'add' ? 'active' : ''}`} onClick={() => onNavigate({ kind: 'add' })}>
          <Plus size={15} strokeWidth={1.75} />
          <span className="label">添加服务</span>
        </button>
        <button
          className={`nav-item ${view.kind === 'settings' ? 'active' : ''}`}
          onClick={() => onNavigate({ kind: 'settings' })}
        >
          <Settings size={15} strokeWidth={1.75} />
          <span className="label">设置</span>
        </button>
      </div>
    </aside>
  )
}

/** 侧边栏右边的小数字：订阅显示用得最多的窗口，API 显示余额 */
function shortValue(state: AppState, instance: Instance): string {
  const snapshot = state.snapshots[instance.id]
  if (snapshot?.quotas?.length) {
    return formatPercent(Math.max(...snapshot.quotas.map((q) => q.usedPercent)))
  }
  const balance = snapshot?.balances?.[0]
  return balance ? formatMoney(balance) : ''
}

/** 应用图标（和托盘图标同一个样子） */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" aria-hidden="true">
      <rect x="8" y="8" width="240" height="240" rx="56" fill="#1c1c1e" />
      <rect x="54" y="126" width="36" height="70" rx="10" fill="#8e8e93" />
      <rect x="110" y="60" width="36" height="136" rx="10" fill="#4f8cff" />
      <rect x="166" y="98" width="36" height="98" rx="10" fill="#e5e5ea" />
    </svg>
  )
}
