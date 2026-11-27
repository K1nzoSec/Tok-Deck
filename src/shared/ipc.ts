// IPC（进程间通信）频道名。主进程和预加载脚本用同一份名字，避免拼错。
export const IPC = {
  getState: 'state:get',
  stateChanged: 'state:changed',
  refresh: 'instances:refresh',
  addInstance: 'instances:add',
  updateInstance: 'instances:update',
  removeInstance: 'instances:remove',
  runAction: 'instances:action',
  updateSettings: 'settings:update',
  setFloatingVisible: 'floating:visible',
  resizeFloating: 'floating:resize',
  showMain: 'window:show-main',
  openExternal: 'shell:open-external',
  detectServices: 'setup:detect',
  completeSetup: 'setup:complete',
  pickPath: 'dialog:pick-path',
  openDataDir: 'data:open',
  resetData: 'data:reset'
} as const
