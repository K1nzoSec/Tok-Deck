// 内置插件清单。想加一个新服务：在这个文件夹里写一个新插件，然后加到下面的列表里。
import antigravity from './antigravity'
import claudeCode from './claude-code'
import codex from './codex'
import customApi from './custom-api'
import deepseek from './deepseek'
import glm from './glm'
import mimo from './mimo'
import moonshot from './moonshot'
import newapi from './newapi'
import openrouter from './openrouter'
import siliconflow from './siliconflow'
import type { Plugin } from './types'

export const builtinPlugins: Plugin[] = [
  claudeCode,
  codex,
  antigravity,
  deepseek,
  openrouter,
  mimo,
  glm,
  moonshot,
  siliconflow,
  customApi,
  newapi
]

export function findPlugin(id: string): Plugin | undefined {
  return builtinPlugins.find((p) => p.id === id)
}
