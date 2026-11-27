// 一个设置字段的输入框。
// 文件 / 文件夹类型的字段旁边有"浏览…"按钮，点了会打开 Windows 的选择对话框。
import type { FieldSpec } from '../../../shared/types'
import { api } from '../lib/state'

interface Props {
  field: FieldSpec
  value: string
  onChange(value: string): void
  /** 密钥已经保存过时，提示"留空则不修改" */
  secretSaved?: boolean
}

export function FieldInput({ field, value, onChange, secretSaved }: Props) {
  if (field.kind === 'boolean') {
    return (
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={value === 'yes'} onChange={(e) => onChange(e.target.checked ? 'yes' : '')} />
          {field.label}
        </label>
        {field.help && <div className="help">{field.help}</div>}
      </div>
    )
  }

  const isPath = field.kind === 'file' || field.kind === 'folder'

  async function browse() {
    const picked = await api.pickPath({
      kind: field.kind as 'file' | 'folder',
      title: `选择${field.label}`,
      defaultPath: value || undefined,
      extensions: field.extensions
    })
    if (picked) onChange(picked)
  }

  return (
    <div className="field">
      <label>
        {field.label}
        {field.optional && <span className="muted">（可选）</span>}
      </label>
      <div className={isPath ? 'path-input' : undefined}>
        <input
          className="input"
          type={field.kind === 'secret' ? 'password' : 'text'}
          value={value}
          placeholder={field.kind === 'secret' && secretSaved ? '已保存，留空则不修改' : field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
        {isPath && (
          <button className="btn" type="button" onClick={browse}>
            浏览…
          </button>
        )}
      </div>
      {field.help && <div className="help">{field.help}</div>}
    </div>
  )
}
