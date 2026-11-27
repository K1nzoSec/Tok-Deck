// 单个服务的详情页：限额、余额、token 明细、设置
import { Info, LoaderCircle, RefreshCw, Trash } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppState, Instance, PluginInfo } from '../../../shared/types'
import { DailyChart, Notices, QuotaBar, Stat, TokenHeatmap } from '../components/bits'
import { FieldInput } from '../components/FieldInput'
import { CATEGORY_LABELS, formatMoney, formatTokens, timeAgo } from '../lib/format'
import { api, errorText, useNow } from '../lib/state'

export function ServiceView({ state, instance }: { state: AppState; instance: Instance }) {
  const now = useNow()
  const plugin = state.plugins.find((p) => p.id === instance.pluginId)
  const snapshot = state.snapshots[instance.id]
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  // 切换到别的服务时，清掉上一个服务的提示
  useEffect(() => setMessage(null), [instance.id])

  async function runAction(actionId: string) {
    setBusy(actionId)
    try {
      setMessage(await api.runAction(instance.id, actionId))
    } catch (err) {
      setMessage(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const tokens = snapshot?.tokens
  const loading = snapshot?.status === 'loading'
  const needsSetup = snapshot?.status === 'setup'

  return (
    <div className="page">
      <div className="page-head">
        <h1>{instance.name}</h1>
        {snapshot?.plan && <span className="badge">{snapshot.plan}</span>}
        <span className="sub">
          {plugin ? CATEGORY_LABELS[plugin.category] : ''} · {loading ? '正在刷新…' : `${timeAgo(snapshot?.fetchedAt, now)}刷新`}
        </span>
      </div>

      <div className="form-actions" style={{ marginBottom: 14 }}>
        <button className="btn" onClick={() => api.refresh(instance.id)} disabled={loading}>
          {loading ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
          刷新
        </button>
        {snapshot?.actions?.map((a) => (
          <button key={a.id} className="btn" title={a.description} onClick={() => runAction(a.id)} disabled={busy !== null}>
            {busy === a.id && <LoaderCircle size={14} className="spin" />}
            {a.label}
          </button>
        ))}
      </div>
      {snapshot?.actions?.some((a) => a.description) && (
        <p className="muted" style={{ margin: '-6px 0 12px', fontSize: 12 }}>
          {snapshot.actions.find((a) => a.description)?.description}
        </p>
      )}

      {message && (
        <div className="notice" style={{ marginBottom: 6 }}>
          <Info size={14} />
          <span>{message}</span>
        </div>
      )}
      <Notices snapshot={snapshot} />

      {/* 还缺设置时，把设置放在最上面，让用户一眼看到该填什么 */}
      {needsSetup && plugin && <InstanceSettings key={instance.id} plugin={plugin} instance={instance} highlight />}

      {snapshot?.account && <p className="muted">账户：{snapshot.account}</p>}

      {!!snapshot?.quotas?.length && (
        <div className="section">
          <h2 className="section-title">
            限额（已用）{snapshot.quotaUpdatedAt ? ` · ${timeAgo(snapshot.quotaUpdatedAt, now)}更新` : ''}
          </h2>
          <div className="card">
            {snapshot.quotas.map((q) => (
              <QuotaBar key={q.id} quota={q} now={now} />
            ))}
          </div>
        </div>
      )}

      {!!snapshot?.balances?.length && (
        <div className="section">
          <h2 className="section-title">余额</h2>
          <div className="stats">
            {snapshot.balances.map((b, i) => (
              <Stat key={i} label={b.label ?? b.currency} value={formatMoney(b)} />
            ))}
          </div>
        </div>
      )}

      {tokens && (
        <div className="section">
          <h2 className="section-title">token 用量</h2>
          <div className="stats">
            <Stat label="今天" value={formatTokens(tokens.today.total)} />
            <Stat label="近 30 天" value={formatTokens(tokens.last30d.total)} />
            <Stat
              label="缓存命中"
              value={formatTokens(tokens.last30d.cacheRead)}
              hint={
                tokens.last30d.total
                  ? `占 30 天总量的 ${Math.round((tokens.last30d.cacheRead / tokens.last30d.total) * 100)}%`
                  : undefined
              }
            />
          </div>
          <div className="card" style={{ marginTop: 10 }}>
            <TokenHeatmap
              data={
                tokens.heatmap ??
                Object.fromEntries(tokens.daily.filter((d) => d.total > 0).map((d) => [d.date, d.total]))
              }
            />
          </div>
          <div className="card" style={{ marginTop: 10 }}>
            <DailyChart daily={tokens.daily} />
          </div>
          {tokens.byModel.length > 0 && (
            <div className="card" style={{ marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th>模型（近 30 天）</th>
                    <th className="num">输入</th>
                    <th className="num">输出</th>
                    <th className="num">缓存读</th>
                    <th className="num">缓存写</th>
                    <th className="num">合计</th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.byModel.map(({ model, counts }) => (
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
          )}
        </div>
      )}

      {!needsSetup && plugin && <InstanceSettings key={instance.id} plugin={plugin} instance={instance} />}
    </div>
  )
}

/** 服务设置：名称、字段（含"浏览…"）、重新查找、启用开关、移除 */
function InstanceSettings({ plugin, instance, highlight }: { plugin: PluginInfo; instance: Instance; highlight?: boolean }) {
  const [name, setName] = useState(instance.name)
  const [values, setValues] = useState<Record<string, string>>({ ...instance.settings })
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [detectMessage, setDetectMessage] = useState<string | null>(null)

  /** 在电脑上重新找一次，找到的位置填进格子里（还没保存，用户确认后点保存） */
  async function redetect() {
    const results = await api.detectServices()
    const mine = results.find((r) => r.pluginId === plugin.id)
    if (!mine) return
    setValues((v) => ({ ...v, ...mine.settings }))
    setDetectMessage(mine.found ? `${mine.summary}，已经填好，确认后点"保存"。` : `${mine.summary}，请点"浏览…"自己选择。`)
  }

  async function save() {
    setError(null)
    const settings: Record<string, string> = {}
    const secrets: Record<string, string> = {}
    for (const field of plugin.fields) {
      const value = values[field.key] ?? ''
      if (field.kind === 'secret') {
        if (value) secrets[field.key] = value // 留空表示不修改
      } else {
        settings[field.key] = value
      }
    }
    try {
      await api.updateInstance(instance.id, { name, settings, secrets })
      setValues((v) => {
        const next = { ...v }
        for (const f of plugin.fields) if (f.kind === 'secret') next[f.key] = ''
        return next
      })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(errorText(err))
    }
  }

  return (
    <div className="section">
      <h2 className="section-title">设置</h2>
      <div className={`card ${highlight ? 'card-highlight' : ''}`}>
        <div className="form">
          <div className="field">
            <label>显示名称</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {plugin.fields.map((field) => (
            <FieldInput
              key={field.key}
              field={field}
              value={values[field.key] ?? ''}
              secretSaved={instance.secretKeys.includes(field.key)}
              onChange={(v) => {
                setValues({ ...values, [field.key]: v })
                setError(null)
              }}
            />
          ))}
          {plugin.autoDetect && (
            <div>
              <button className="btn" type="button" onClick={redetect}>
                <RefreshCw size={14} />
                在这台电脑上重新查找
              </button>
              {detectMessage && <div className="help" style={{ marginTop: 6 }}>{detectMessage}</div>}
            </div>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={instance.enabled}
              onChange={(e) => api.updateInstance(instance.id, { enabled: e.target.checked })}
            />
            启用（停用后不会自动刷新，也不出现在总览里）
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="form-actions">
            <button className="btn primary" onClick={save}>
              {saved ? '已保存' : '保存'}
            </button>
            <span style={{ flex: 1 }} />
            {confirmRemove ? (
              <>
                <button className="btn" onClick={() => setConfirmRemove(false)}>
                  取消
                </button>
                <button className="btn danger" onClick={() => api.removeInstance(instance.id)}>
                  确认移除
                </button>
              </>
            ) : (
              <button className="btn danger" onClick={() => setConfirmRemove(true)}>
                <Trash size={14} />
                移除
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
