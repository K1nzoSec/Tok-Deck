// 告诉 TypeScript：window 上有一个 tokdeck 对象（由预加载脚本挂上去的）
import type { TokDeckApi } from '../../shared/types'

declare global {
  interface Window {
    tokdeck: TokDeckApi
  }
}

export {}
