// 几个到处都会用到的小组件
import { CircleX, Info, KeyRound, LoaderCircle, Rocket, Settings2, SquareTerminal, Terminal, Waypoints } from 'lucide-react'
import { useState } from 'react'
import type { ActionSpec, QuotaWindow, Snapshot } from '../../../shared/types'
import { formatPercent, formatResetIn, formatTokens, usageLevel } from '../lib/format'
import { api, errorText } from '../lib/state'

/** 操作按钮：点了以后显示"处理中"，完成后显示结果，出错就显示错误 */
export function ActionButtons({ instanceId, actions }: { instanceId: string; actions: ActionSpec[] }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  async function run(actionId: string) {
    setBusy(actionId)
    setResult(null)
    try {
      setResult({ ok: true, text: await api.runAction(instanceId, actionId) })
    } catch (err) {
      setResult({ ok: false, text: errorText(err) })
    } finally {
      setBusy(null)
    }
  }

  return (
    // 阻止点击冒泡：按钮在可点击的卡片里，不要顺带打开详情页
    <div onClick={(e) => e.stopPropagation()}>
      {actions.map((a) => (
        <div key={a.id} style={{ marginTop: 10 }}>
          {a.description && (
            <p className="muted" style={{ margin: '0 0 8px', fontSize: 12 }}>
              {a.description}
            </p>
          )}
          <button className="btn" onClick={() => run(a.id)} disabled={busy !== null}>
            {busy === a.id && <LoaderCircle size={14} className="spin" />}
            {busy === a.id ? '处理中…' : a.label}
          </button>
        </div>
      ))}
      {result && (
        <div className={`notice ${result.ok ? '' : 'error'}`} style={{ marginTop: 10 }}>
          {result.ok ? <Info size={14} /> : <CircleX size={14} />}
          <span>{result.text}</span>
        </div>
      )}
    </div>
  )
}

const PLUGIN_ICONS: Record<string, typeof KeyRound> = {
  'claude-code': Terminal,
  codex: SquareTerminal,
  antigravity: Rocket,
  deepseek: KeyRound,
  openrouter: KeyRound,
  mimo: KeyRound,
  glm: KeyRound,
  moonshot: KeyRound,
  siliconflow: KeyRound,
  'custom-api': Settings2,
  newapi: Waypoints
}

export function PluginIcon({ pluginId, size = 15 }: { pluginId: string; size?: number }) {
  const Icon = PLUGIN_ICONS[pluginId] ?? KeyRound
  return <Icon size={size} strokeWidth={1.75} />
}

export function StatusDot({ snapshot }: { snapshot?: Snapshot }) {
  return <span className={`dot ${snapshot?.status ?? 'idle'}`} />
}

/** 一条限额进度条：名称、重置时间、已用百分比 */
export function QuotaBar({ quota, now }: { quota: QuotaWindow; now: number }) {
  return (
    <div className={`quota level-${usageLevel(quota.usedPercent)}`}>
      <div className="quota-row">
        <span className="label">{quota.label}</span>
        <span className="reset">{formatResetIn(quota.resetsAt, now)}</span>
        <span className="pct">{formatPercent(quota.usedPercent)}</span>
      </div>
      <div className="bar">
        <span style={{ width: `${Math.max(quota.usedPercent, 0.5)}%` }} />
      </div>
    </div>
  )
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat">
      <div className="k">{label}</div>
      <div className="v">{value}</div>
      {hint && <div className="h">{hint}</div>}
    </div>
  )
}

/** 错误和提示信息 */
export function Notices({ snapshot }: { snapshot?: Snapshot }) {
  if (!snapshot) return null
  return (
    <>
      {snapshot.error && snapshot.status === 'setup' && (
        <div className="notice warn">
          <Settings2 size={14} />
          <span>
            <b>需要设置：</b>
            {snapshot.error}
          </span>
        </div>
      )}
      {snapshot.error && snapshot.status !== 'setup' && (
        <div className="notice error">
          <CircleX size={14} />
          <span>{snapshot.error}</span>
        </div>
      )}
      {snapshot.notes?.map((note) => (
        <div className="notice" key={note}>
          <Info size={14} />
          <span>{note}</span>
        </div>
      ))}
    </>
  )
}

/** 最近 30 天每天的 token 用量柱状图 */
export function DailyChart({ daily }: { daily: { date: string; total: number }[] }) {
  const max = Math.max(1, ...daily.map((d) => d.total))
  return (
    <>
      <div className="daily">
        {daily.map((d) => (
          <div
            key={d.date}
            className={d.total ? '' : 'zero'}
            style={{ height: d.total ? `${Math.max(3, (d.total / max) * 100)}%` : '2px' }}
            title={`${d.date}　${formatTokens(d.total)} tokens`}
          />
        ))}
      </div>
      <div className="daily-axis">
        <span>{daily[0]?.date.slice(5)}</span>
        <span>今天</span>
      </div>
    </>
  )
}

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function toDateKey(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

function heatLevel(value: number, positiveSorted: number[]): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || positiveSorted.length === 0) return 0
  if (positiveSorted.length >= 4) {
    const q = (p: number) => positiveSorted[Math.min(positiveSorted.length - 1, Math.floor(positiveSorted.length * p))]
    if (value <= q(0.25)) return 1
    if (value <= q(0.5)) return 2
    if (value <= q(0.75)) return 3
    return 4
  }
  const max = positiveSorted[positiveSorted.length - 1]
  const ratio = Math.sqrt(value / max)
  if (ratio <= 0.35) return 1
  if (ratio <= 0.6) return 2
  if (ratio <= 0.82) return 3
  return 4
}

/** GitHub / Claude Code 风格的 token 贡献热力图（每个小方格代表一天，按用量分 5 档深浅色） */
export function TokenHeatmap({ data }: { data: Record<string, number> }) {
  const [weeksCount, setWeeksCount] = useState<52 | 26>(52)
  const [hovered, setHovered] = useState<{ date: string; weekday: string; total: number } | null>(null)

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const todayMs = today.getTime()

  // 从本周末（周六）往前推 weeksCount 周，保证最后一列对齐到本周
  const start = new Date(today)
  start.setDate(start.getDate() - start.getDay() - (weeksCount - 1) * 7)

  type Cell = { date: string; weekday: string; total: number; future: boolean; month: number; dayOfMonth: number }
  const weeks: Cell[][] = []
  const positiveValues: number[] = []
  let activeDays = 0
  let peakTokens = 0
  let totalRangeTokens = 0

  const cur = new Date(start)
  for (let w = 0; w < weeksCount; w++) {
    const col: Cell[] = []
    for (let r = 0; r < 7; r++) {
      const future = cur.getTime() > todayMs
      const key = toDateKey(cur)
      const total = future ? 0 : (data[key] ?? 0)
      if (!future && total > 0) {
        positiveValues.push(total)
        activeDays++
        totalRangeTokens += total
        if (total > peakTokens) peakTokens = total
      }
      col.push({
        date: key,
        weekday: WEEKDAYS_ZH[r],
        total,
        future,
        month: cur.getMonth() + 1,
        dayOfMonth: cur.getDate()
      })
      cur.setDate(cur.getDate() + 1)
    }
    weeks.push(col)
  }
  positiveValues.sort((a, b) => a - b)

  // 计算当前连续活跃天数（今天还没用时从昨天起算）
  let streak = 0
  const streakCursor = new Date(today)
  if (!(data[toDateKey(streakCursor)] > 0)) streakCursor.setDate(streakCursor.getDate() - 1)
  while (data[toDateKey(streakCursor)] > 0 && streak < 366) {
    streak++
    streakCursor.setDate(streakCursor.getDate() - 1)
  }

  // 计算每列顶部月份标签（避免相邻月份标签重叠）
  const monthLabels: (string | null)[] = []
  let lastLabelCol = -10
  for (let w = 0; w < weeks.length; w++) {
    const firstOfMonth = weeks[w].find((c) => !c.future && c.dayOfMonth === 1)
    if (firstOfMonth && w - lastLabelCol >= 3) {
      monthLabels.push(`${firstOfMonth.month}月`)
      lastLabelCol = w
    } else if (w === 0) {
      monthLabels.push(`${weeks[w][0].month}月`)
      lastLabelCol = 0
    } else {
      monthLabels.push(null)
    }
  }

  return (
    <div className="heatmap">
      <div className="heatmap-head">
        <div className="heatmap-summary">
          <span>
            活跃 <b>{activeDays}</b> 天
          </span>
          <span className="muted">·</span>
          <span>
            连续 <b>{streak}</b> 天
          </span>
          {peakTokens > 0 && (
            <>
              <span className="muted">·</span>
              <span>
                最高单日 <b>{formatTokens(peakTokens)}</b>
              </span>
            </>
          )}
          {totalRangeTokens > 0 && (
            <>
              <span className="muted">·</span>
              <span>
                累计 <b>{formatTokens(totalRangeTokens)}</b>
              </span>
            </>
          )}
        </div>
        <div className="heatmap-range">
          <button className={weeksCount === 26 ? 'active' : ''} type="button" onClick={() => setWeeksCount(26)}>
            近半年
          </button>
          <button className={weeksCount === 52 ? 'active' : ''} type="button" onClick={() => setWeeksCount(52)}>
            近一年
          </button>
        </div>
      </div>

      <div className="heatmap-scroll">
        <div className="heatmap-body">
          <div className="heatmap-weekdays" aria-hidden="true">
            <span />
            <span>一</span>
            <span />
            <span>三</span>
            <span />
            <span>五</span>
            <span />
          </div>
          <div className="heatmap-grid-wrap">
            <div className="heatmap-months" style={{ gridTemplateColumns: `repeat(${weeks.length}, 11px)` }}>
              {monthLabels.map((label, idx) => (
                <span key={idx}>{label ?? ''}</span>
              ))}
            </div>
            <div className="heatmap-grid" style={{ gridTemplateColumns: `repeat(${weeks.length}, 11px)` }}>
              {weeks.map((col, wIdx) => (
                <div className="heatmap-col" key={wIdx}>
                  {col.map((cell) => {
                    if (cell.future) return <span className="heat-cell future" key={cell.date} />
                    const lv = heatLevel(cell.total, positiveValues)
                    const tip =
                      cell.total > 0
                        ? `${cell.date}（${cell.weekday}）· ${formatTokens(cell.total)} tokens`
                        : `${cell.date}（${cell.weekday}）· 无使用记录`
                    return (
                      <span
                        key={cell.date}
                        className={`heat-cell lv-${lv}`}
                        title={tip}
                        onMouseEnter={() => setHovered({ date: cell.date, weekday: cell.weekday, total: cell.total })}
                        onMouseLeave={() => setHovered(null)}
                      />
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="heatmap-foot">
        <span className="muted">
          {hovered
            ? hovered.total > 0
              ? `${hovered.date}（${hovered.weekday}）· ${formatTokens(hovered.total)} tokens`
              : `${hovered.date}（${hovered.weekday}）· 无使用记录`
            : '鼠标移到小方格上查看当天 token 用量'}
        </span>
        <div className="heatmap-legend">
          <span className="muted">少</span>
          {[0, 1, 2, 3, 4].map((lv) => (
            <span key={lv} className={`heat-cell lv-${lv}`} />
          ))}
          <span className="muted">多</span>
        </div>
      </div>
    </div>
  )
}
