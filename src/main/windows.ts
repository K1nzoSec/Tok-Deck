// ─────────────────────────────────────────────────────────────
// 两个窗口：
//   主窗口：Codex 风格的面板，标题栏是自己画的，右上角保留 Windows 原生的最小化/关闭按钮
//   悬浮条：无边框、透明背景、可置顶的小条
// 两个窗口加载的是同一个网页，悬浮条在网址后面加上 #floating 来区分。
// ─────────────────────────────────────────────────────────────
import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'
import path from 'node:path'
import type { FloatingMode } from '../shared/types'

const preload = path.join(__dirname, '../preload/index.js')

export function iconPath(name: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icons', name)
    : path.join(app.getAppPath(), 'resources', 'icons', name)
}

/** 安全设置：界面不能直接用 Node.js，只能通过预加载脚本暴露的 API 和主进程说话 */
const webPreferences = {
  preload,
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  // 关掉拼写检查：避免浏览器内核在后台下载拼写词典
  spellcheck: false
}

function load(win: BrowserWindow, hash = '') {
  // 开发时从 Vite 开发服务器加载（改代码会自动刷新），打包后从文件加载
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash })
}

/** 链接一律用系统浏览器打开，不在应用里打开网页 */
function openLinksExternally(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!process.env.ELECTRON_RENDERER_URL || !url.startsWith(process.env.ELECTRON_RENDERER_URL)) event.preventDefault()
  })
}

// 标题栏右上角原生按钮的颜色，跟随系统深浅色
function titleBarOverlay() {
  const dark = nativeTheme.shouldUseDarkColors
  return { color: dark ? '#1b1b1b' : '#ffffff', symbolColor: dark ? '#d4d4d4' : '#3a3a3a', height: 40 }
}

export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 780,
    minHeight: 520,
    show: false,
    title: 'TokDeck',
    icon: iconPath('icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1b1b' : '#ffffff',
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(),
    webPreferences
  })
  nativeTheme.on('updated', () => {
    if (!win.isDestroyed()) win.setTitleBarOverlay(titleBarOverlay())
  })
  // 开发模式下按 F12 打开开发者工具（看界面元素、看报错）
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools()
    })
  }
  openLinksExternally(win)
  load(win)
  return win
}

export function createFloatingWindow(mode: FloatingMode, position?: { x?: number; y?: number }): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea
  const width = 360
  const height = 44
  const win = new BrowserWindow({
    width,
    height,
    x: position?.x ?? area.x + area.width - width - 24,
    y: position?.y ?? area.y + 24,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    alwaysOnTop: mode === 'top',
    webPreferences
  })
  applyFloatingMode(win, mode)
  openLinksExternally(win)
  load(win, 'floating')
  return win
}

export function applyFloatingMode(win: BrowserWindow, mode: FloatingMode) {
  win.setAlwaysOnTop(mode === 'top', 'floating')
}

/** 悬浮条的大小跟着内容走：界面量好尺寸后告诉主进程 */
export function resizeFloating(win: BrowserWindow, width: number, height: number) {
  const w = Math.max(120, Math.min(900, Math.ceil(width)))
  const h = Math.max(32, Math.min(400, Math.ceil(height)))
  const [x, y] = win.getPosition()
  win.setBounds({ x, y, width: w, height: h })
}
