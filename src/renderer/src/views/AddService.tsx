// 添加服务：先选插件，再填写它需要的字段
import { ChevronLeft } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppState, Category, PluginInfo } from '../../../shared/types'
import { PluginIcon } from '../components/bits'
import { FieldInput } from '../components/FieldInput'
import { CATEGORY_LABELS } from '../lib/format'
import { api, errorText } from '../lib/state'

const ORDER: Category[] = ['subscription', 'api', 'relay']

export function AddService({ state, onDone }: { state: AppState; onDone(): void }) {
  const [selected, setSelected] = useState<PluginInfo | null>(null)

  if (selected) return <AddForm plugin={selected} onBack={() => setSelected(null)} onDone={onDone} />

  return (
    <div className="page">
      <div className="page-head">
        <h1>添加服务</h1>
      </div>
      {ORDER.map((category) => {
        const plugins = state.plugins.filter((p) => p.category === category)
        if (plugins.length === 0) return null
        return (
          <div className="section" key={category}>
            <h2 className="section-title">{CATEGORY_LABELS[category]}</h2>
            <div className="plugin-grid">
              {plugins.map((plugin) => {
                const added = plugin.singleton && state.instances.some((i) => i.pluginId === plugin.id)
                return (
                  <button key={plugin.id} className="plugin-card" disabled={added} onClick={() => setSelected(plugin)}>
                    <span className="title">
                      <PluginIcon pluginId={plugin.id} />
                      {plugin.name}
                      {added && <span className="badge">已添加</span>}
                    </span>
                    <span className="desc">{plugin.description}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function AddForm({ plugin, onBack, onDone }: { plugin: PluginInfo; onBack(): void; onDone(): void }) {
  const [name, setName] = useState(plugin.name)
  const [values, setValues] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [detectMessage, setDetectMessage] = useState<string | null>(null)

  // 本机程序类的服务：先在电脑上找一次，找到的位置预先填好，用户可以改
  useEffect(() => {
    if (!plugin.autoDetect) return
    let alive = true
    void api.detectServices().then((results) => {
      const mine = results.find((r) => r.pluginId === plugin.id)
      if (!alive || !mine) return
      setValues((prev) => ({ ...mine.settings, ...prev }))
      setDetectMessage(mine.found ? `${mine.summary}，已经帮你填好，请确认。` : `${mine.summary}，请点"浏览…"选择它的位置。`)
    })
    return () => {
      alive = false
    }
  }, [plugin.id])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    const settings: Record<string, string> = {}
    const secrets: Record<string, string> = {}
    for (const field of plugin.fields) {
      const value = (values[field.key] ?? '').trim()
      if (!field.optional && !value) {
        setError(`请填写${field.label}`)
        return
      }
      if (field.kind === 'secret') secrets[field.key] = value
      else settings[field.key] = value
    }
    setSaving(true)
    try {
      await api.addInstance({ pluginId: plugin.id, name, settings, secrets })
      onDone()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <button className="btn ghost" onClick={onBack} style={{ marginBottom: 12, marginLeft: -10 }}>
        <ChevronLeft size={14} />
        返回
      </button>
      <div className="page-head">
        <h1>添加 {plugin.name}</h1>
      </div>
      <p className="muted" style={{ marginTop: -8 }}>
        {plugin.description}
      </p>
      <form className="form" onSubmit={submit} style={{ marginTop: 20 }}>
        <div className="field">
          <label>显示名称</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {detectMessage && <div className="notice">{detectMessage}</div>}
        {plugin.fields.map((field) => (
          <FieldInput
            key={field.key}
            field={field}
            value={values[field.key] ?? ''}
            onChange={(v) => {
              setValues((prev) => ({ ...prev, [field.key]: v }))
              setError(null)
            }}
          />
        ))}
        {plugin.fields.some((f) => f.kind === 'secret') && (
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            密钥会加密保存在 TokDeck 的数据文件夹里（用 Windows 的系统加密，拷到别的电脑上解不开），只用来访问这个服务。
          </p>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button className="btn primary" type="submit" disabled={saving}>
            {saving ? '正在添加…' : '添加'}
          </button>
          <button className="btn" type="button" onClick={onBack}>
            取消
          </button>
        </div>
      </form>
    </div>
  )
}
