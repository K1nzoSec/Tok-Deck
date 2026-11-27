// 插件之间共用的小工具

/** 把窗口长度（分钟）变成好读的名字 */
export function windowLabel(minutes: number | undefined): string {
  if (!minutes) return '限额'
  if (minutes >= 10000 && minutes <= 10200) return '每周'
  if (minutes >= 1400 && minutes <= 1500) return '每天'
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

/** 把 0–100 之外的数字夹回范围内 */
export function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value))
}
