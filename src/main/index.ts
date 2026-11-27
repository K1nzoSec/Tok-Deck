// ─────────────────────────────────────────────────────────────
// 主进程入口：应用启动后最先运行这里。
// 负责：决定数据放在哪里、创建窗口和托盘、启动调度中心、接收界面发来的请求（IPC）。
// ─────────────────────────────────────────────────────────────
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type MessageBoxOptions, type OpenDialogOptions } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { IPC } from '../shared/ipc'
import type { AppSettings, AppState, InstancePatch, NewInstanceInput, PickPathOptions, SetupChoice } from '../shared/types'
import { ensureSinkInstalled } from './core/statusline'
import { Hub } from './hub'
import { applyPendingReset, requestReset, resolveDataDir } from './paths'
import { Store } from './store'
import { AppTray } from './tray'
import { applyFloatingMode, createFloatingWindow, createMainWindow, resizeFloating } from './windows'

app.setName('TokDeck')
app.setAppUserModelId('io.github.tokdeck')

// ── 数据放在程序旁边的 data 文件夹里（必须在应用启动完成之前设置） ──
// 浏览器内核的缓存等也都跟着放进去，不再写到 C 盘的 %APPDATA%。
// 两份 TokDeck 放在不同文件夹里，各用各的数据，可以同时运行、互不影响。
const dataDir = resolveDataDir()
applyPendingReset(dataDir) // 上次点了"清空本地数据"的话，在这里真正删除
app.setPath('userData', dataDir)
app.setPath('crashDumps', path.join(dataDir, 'crashes'))

// 不让浏览器内核从网上下载拼写词典。实测：只关拼写检查还是会下载，
// 必须在会话一创建时就把拼写检查的语言列表清空。
app.on('session-created', (s) => {
  s.setSpellCheckerEnabled(false)
  s.setSpellCheckerLanguages([])
})

let mainWindow: BrowserWindow | null = null
let floatingWindow: BrowserWindow | null = null
let quitting = false

// 同一份 TokDeck 只允许运行一个：再次打开时，把已经在运行的那个窗口叫出来
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showMain())
  app.whenReady().then(start)
}

// 关掉所有窗口时不退出，继续在托盘里运行
app.on('window-all-closed', () => {})
app.on('before-quit', () => {
  quitting = true
})

/** 调试用：保存当前状态（state.json）和两个窗口的画面（main.png、floating.png） */
async function dumpDebug(dir: string, state: AppState) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 2))
  for (const [name, win] of [
    ['main', mainWindow],
    ['floating', floatingWindow]
  ] as const) {
    if (win && !win.isDestroyed() && win.isVisible()) {
      const image = await win.webContents.capturePage()
      fs.writeFileSync(path.join(dir, `${name}.png`), image.toPNG())
    }
  }
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** 弹出系统对话框：有主窗口就挂在主窗口上 */
function messageBox(options: MessageBoxOptions) {
  return mainWindow && !mainWindow.isDestroyed() ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options)
}

async function start() {
  Menu.setApplicationMenu(null)
  ensureSinkInstalled()

  // 调试开关（见上面的 dumpDebug）：设置了环境变量 TOKDECK_DEBUG_DIR 才会生效
  const debugDir = process.env.TOKDECK_DEBUG_DIR
  const debugLog = (line: string) => {
    if (!debugDir) return
    fs.mkdirSync(debugDir, { recursive: true })
    fs.appendFileSync(path.join(debugDir, 'ipc.log'), `${new Date().toISOString()} ${line}\n`)
  }

  const store = new Store()
  const hub = new Hub(store, dataDir)

  // ── 主窗口：点关闭只是隐藏到托盘 ──
  mainWindow = createMainWindow()
  mainWindow.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) mainWindow?.show()
  })
  mainWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  // ── 悬浮条 ──
  const setFloatingVisible = (visible: boolean) => {
    const settings = store.settings()
    if (visible) {
      if (!floatingWindow || floatingWindow.isDestroyed()) {
        floatingWindow = createFloatingWindow(settings.floating.mode, settings.floating)
        floatingWindow.once('ready-to-show', () => floatingWindow?.showInactive())
        floatingWindow.on('moved', () => {
          if (!floatingWindow) return
          const [x, y] = floatingWindow.getPosition()
          store.updateSettings({ floating: { ...store.settings().floating, x, y } })
        })
        floatingWindow.on('closed', () => {
          floatingWindow = null
        })
      } else {
        floatingWindow.showInactive()
      }
    } else {
      floatingWindow?.close()
    }
    store.updateSettings({ floating: { ...store.settings().floating, visible } })
    broadcast(hub.getState())
  }

  // ── 托盘 ──
  const setOpenAtLogin = (value: boolean) => {
    app.setLoginItemSettings({ openAtLogin: value, args: ['--hidden'] })
    store.updateSettings({ openAtLogin: value })
    broadcast(hub.getState())
  }
  const tray = new AppTray({
    showMain,
    toggleFloating: () => setFloatingVisible(!store.settings().floating.visible),
    refresh: () => void hub.refresh(),
    setOpenAtLogin,
    quit: () => app.quit()
  })

  // 状态一变，就推给所有窗口和托盘
  function broadcast(state: AppState) {
    for (const win of [mainWindow, floatingWindow]) {
      if (win && !win.isDestroyed()) win.webContents.send(IPC.stateChanged, state)
    }
    tray.update(state)
  }
  hub.on('changed', broadcast)

  // ── 清空本地数据 ──
  async function resetData(): Promise<boolean> {
    const { response } = await messageBox({
      type: 'warning',
      title: '清空本地数据',
      message: '确定要清空 TokDeck 的所有本地数据吗？',
      detail: [
        '会做这些事：',
        `• 删除数据文件夹里的全部内容（设置、添加的服务、API Key、缓存）：\n  ${dataDir}`,
        '• 如果启用过 Claude Code 限额同步或信任过专用文件夹：停用并恢复原来的 Claude Code 设置',
        '• 如果信任过 TokDeck 的 agy 专用文件夹：把它从 agy 的信任列表里删掉',
        '• 关闭开机自动启动（如果开启过）',
        '',
        '不会动：Claude Code、Codex、Antigravity 本身的数据和登录状态。',
        '',
        '清空后 TokDeck 会自动重启，回到第一次打开时的样子。'
      ].join('\n'),
      buttons: ['清空并重启', '取消'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })
    if (response !== 0) return false

    await hub.stopProxy()
    await hub.undoExternalChanges()
    if (store.settings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false })
    // 数据文件夹里有些文件正被浏览器内核占用，现在删不掉：
    // 先留个标记，重启后、还没打开任何文件之前再删（见 paths.ts）
    requestReset(dataDir)
    quitting = true
    app.relaunch()
    app.exit(0)
    return true
  }

  // ── IPC：界面发来的请求 ──
  // handle() 和 ipcMain.handle 一样，只是调试模式下会把每个请求和失败原因记到 ipc.log
  const handle = <A extends unknown[]>(channel: string, fn: (...args: A) => unknown) =>
    ipcMain.handle(channel, async (_event, ...args) => {
      const hasSecrets = channel === IPC.addInstance || channel === IPC.updateInstance
      debugLog(`${channel} ${hasSecrets ? '（参数里可能有密钥，不记录）' : JSON.stringify(args)}`)
      try {
        return await fn(...(args as A))
      } catch (err) {
        debugLog(`  失败：${err instanceof Error ? err.message : String(err)}`)
        throw err
      }
    })

  ipcMain.handle(IPC.getState, () => hub.getState())
  handle(IPC.refresh, (instanceId?: string) => hub.refresh(instanceId))
  handle(IPC.addInstance, (input: NewInstanceInput) => hub.addInstance(input))
  handle(IPC.updateInstance, (id: string, patch: InstancePatch) => hub.updateInstance(id, patch))
  handle(IPC.removeInstance, (id: string) => hub.removeInstance(id))
  handle(IPC.runAction, (id: string, actionId: string) => hub.runAction(id, actionId))
  handle(IPC.setFloatingVisible, (visible: boolean) => setFloatingVisible(visible))
  handle(IPC.detectServices, () => hub.detectServices())
  handle(IPC.completeSetup, (choices: SetupChoice[]) => hub.completeSetup(choices))
  handle(IPC.resetData, () => resetData())
  ipcMain.handle(IPC.openDataDir, () => shell.openPath(dataDir))
  ipcMain.handle(IPC.pickPath, async (_e, options: PickPathOptions) => {
    const dialogOptions: OpenDialogOptions = {
      title: options.title,
      defaultPath: options.defaultPath || undefined,
      properties: [options.kind === 'folder' ? 'openDirectory' : 'openFile'],
      filters: options.extensions?.length
        ? [
            { name: '程序', extensions: options.extensions },
            { name: '所有文件', extensions: ['*'] }
          ]
        : undefined
    }
    const result =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showOpenDialog(mainWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.showMain, () => showMain())
  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    if (typeof url === 'string' && url.startsWith('https://')) return shell.openExternal(url)
  })
  ipcMain.handle(IPC.resizeFloating, (_e, width: number, height: number) => {
    if (floatingWindow && !floatingWindow.isDestroyed()) resizeFloating(floatingWindow, width, height)
  })
  ipcMain.handle(IPC.updateSettings, async (_e, patch: Partial<AppSettings>) => {
    const before = store.settings()
    if (patch.openAtLogin !== undefined && patch.openAtLogin !== before.openAtLogin) setOpenAtLogin(patch.openAtLogin)
    store.updateSettings(patch)
    const after = store.settings()
    if (after.refreshMinutes !== before.refreshMinutes) hub.startTimer()
    if (after.blockChinaIp !== before.blockChinaIp) hub.onIpGuardSettingChanged(after.blockChinaIp)
    if (after.proxy.enabled !== before.proxy.enabled || after.proxy.port !== before.proxy.port) await hub.syncProxy()
    if (after.floating.mode !== before.floating.mode && floatingWindow) applyFloatingMode(floatingWindow, after.floating.mode)
    if (after.floating.visible !== before.floating.visible) setFloatingVisible(after.floating.visible)
    broadcast(hub.getState())
  })

  // ── 调试开关：设置了环境变量 TOKDECK_DEBUG_DIR 时，把状态和窗口画面存到那个文件夹 ──
  if (debugDir) {
    let timer: NodeJS.Timeout | undefined
    const scheduleDump = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void dumpDebug(debugDir, hub.getState()), 1500)
    }
    hub.on('changed', scheduleDump)
    mainWindow.once('ready-to-show', scheduleDump)
  }

  app.on('before-quit', () => {
    void hub.stopProxy()
  })

  // ── 启动 ──
  // 第一次打开时什么都不自动添加：界面会显示设置向导，由用户确认要用哪些服务、它们在哪里
  await hub.syncProxy()
  if (store.settings().floating.visible) setFloatingVisible(true)
  tray.update(hub.getState())
  hub.startTimer()
  if (store.setupDone()) void hub.refresh(undefined, 'auto')
}
