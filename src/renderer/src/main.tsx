// 界面入口：主窗口显示完整面板，悬浮条窗口（网址带 #floating）只显示一条摘要
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import Floating from './Floating'
import './styles.css'

const isFloating = window.location.hash === '#floating'
if (isFloating) document.body.classList.add('is-floating')

createRoot(document.getElementById('root')!).render(<StrictMode>{isFloating ? <Floating /> : <App />}</StrictMode>)
