// 系统托盘图标：右键菜单 + 鼠标悬停显示摘要
import { Menu, nativeImage, Tray } from 'electron'
import type { AppState } from '../shared/types'
import { iconPath } from './windows'

export interface TrayActions {
  showMain(): void
  toggleFloating(): void
  refresh(): void
  setOpenAtLogin(value: boolean): void
  quit(): void
}

export class AppTray {
  private tray: Tray

  constructor(private actions: TrayActions) {
    const image = nativeImage.createFromPath(iconPath('tray.png'))
    const hiDpi = nativeImage.createFromPath(iconPath('tray@2x.png'))
    if (!hiDpi.isEmpty()) image.addRepresentation({ scaleFactor: 2, buffer: hiDpi.toPNG() })
    this.tray = new Tray(image)
    this.tray.setToolTip('TokDeck')
    this.tray.on('click', () => actions.showMain())
  }

  update(state: AppState) {
    this.tray.setToolTip(summary(state))
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开面板', click: () => this.actions.showMain() },
        {
          label: '显示悬浮条',
          type: 'checkbox',
          checked: state.settings.floating.visible,
          click: () => this.actions.toggleFloating()
        },
        { label: '立即刷新', click: () => this.actions.refresh() },
        { type: 'separator' },
        {
          label: '开机自动启动',
          type: 'checkbox',
          checked: state.settings.openAtLogin,
          click: (item) => this.actions.setOpenAtLogin(item.checked)
        },
        { type: 'separator' },
        { label: '退出 TokDeck', click: () => this.actions.quit() }
      ])
    )
  }
}

/** 悬停提示：每个订阅显示用得最多的那个窗口（Windows 限制 127 个字符） */
function summary(state: AppState): string {
  const lines = ['TokDeck']
  if (state.settings.blockChinaIp && state.ipGuard.status === 'blocked') {
    lines.push('已暂停刷新（中国大陆 IP）')
  }
  for (const instance of state.instances) {
    if (!instance.enabled) continue
    const quotas = state.snapshots[instance.id]?.quotas
    if (!quotas?.length) continue
    const top = quotas.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a))
    lines.push(`${instance.name} ${Math.round(top.usedPercent)}%`)
  }
  return lines.join('\n').slice(0, 127)
}
