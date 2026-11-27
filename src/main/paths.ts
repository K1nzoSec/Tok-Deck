// ─────────────────────────────────────────────────────────────
// TokDeck 的数据放在哪里。
//
// 所有数据（设置、密钥、缓存、临时文件）都放在【程序所在文件夹】下的 data 文件夹里：
//   打包后：TokDeck.exe 旁边的 data\
//   开发时：项目根目录的 data\（已在 .gitignore 里排除）
// 这样数据不会散落在 C 盘，两份 TokDeck 放在不同文件夹里也互不影响。
// 只有程序文件夹不能写入时，才退回到 %APPDATA%\TokDeck。
// ─────────────────────────────────────────────────────────────
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

/** 清空数据时先留下这个标记，下次启动时（还没打开任何文件之前）真正删除 */
const RESET_FLAG = '.reset-pending'

export function resolveDataDir(): string {
  const base = app.isPackaged ? path.dirname(process.execPath) : app.getAppPath()
  const preferred = path.join(base, 'data')
  try {
    fs.mkdirSync(preferred, { recursive: true })
    fs.accessSync(preferred, fs.constants.W_OK)
    return preferred
  } catch {
    return path.join(app.getPath('appData'), 'TokDeck')
  }
}

/** 启动时调用：如果上次点了"清空本地数据"，就在这里把数据文件夹清空 */
export function applyPendingReset(dataDir: string) {
  if (!fs.existsSync(path.join(dataDir, RESET_FLAG))) return
  for (const name of fs.readdirSync(dataDir)) {
    // 上一个 TokDeck 进程可能还没完全退出，删除失败时多试几次
    fs.rmSync(path.join(dataDir, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

export function requestReset(dataDir: string) {
  fs.writeFileSync(path.join(dataDir, RESET_FLAG), '')
}

/** 数据文件夹里的临时文件位置（不再用系统的 %TEMP%） */
export function tmpDir(): string {
  return path.join(app.getPath('userData'), 'tmp')
}
