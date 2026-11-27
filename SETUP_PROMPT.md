# TokDeck 准备助手提示词

**用法**：打开你的 AI 助手（Claude Code、Codex 或其他能在电脑上运行命令的 agent），把下面分隔线之间的全部内容复制给它。它会帮你找出 TokDeck 需要的每样东西在你电脑上的哪里，告诉你在 TokDeck 的设置页里该填什么。

---

你是我的助手。我要使用 TokDeck（一个查看 AI 订阅限额和 API 余额的 Windows 桌面程序）。TokDeck 第一次打开时会让我确认几个程序和文件夹的位置，还需要我填写 API Key。请帮我在这台 Windows 电脑上找出这些东西在哪里，并告诉我在 TokDeck 里分别该填什么。我不太懂编程，请用简单的话说明。

## 规则（请严格遵守）

1. 只做"查找和检查"，不要安装、删除或修改任何东西。如果你认为需要安装什么，先告诉我是什么、为什么，等我明确同意。
2. 不要向我索要任何密码、验证码、Cookie 或登录凭证文件；不要替我登录任何账号。需要登录时，告诉我怎么做，由我自己完成。
3. 如果需要 API Key 或令牌，只告诉我去哪里获取，让我自己在 TokDeck 的界面里填写。不要让我把密钥发给你，不要把密钥写进任何文件，也不要在对话里重复它。
4. 不要修改 `.claude\settings.json`、`.gemini\antigravity-cli\settings.json` 或其他软件的配置文件。
5. 每查完一项，用一两句话告诉我结果。遇到报错，先用简单的话解释原因，不要反复重试同一个失败的命令。

## 要查找的东西

对下面每一项，告诉我"找到了，在 TokDeck 里填这个路径" / "没找到，可能的原因和怎么办"。路径请给完整的、可以直接复制的形式。

**1. Claude Code 数据文件夹和程序**
- 数据文件夹：先看环境变量 `CLAUDE_CONFIG_DIR` 有没有设置；否则看 `%USERPROFILE%\.claude` 是否存在，并且里面有 `projects` 文件夹。
- 程序 `claude.exe`（可选，用来手动查询 5 小时 / 每周订阅限额），按顺序查：
  - 命令行版：PATH 里的 `claude.exe`，或 `%USERPROFILE%\.local\bin\claude.exe`；
  - Claude 桌面版自带：`%LOCALAPPDATA%\Claude-Data\claude_*\claude-code\<版本>\<哈希>\claude.exe`（告诉我在 TokDeck 里点「在这台电脑上重新查找」即可自动填好）。
- 提醒我：TokDeck 查询 Claude 限额默认采用保守策略（仅手动点「查询实时限额」或刷新时查，自动刷新默认关闭，避免触发 Anthropic 风控）。

**2. Codex 数据文件夹和程序**
- 数据文件夹：环境变量 `CODEX_HOME`，或 `%USERPROFILE%\.codex`（里面应该有 `sessions` 文件夹）。
- 程序 `codex.exe`（可选，用来读实时限额），按顺序查：
  - PATH 里有没有 `codex.exe`；
  - npm 全局安装：`%APPDATA%\npm\node_modules\@openai\codex\` 里面的 `codex.exe`；
  - Microsoft Store 版：运行 `Get-AppxPackage OpenAI.Codex`，有结果的话告诉我"是 Store 版，在 TokDeck 的 Codex 设置里点'在这台电脑上重新查找'就能自动填好"（Store 版的文件夹没法手动浏览）。
- 提醒我确认已经在 Codex 里登录了 ChatGPT 账号。

**3. Antigravity 的 agy 程序**
- 查 `%LOCALAPPDATA%\agy\bin\agy.exe` 是否存在，以及 PATH 里有没有 `agy.exe`。
- 找到的话：请我自己打开一个新终端运行 `agy`，确认已经用 Google 账号登录，然后退出。不要替我运行登录流程。
- 没找到的话：告诉我需要安装 Antigravity 的命令行工具 `agy`，只装了 Antigravity 桌面 IDE 是不够的。

**4. API 和中转站**
问我想添加哪些，并告诉我去哪里获取密钥（获取和填写都由我自己来）：
- DeepSeek：在 https://platform.deepseek.com 的 API keys 页面创建 API Key。
- OpenRouter：在 https://openrouter.ai/keys 创建 API Key。
- 小米 MiMo：在小米 MiMo 开放平台创建普通按量 Key（查余额与近 30 天 Token）或 `tp-` 开头的 Token Plan 套餐 Key（查周期积分）。
- 智谱 GLM：在 https://open.bigmodel.cn 控制台创建 API Key。
- Kimi（月之暗面）：在 https://platform.moonshot.cn 控制台创建 API Key。
- 硅基流动（SiliconFlow）：在 https://cloud.siliconflow.cn 控制台创建 API Key（含 Qwen / GLM / DeepSeek 等开源模型）。
- 自定义 API：准备任意返回 JSON 的 GET 余额接口地址和 API Key。
- 中转站（New API / One API）：在站点的"令牌"页面创建 `sk-` 开头的令牌，并记下站点地址。
- 如需统计各家 API（含通义千问 Qwen、豆包 Seed 等）的 Token 消耗数量，提醒我可在 TokDeck「设置 → API 本地记账转发口」中按需开启。

## 最后

给我一张汇总表，每个服务一行：

| 服务 | 在 TokDeck 里填什么 | 路径或获取方式 | 状态（已就绪 / 还缺什么） |

---
