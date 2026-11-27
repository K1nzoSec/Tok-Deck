// electron-vite 的配置文件。
// 它把我们的代码分三部分打包：main（后台主进程）、preload（安全桥）、renderer（界面）。
// 默认入口分别是 src/main/index.ts、src/preload/index.ts、src/renderer/index.html。
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    // 固定用 IPv4 地址：默认的 localhost 可能只监听 IPv6（::1），Electron 会连不上
    server: { host: '127.0.0.1' }
  }
})
