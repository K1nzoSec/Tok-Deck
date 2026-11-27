// ─────────────────────────────────────────────────────────────
// 预加载脚本：界面和主进程之间的"安全窗口"。
// 它把一组固定的函数挂到界面的 window.tokdeck 上，
// 界面只能调用这些函数，不能直接读文件、启动程序或拿到密钥。
// ─────────────────────────────────────────────────────────────
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { AppState, TokDeckApi } from '../shared/types'

const api: TokDeckApi = {
  getState: () => ipcRenderer.invoke(IPC.getState),
  refresh: (instanceId) => ipcRenderer.invoke(IPC.refresh, instanceId),
  addInstance: (input) => ipcRenderer.invoke(IPC.addInstance, input),
  updateInstance: (id, patch) => ipcRenderer.invoke(IPC.updateInstance, id, patch),
  removeInstance: (id) => ipcRenderer.invoke(IPC.removeInstance, id),
  runAction: (id, actionId) => ipcRenderer.invoke(IPC.runAction, id, actionId),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
  setFloatingVisible: (visible) => ipcRenderer.invoke(IPC.setFloatingVisible, visible),
  resizeFloating: (width, height) => ipcRenderer.invoke(IPC.resizeFloating, width, height),
  showMain: () => ipcRenderer.invoke(IPC.showMain),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  detectServices: () => ipcRenderer.invoke(IPC.detectServices),
  completeSetup: (choices) => ipcRenderer.invoke(IPC.completeSetup, choices),
  pickPath: (options) => ipcRenderer.invoke(IPC.pickPath, options),
  openDataDir: () => ipcRenderer.invoke(IPC.openDataDir),
  resetData: () => ipcRenderer.invoke(IPC.resetData),
  onState(callback) {
    const listener = (_event: IpcRendererEvent, state: AppState) => callback(state)
    ipcRenderer.on(IPC.stateChanged, listener)
    return () => ipcRenderer.removeListener(IPC.stateChanged, listener)
  }
}

contextBridge.exposeInMainWorld('tokdeck', api)
