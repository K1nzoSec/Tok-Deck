// 首次设置向导：第一次打开 TokDeck 时显示。
// 先在电脑上找一找各个服务装在哪里：找到的帮用户填好，没找到的让用户自己选位置。
// 用户确认后才保存，不会偷偷添加任何东西。
import { LoaderCircle, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppState, DetectResult, PluginInfo } from '../../../shared/types'
import { PluginIcon } from '../components/bits'
import { FieldInput } from '../components/FieldInput'
import { api, errorText } from '../lib/state'

export function Welcome({ state }: { state: AppState }) {
  const localPlugins = state.plugins.filter((p) => p.autoDetect)
  const [detections, setDetections] = useState<Record<string, DetectResult>>({})
  const [use, setUse] = useState<Record<string, boolean>>({})
  const [values, setValues] = useState<Record<string, Record<string, string>>>({})
  const [detecting, setDetecting] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function detect() {
    setDetecting(true)
    try {
      const results = await api.detectServices()
      setDetections(Object.fromEntries(results.map((r) => [r.pluginId, r])))
      // 第一次：找到了就默认勾选；之后重新查找不改变用户自己的勾选
      setUse((prev) => {
        const next = { ...prev }
        for (const r of results) if (next[r.pluginId] === undefined) next[r.pluginId] = r.found
        return next
      })
      // 找到的位置填进空着的格子，用户自己填过的不覆盖
      setValues((prev) => {
        const next = { ...prev }
        for (const r of results) {
          const mine = Object.fromEntries(Object.entries(prev[r.pluginId] ?? {}).filter(([, v]) => v.trim()))
          next[r.pluginId] = { ...r.settings, ...mine }
        }
        return next
      })
    } finally {
      setDetecting(false)
    }
  }

  useEffect(() => {
    void detect()
  }, [])

  function setField(pluginId: string, key: string, value: string) {
    setValues((prev) => ({ ...prev, [pluginId]: { ...prev[pluginId], [key]: value } }))
    setErrors((prev) => ({ ...prev, [pluginId]: '' }))
    setSubmitError(null)
  }

  async function finish() {
    const nextErrors: Record<string, string> = {}
    for (const plugin of localPlugins) {
      if (!use[plugin.id]) continue
      const missing = plugin.fields.find((f) => !f.optional && !values[plugin.id]?.[f.key]?.trim())
      if (missing) nextErrors[plugin.id] = `请填写"${missing.label}"，或者取消勾选这个服务。`
    }
    setErrors(nextErrors)
    if (Object.values(nextErrors).some(Boolean)) return

    setSaving(true)
    try {
      await api.completeSetup(
        localPlugins.filter((p) => use[p.id]).map((p) => ({ pluginId: p.id, settings: values[p.id] ?? {} }))
      )
    } catch (err) {
      setSubmitError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>欢迎使用 TokDeck</h1>
      </div>
      <p className="lead">
        先告诉 TokDeck 去哪里读你的数据。下面是在这台电脑上查找的结果：找到的已经帮你填好了，请确认一下；
        没找到的，可以点"浏览…"自己选位置；用不到的服务，取消勾选就行。
      </p>

      {localPlugins.map((plugin) => (
        <SetupCard
          key={plugin.id}
          plugin={plugin}
          detection={detections[plugin.id]}
          detecting={detecting}
          checked={!!use[plugin.id]}
          onCheck={(v) => {
            setUse((prev) => ({ ...prev, [plugin.id]: v }))
            setErrors((prev) => ({ ...prev, [plugin.id]: '' }))
          }}
          values={values[plugin.id] ?? {}}
          onField={(key, value) => setField(plugin.id, key, value)}
          error={errors[plugin.id]}
        />
      ))}

      <div className="form-actions" style={{ marginTop: 12 }}>
        <button className="btn" onClick={detect} disabled={detecting}>
          {detecting ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
          重新查找
        </button>
      </div>

      <div className="section">
        <h2 className="section-title">API 和中转站</h2>
        <p className="muted" style={{ margin: 0 }}>
          DeepSeek、OpenRouter 和中转站需要你的 API Key 或令牌。进入主界面后，点左下角的"添加服务"来添加。
        </p>
      </div>

      <div className="section">
        {submitError && <div className="form-error" style={{ marginBottom: 10 }}>{submitError}</div>}
        <button className="btn primary" onClick={finish} disabled={saving || detecting}>
          {saving ? '正在保存…' : '开始使用'}
        </button>
        <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
          TokDeck 的所有数据都保存在：{state.dataDir}
        </p>
      </div>
    </div>
  )
}

function SetupCard(props: {
  plugin: PluginInfo
  detection?: DetectResult
  detecting: boolean
  checked: boolean
  onCheck(value: boolean): void
  values: Record<string, string>
  onField(key: string, value: string): void
  error?: string
}) {
  const { plugin, detection, detecting, checked } = props
  return (
    <div className="card setup-card">
      <label className="check setup-title">
        <input type="checkbox" checked={checked} onChange={(e) => props.onCheck(e.target.checked)} />
        <PluginIcon pluginId={plugin.id} />
        <span className="name">{plugin.name}</span>
        {detecting && !detection ? (
          <span className="badge">正在查找…</span>
        ) : detection?.found ? (
          <span className="badge badge-ok">已找到</span>
        ) : (
          <span className="badge badge-warn">没找到</span>
        )}
      </label>
      <p className="muted setup-desc">{detection ? detection.summary : plugin.description}</p>
      {checked && (
        <div className="form" style={{ marginTop: 10 }}>
          {plugin.fields.map((field) => (
            <FieldInput key={field.key} field={field} value={props.values[field.key] ?? ''} onChange={(v) => props.onField(field.key, v)} />
          ))}
        </div>
      )}
      {props.error && <div className="form-error" style={{ marginTop: 8 }}>{props.error}</div>}
    </div>
  )
}
