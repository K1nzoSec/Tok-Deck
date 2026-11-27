// 界面用的两个小"钩子"（hook）
import { useEffect, useState } from 'react'
import type { AppState } from '../../../shared/types'

export const api = window.tokdeck

/** 拿到应用状态，并在主进程推送更新时自动刷新界面 */
export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    let alive = true
    void api.getState().then((s) => alive && setState(s))
    const unsubscribe = api.onState(setState)
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])
  return state
}

/** 主进程抛出的错误会被包上一层 "Error invoking remote method ..."，这里去掉，只留给人看的那句话 */
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** 当前时间，每隔一段时间更新一次，用来刷新"几分钟前""几小时后重置"这类文字 */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
