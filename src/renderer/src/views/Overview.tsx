// 总览页：所有服务的摘要
import { LoaderCircle, Plus } from 'lucide-react'
import type { AppState, Instance, Snapshot } from '../../../shared/types'
import { ActionButtons, DailyChart, PluginIcon, QuotaBar, Stat, StatusDot, TokenHeatmap } from '../components/bits'
import { formatMoney, formatPercent, formatTokens, sumCounts, timeAgo } from '../lib/format'
import { useNow } from '../lib/state'

interface Props {
  state: AppState
  onOpen(id: string): void
  onAdd(): void
}

export function Overview({ state, onOpen, onAdd }: Props) {
  const now = useNow()

  if (state.instances.length === 0 && !state.proxyTokens) {
    return (
      <div className="page">
        <div className="empty">
          <h2>添加你的第一个服务</h2>
          <p>点下面的按钮，选择要查看的服务：订阅需要选择它在电脑上的位置，API 和中转站需要填写 API Key。</p>
          <button className="btn primary" onClick={onAdd}>
            <Plus size={14} />
            添加服务
          </button>
        </div>
      </div>
    )
  }

  const category = (i: Instance) => state.plugins.find((p) => p.id === i.pluginId)?.category
  const enabled = state.instances.filter((i) => i.enabled)
  const snapshots = enabled.map((i) => state.snapshots[i.id]).filter((s): s is Snapshot => !!s)

  // 汇总：token（含本地日志、官方日用量 API 和本地记账转发口）和余额
  const tokenSources = [...snapshots.map((s) => s.tokens), state.proxyTokens]
  const today = sumCounts(tokenSources.map((t) => t?.today))
  const month = sumCounts(tokenSources.map((t) => t?.last30d))
  const byCurrency = new Map<string, number>()
  let accounts = 0
  for (const s of snapshots) {
    for (const b of s.balances ?? []) {
      if (b.unlimited) continue
      byCurrency.set(b.currency, (byCurrency.get(b.currency) ?? 0) + b.amount)
      accounts++
    }
  }
  const balanceText = [...byCurrency.entries()].map(([currency, amount]) => formatMoney({ currency, amount })).join(' · ')

  // 把每个服务和本地记账的每日用量加在一起（近 30 天柱状图 + 近一年热力图）
  const dailyMap = new Map<string, number>()
  const heatmapData: Record<string, number> = {}
  for (const t of tokenSources) {
    for (const d of t?.daily ?? []) dailyMap.set(d.date, (dailyMap.get(d.date) ?? 0) + d.total)
    if (t?.heatmap) {
      for (const [date, total] of Object.entries(t.heatmap)) {
        if (total > 0) heatmapData[date] = (heatmapData[date] ?? 0) + total
      }
    } else {
      for (const d of t?.daily ?? []) {
        if (d.total > 0) heatmapData[d.date] = (heatmapData[d.date] ?? 0) + d.total
      }
    }
  }
  const daily = [...dailyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, total]) => ({ date, total }))
  const hasHeatmap = Object.keys(heatmapData).length > 0

  const lastUpdated = Math.max(0, ...snapshots.map((s) => s.fetchedAt ?? 0))
  const subscriptions = enabled.filter((i) => category(i) === 'subscription')
  const others = enabled.filter((i) => category(i) !== 'subscription')
  const ipBlocked = state.settings.blockChinaIp && state.ipGuard.status === 'blocked'
  const ipError = state.settings.blockChinaIp && state.ipGuard.status === 'error'
  const ipChecking = state.settings.blockChinaIp && state.ipGuard.status === 'checking'
  const statusHint = lastUpdated
    ? `${timeAgo(lastUpdated, now)}更新`
    : ipBlocked
      ? '已停止刷新（中国大陆 IP）'
      : ipError
        ? '已暂停刷新（IP 检测失败）'
        : ipChecking
          ? '正在检测出口 IP…'
          : '正在获取数据…'

  return (
    <div className="page">
      <div className="page-head">
        <h1>总览</h1>
        <span className="sub">{statusHint}</span>
      </div>

      <div className="stats">
        <Stat label="今日 tokens" value={formatTokens(today)} hint="来自本地日志与 API 统计" />
        <Stat label="近 30 天 tokens" value={formatTokens(month)} />
        <Stat
          label="余额"
          value={balanceText || '—'}
          hint={accounts ? `${accounts} 个账户` : '还没有添加 API 或中转站'}
        />
      </div>

      {subscriptions.length > 0 && (
        <div className="section">
          <h2 className="section-title">订阅限额</h2>
          {subscriptions.map((i) => (
            <SubscriptionCard
              key={i.id}
              instance={i}
              snapshot={state.snapshots[i.id]}
              now={now}
              ipStatus={state.settings.blockChinaIp ? state.ipGuard.status : 'idle'}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}

      {others.length > 0 && (
        <div className="section">
          <h2 className="section-title">API 与中转站</h2>
          <div className="rows">
            {others.map((i) => (
              <BalanceRow key={i.id} instance={i} snapshot={state.snapshots[i.id]} onOpen={onOpen} />
            ))}
          </div>
        </div>
      )}

      {hasHeatmap && (
        <div className="section">
          <h2 className="section-title">Token 贡献热力图</h2>
          <div className="card">
            <TokenHeatmap data={heatmapData} />
          </div>
        </div>
      )}

      {month > 0 && (
        <div className="section">
          <h2 className="section-title">近 30 天 token 用量</h2>
          <div className="card">
            <DailyChart daily={daily} />
          </div>
        </div>
      )}

      {!!state.proxyTokens?.byModel.length && (
        <div className="section">
          <h2 className="section-title">
            API 本地记账（近 30 天 · 今日 {formatTokens(state.proxyTokens.today.total)} / 共{' '}
            {formatTokens(state.proxyTokens.last30d.total)}）
          </h2>
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th>平台与模型</th>
                  <th className="num">输入</th>
                  <th className="num">输出</th>
                  <th className="num">缓存读</th>
                  <th className="num">缓存写</th>
                  <th className="num">合计</th>
                </tr>
              </thead>
              <tbody>
                {state.proxyTokens.byModel.map(({ model, counts }) => (
                  <tr key={model}>
                    <td>{model}</td>
                    <td className="num">{formatTokens(counts.input)}</td>
                    <td className="num">{formatTokens(counts.output)}</td>
                    <td className="num">{formatTokens(counts.cacheRead)}</td>
                    <td className="num">{formatTokens(counts.cacheWrite)}</td>
                    <td className="num">{formatTokens(counts.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

function SubscriptionCard({
  instance,
  snapshot,
  now,
  ipStatus,
  onOpen
}: {
  instance: Instance
  snapshot?: Snapshot
  now: number
  ipStatus: AppState['ipGuard']['status']
  onOpen(id: string): void
}) {
  const quotas = snapshot?.quotas ?? []
  return (
    <div className="card clickable" onClick={() => onOpen(instance.id)}>
      <div className="card-head">
        <PluginIcon pluginId={instance.pluginId} />
        <span className="name">{instance.name}</span>
        {snapshot?.plan && <span className="badge">{snapshot.plan}</span>}
        <span className="spacer" />
        <span className="when">
          {snapshot?.status === 'loading' ? (
            <LoaderCircle size={12} className="spin" />
          ) : snapshot?.quotaUpdatedAt ? (
            `限额 ${timeAgo(snapshot.quotaUpdatedAt, now)}`
          ) : null}
        </span>
        <StatusDot snapshot={snapshot} />
      </div>
      {quotas.map((q) => (
        <QuotaBar key={q.id} quota={q} now={now} />
      ))}
      {quotas.length > 0 && snapshot?.notes?.[0] && (
        <div className="muted" style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.5 }}>
          {snapshot.notes[0]}
        </div>
      )}
      {snapshot?.status === 'setup' ? (
        <>
          <div className="notice warn">
            <span>
              <b>需要设置：</b>
              {snapshot.error}
            </span>
          </div>
          <button className="btn" style={{ marginTop: 10 }} onClick={() => onOpen(instance.id)}>
            去设置
          </button>
        </>
      ) : (
        quotas.length === 0 && (
          <div className="muted">
            {snapshot?.error ??
              snapshot?.notes?.[0] ??
              (snapshot?.status === 'loading'
                ? '正在读取…'
                : ipStatus === 'blocked'
                  ? '已停止刷新（检测到中国大陆 IP）'
                  : ipStatus === 'error'
                    ? '已暂停刷新（IP 检测失败）'
                    : '还没有限额数据')}
          </div>
        )
      )}
      {quotas.length === 0 && snapshot?.status !== 'setup' && !!snapshot?.actions?.length && (
        <ActionButtons instanceId={instance.id} actions={snapshot.actions} />
      )}
    </div>
  )
}

function BalanceRow({ instance, snapshot, onOpen }: { instance: Instance; snapshot?: Snapshot; onOpen(id: string): void }) {
  const hasValue = !!(snapshot?.balances?.length || snapshot?.quotas?.length)
  const value = snapshot?.balances?.length
    ? snapshot.balances.map((b) => formatMoney(b)).join(' · ')
    : snapshot?.quotas?.length
      ? `已用 ${formatPercent(Math.max(...snapshot.quotas.map((q) => q.usedPercent)))}`
      : snapshot?.status === 'error'
        ? '出错了'
        : '—'
  return (
    <button className="row" onClick={() => onOpen(instance.id)}>
      <PluginIcon pluginId={instance.pluginId} />
      <span className="name">{instance.name}</span>
      <span className={snapshot?.status === 'error' && !hasValue ? 'muted' : 'value'}>{value}</span>
      <StatusDot snapshot={snapshot} />
    </button>
  )
}
