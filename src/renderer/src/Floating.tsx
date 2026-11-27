// 悬浮条：一条小胶囊，显示每个订阅用得最多的限额和每个账户的余额。
// 整条都可以拖动；窗口大小跟着内容自动变化。
import { Maximize2, X } from 'lucide-react'
import { Fragment, useLayoutEffect, useRef } from 'react'
import { Logo } from './App'
import { formatMoney, formatPercent, usageLevel } from './lib/format'
import { api, useAppState } from './lib/state'

export default function Floating() {
  const state = useAppState()
  const ref = useRef<HTMLDivElement>(null)

  // 量一下胶囊有多大，告诉主进程把窗口调成一样大
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect()
      void api.resizeFloating(rect.width + 8, rect.height + 8)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [state === null])

  if (!state) return null

  const items: { key: string; name: string; value: string; level?: string }[] = []
  for (const instance of state.instances) {
    if (!instance.enabled) continue
    const snapshot = state.snapshots[instance.id]
    if (snapshot?.quotas?.length) {
      const top = snapshot.quotas.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a))
      items.push({
        key: instance.id,
        name: instance.name,
        value: formatPercent(top.usedPercent),
        level: usageLevel(top.usedPercent)
      })
    } else if (snapshot?.balances?.length) {
      items.push({ key: instance.id, name: instance.name, value: formatMoney(snapshot.balances[0]) })
    }
  }

  const ipBlocked = state.settings.blockChinaIp && state.ipGuard.status === 'blocked'

  return (
    <div className="floating drag" ref={ref}>
      <Logo size={14} />
      {ipBlocked && (
        <span className="item level-danger" title={state.ipGuard.message}>
          <span className="p">CN · 已暂停</span>
        </span>
      )}
      {!ipBlocked && items.length === 0 && <span className="muted">还没有数据</span>}
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {(index > 0 || ipBlocked) && <span className="sep" />}
          <span className={`item level-${item.level ?? 'ok'}`}>
            <span className="n">{item.name}</span>
            <span className="p">{item.value}</span>
          </span>
        </Fragment>
      ))}
      <span className="btns">
        <button title="打开面板" onClick={() => api.showMain()}>
          <Maximize2 size={12} />
        </button>
        <button title="隐藏悬浮条" onClick={() => api.setFloatingVisible(false)}>
          <X size={13} />
        </button>
      </span>
    </div>
  )
}
