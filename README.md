# TokDeck

在一个面板里查看你所有 AI 服务的用量：订阅限额、API 余额、中转站额度、本地 token 统计。

*A Windows desktop dashboard for AI subscription limits, API balances and token usage. Plugin-based, read-only, no telemetry, no server of its own.*

---

## 快捷下载

- **直接安装（推荐）**：点击本仓库页面右侧的 **Releases**，下载最新版的 **`TokDeck Setup 0.1.0.exe`**，双击即可安装使用。
- **系统要求**：Windows 10（1809 或更新）/ Windows 11，64 位。
- **数据存放**：安装时可自由选择安装位置（建议装在非 C 盘），TokDeck 的所有本地数据会存放在程序同级的 `data\` 文件夹里，不散落到 C 盘 `%APPDATA%`。
- 如果你是开发者，也可以对照文末的「开发」章节从源码自行编译打包。

---

## 能看到什么

| 服务 | 限额 | 余额 | token 用量 |
|---|---|---|---|
| Claude Code（Pro / Max 订阅） | 5 小时、每周（通过官方 `claude.exe /usage`，默认手动查询） | — | ✓ |
| Codex（ChatGPT 订阅） | 5 小时、每周（实时） | — | ✓ |
| Antigravity（Google AI 订阅） | Gemini 和第三方模型的 5 小时、每周 | — | — |
| DeepSeek | — | ✓ | — |
| OpenRouter | — | ✓ | — |
| 小米 MiMo | ✓（`tp-` 套餐 Key） | ✓（按量 Key） | ✓（按量 Key，近 30 天） |
| 智谱 GLM（BigModel） | ✓（Coding Plan） | ✓（按量现金余额） | — |
| Kimi（月之暗面） | — | ✓ | — |
| 硅基流动（SiliconFlow） | — | ✓ | — |
| 自定义 API | — | ✓（任意 JSON 余额接口） | — |
| 中转站（New API / One API） | — | ✓ 剩余额度 | — |

另外还有：总览页、GitHub 风格的 token 贡献热力图（支持近一年 / 近半年）、近 30 天每日用量图、按模型的 token 明细、可选的 API 本地记账转发口（统计各家 API 的 token 数量）、可置顶的悬浮条、系统托盘、开机自启。

目前只支持 Windows 10（1809 或更新）/ Windows 11，64 位。

---

## 第一次打开时会发生什么

TokDeck 不会偷偷添加任何东西。第一次打开时，你会看到一个设置页：

1. TokDeck 在你的电脑上找一遍 Claude Code、Codex、Antigravity 的位置；
2. **找到的**：位置已经帮你填好，标着"已找到"，你确认一下就行；
3. **没找到的**：标着"没找到"，你可以点"浏览…"自己选择它的位置；用不到的服务，取消勾选；
4. 点"开始使用"，TokDeck 才会保存你确认过的设置。

DeepSeek、OpenRouter、小米 MiMo、智谱 GLM、Kimi、硅基流动、自定义 API 和中转站需要 API Key，进入主界面后在左下角"添加服务"里添加。

以后哪个服务的位置变了、找不到了，它的卡片会标成"需要设置"，点进去重新选择位置即可。

---

## 你需要准备什么

TokDeck 自己不登录任何账号。它读取的是你电脑上**已经装好、已经登录**的官方工具留下的数据，或者用你填写的 API Key 去查余额。下面是每个服务需要你准备、需要你在 TokDeck 里填写的东西。

> 不确定这些东西在你电脑上的哪里？把 [SETUP_PROMPT.md](SETUP_PROMPT.md) 的内容交给你的 AI 助手（Claude Code、Codex 等），它会帮你逐项找出来。

### Claude Code

| 在 TokDeck 里填什么 | 通常在哪里 |
|---|---|
| Claude Code 数据文件夹 | `C:\Users\你的用户名\.claude`（里面有一个 `projects` 文件夹）。如果你设置过环境变量 `CLAUDE_CONFIG_DIR`，就是它指向的文件夹 |
| Claude Code 程序 `claude.exe`（可选） | 命令行版：`%USERPROFILE%\.local\bin\claude.exe` 或 PATH 中；Claude 桌面版自带：`%LOCALAPPDATA%\Claude-Data\claude_*\claude-code\<版本>\<哈希>\claude.exe`（点"重新查找"会自动填好） |

- **token 统计**：只要你用过 Claude Code（命令行版或 Claude 桌面 app 都行）就有数据，纯本地读取不联网。
- **5 小时 / 每周限额**：需要 Claude Pro 或 Max 订阅，并填好 `claude.exe`（桌面版用户会自动找到桌面版自带的官方 `claude.exe`，无需重装）。TokDeck 会在隐藏终端里启动官方 `claude.exe --safe-mode` 执行 `/usage` 读取额度（不发对话、0 token 消耗、不读凭证文件）。
- **风控保护（保守策略）**：由于 Anthropic 风控较严，Claude 订阅限额**默认不随定时自动刷新联网**（启动和定时刷新只读本地日志和 `~/.claude.json` 缓存）；需要查看最新额度时，点「查询实时限额」或手动点刷新才会查询。如确需自动刷新，可在 Claude Code 设置里手动开启（自带至少 15 分钟冷却，且受中国 IP 自动拦截保护）。
- 如果使用命令行版 Claude Code，也可以在详情页启用零联网的"命令行状态栏同步"。

### Codex

| 在 TokDeck 里填什么 | 通常在哪里 |
|---|---|
| Codex 数据文件夹 | `C:\Users\你的用户名\.codex`（里面有一个 `sessions` 文件夹）。设置过 `CODEX_HOME` 的话就是它指向的文件夹 |
| Codex 程序 `codex.exe`（可选） | 命令行版：你安装 Codex 的位置，或 npm 安装时的 `C:\Users\你的用户名\AppData\Roaming\npm\node_modules\@openai\codex\` 里面。Microsoft Store 版的位置无法手动浏览，请点"重新查找"自动填好 |

- 需要已经在 Codex 里**登录 ChatGPT 账号**。
- 填了 `codex.exe` 才能读到**实时**限额；不填的话，显示日志里最近一次记录的限额。

### Antigravity（反重力）

| 在 TokDeck 里填什么 | 通常在哪里 |
|---|---|
| agy 程序 `agy.exe` | `C:\Users\你的用户名\AppData\Local\agy\bin\agy.exe` |

- 需要 **Antigravity 的命令行工具 `agy`**。只装了 Antigravity 桌面 IDE 不够。
- 先在终端里运行一次 `agy`，用 Google 账号**登录**。
- 第一次读取额度时，`agy` 可能会问"是否信任这个文件夹"。TokDeck 不会替你回答，而是显示一个"信任这个文件夹"按钮，由你决定。它只信任 TokDeck 数据文件夹里的 `agy-workspace` 这一个空文件夹。

### DeepSeek

| 在 TokDeck 里填什么 | 去哪里拿 |
|---|---|
| API Key | [DeepSeek 开放平台](https://platform.deepseek.com/) 的 API keys 页面 |

### OpenRouter

| 在 TokDeck 里填什么 | 去哪里拿 |
|---|---|
| API Key | [openrouter.ai/keys](https://openrouter.ai/keys) |

### 小米 MiMo

| 在 TokDeck 里填什么 | 去哪里拿 |
|---|---|
| API Key | 小米 MiMo 开放平台控制台。自动识别普通按量 Key（查现金与赠金余额 + 近 30 天按模型 Token 统计）和 `tp-` 开头的 Token Plan 套餐 Key（查周期积分额度） |

### 智谱 GLM（BigModel）

| 在 TokDeck 里填什么 | 去哪里拿 |
|---|---|
| API Key | [智谱开放平台](https://open.bigmodel.cn/) 控制台。会同时尝试查询按量现金余额与 GLM Coding Plan 限额（部分受限子 Key 可能无权查财务余额） |

### Kimi（月之暗面 / Moonshot）

| 在 TokDeck 里填什么 | 去哪里拿 |
|---|---|
| API Key | [Moonshot 开放平台](https://platform.moonshot.cn/) 控制台（国内站 `api.moonshot.cn`） |

### 硅基流动（SiliconFlow）

| 在 TokDeck 里填什么 | 去哪里拿 |
|---|---|
| API Key | [硅基流动控制台](https://cloud.siliconflow.cn/)（国内常用的开源国模聚合平台，含 Qwen、GLM、DeepSeek、Kimi 等） |

### 自定义 API

| 在 TokDeck 里填什么 | 说明 |
|---|---|
| 余额查询接口地址 | 完整的 GET JSON 余额接口 URL（例如 `https://api.example.com/v1/user/balance`） |
| API Key / 令牌 | 加密保存在本地，只发给你填写的那一个域名 |
| 余额字段路径（可选） | 用点号表示 JSON 层级（如 `data.available_balance`），留空时自动尝试常见余额字段名 |
| 货币或单位 / 换算除数 / 认证请求头（可选） | 默认人民币 `CNY`、除数 `1`、`Authorization: Bearer <Key>`，可按平台要求调整 |

> **关于通义千问（阿里百炼 DashScope）和豆包 Seed（字节火山方舟）**：这两家云厂商的计费归属在阿里云 / 火山引擎主账号费用中心，**官方没有开放“仅用大模型 API Key 查询余额”的接口**（查账单需要主账号云 AK/SK 与云签名）。为了不要求高权限主账号密钥，TokDeck 暂未内置余额直连。如果你是通过硅基流动、OpenRouter 或中转站调用 Qwen / Seed，直接添加对应平台即可查看余额；如果想统计它们的 **Token 消耗数量**，可以使用下面的「API 本地记账转发口」。

### API 本地记账转发口（统计各家 API 的 Token 数量，默认关闭）

大多数 API 平台（DeepSeek、Kimi、硅基流动、阿里百炼 Qwen、火山 Seed、中转站等）官方不提供“用 API Key 查询历史 Token 数量”的接口。你可以在 TokDeck 的 **"设置 → API 本地记账转发口"** 里按需开启此功能：

1. 开启后，TokDeck 仅在本机回环地址 `127.0.0.1`（默认端口 `18420`，可自定义）启动一个轻量转发口；不开启时不监听任何端口；
2. 把你其他 AI 客户端或代码里的 Base URL 改成设置页提供的对应地址（API Key 保持原样不变），例如：
   - DeepSeek：`http://127.0.0.1:18420/deepseek/v1`
   - 通义千问 Qwen：`http://127.0.0.1:18420/qwen/v1`
   - 豆包 Seed：`http://127.0.0.1:18420/seed`
   - OpenRouter / 小米 MiMo / 智谱 GLM / Kimi / 硅基流动 / OpenAI / Anthropic：均可在设置页一键复制；
   - 任意自定义站点或中转站：`http://127.0.0.1:18420/to/https://你的站点/v1`
3. 每次请求完成后（支持普通 JSON 与流式 SSE，兼容 OpenAI 与 Anthropic 格式），TokDeck 原样把回复返回给客户端，并只提取 `usage` 里的输入、输出、缓存 Token 数量写入 `data\proxy-usage.jsonl`，实时汇总到总览页的「今日 tokens」「近 30 天柱状图」和「API 本地记账」明细表。
4. **绝不记录任何对话内容、提示词、回复文本和 API Key**；转发时自动跟随 Windows 系统代理。

### 中转站（New API / One API）

| 在 TokDeck 里填什么 | 去哪里拿 |
|---|---|
| 站点地址 | 中转站的网址，比如 `https://api.example.com` |
| 令牌 | 站点的"令牌"页面，创建一个 `sk-` 开头的令牌 |

只支持用 New API 或 One API 搭建的站点（国内大多数中转站都是）。

### TokDeck 永远不需要的东西

你的账号密码、浏览器 Cookie、登录凭证文件、手机验证码。如果有任何人或程序以"TokDeck 需要"为由向你要这些，那不是 TokDeck。

---

## 怎么刷新

**什么时候刷新：**

- 启动时刷新一次；
- 之后自动定时刷新，默认每 15 分钟，可以在"设置"里改成 5 / 15 / 30 / 60 分钟或"只手动刷新"；
- 随时可以点右上角的刷新按钮、服务详情页的"刷新"，或托盘菜单的"立即刷新"。

**刷新前的 IP 安全检测（默认开启）：**

- 每次打开程序和刷新前，TokDeck 会先通过系统代理检测当前出口 IP 的国家/地区代码（不保存具体 IP 地址）；
- 如果检测到是**中国大陆 IP（`CN`）**，或检测失败（网络异常/超时），TokDeck 会**自动停止本次刷新并暂停定时刷新**，不会启动 Codex / agy，也不会请求各家 API，防止海外 AI 账号因直连国内 IP 触发风控；
- 开启代理或切换海外节点后，点界面上的"重新检测并刷新"即可恢复；如果你只使用 DeepSeek / 国内中转站，可以在"设置"里关闭此项。

**每次刷新时，每个服务分别做什么：**

| 服务 | TokDeck 做了什么 | 要联网吗 |
|---|---|---|
| Claude Code | 读本地日志和 `~/.claude.json` 缓存；手动点刷新/查询实时限额时（或主动开启自动查询时）在后台启动官方 `claude.exe` 执行 `/usage` | 默认自动刷新时不联网；手动查实时限额时由官方 Claude Code 联网 |
| Codex | 在后台启动你选的 `codex.exe`（`app-server` 模式）问它当前限额，问完就关掉；读数据文件夹里的日志 | 由 Codex 程序联网 |
| Antigravity | 在后台隐藏启动你选的 `agy.exe`，读它推送的额度，读完就关掉 | 由 agy 程序联网 |
| DeepSeek / OpenRouter / 小米 MiMo / 智谱 GLM / Kimi / 硅基流动 / 自定义 API / 中转站 | TokDeck 直接向这个服务的余额/额度接口发一次查询请求 | TokDeck 联网 |

刷新只是"查询"：不会发起对话，不会消耗你的额度。

**没网的时候**：Claude Code 和 Codex 的 token 统计照常显示（来自本地日志）；需要联网的部分会显示错误，并保留上一次读到的数据。

---

## 隐私和网络

### TokDeck 不做的事

- **没有自己的服务器**：TokDeck 不收集、不上传任何数据；
- 没有使用统计、没有遥测、不检查更新；
- 界面不加载任何外部网页、字体或脚本（有内容安全策略限制）；
- 浏览器内核的拼写检查完全关闭，不会在后台下载拼写词典（已实测）。

### 会联网的情况，以及对方能看到什么

任何联网请求，对方服务器都能看到发出请求的 IP 地址，这是互联网的基本工作方式，没有哪个软件能避免。下表列出 TokDeck 运行时**所有**会产生的联网，以及每一个对方能看到什么：

| 情况 | 谁发出请求 | 连到哪里 | 对方能看到 |
|---|---|---|---|
| 刷新前检测 IP 归属地（默认开启，可在设置里关闭） | TokDeck | `www.cloudflare.com`（失败时依次尝试 `api.country.is`、`ipinfo.io`） | 你的 IP、`User-Agent: TokDeck/版本号`（只读取两位国家代码，不保存 IP 地址） |
| 读 Claude Code 实时限额（默认仅手动触发） | Claude Code 官方程序 | Anthropic 的服务器 | 和你平时在终端跑 `/usage` 一样：你的 IP、你的 Claude 账号（不发对话，0 token 消耗） |
| 读 Codex 限额 | Codex 官方程序 | OpenAI 的服务器 | 和你平时用 Codex 一样：你的 IP、你的 ChatGPT 账号 |
| 读 Antigravity 额度 | agy 官方程序 | Google 的服务器 | 和你平时用 agy 一样：你的 IP、你的 Google 账号 |
| 查内置 API 平台余额/额度 | TokDeck | `api.deepseek.com`、`openrouter.ai`、`api.xiaomimimo.com` / `token-plan-cn.xiaomimimo.com`、`open.bigmodel.cn` / `www.bigmodel.cn`、`api.moonshot.cn`、`api.siliconflow.cn`（只连你实际添加过的） | 你的 IP、你填的 API Key、`User-Agent: TokDeck/版本号` |
| 查自定义 API / 中转站余额 | TokDeck | 你填写的接口地址或站点地址 | 同上。只访问你填写的那一个域名，请只添加你信任的站点 |
| API 本地记账转发口（默认关闭，仅开启且主动经由它请求时） | TokDeck 代你的客户端转发 | 你在转发地址中指定的官方平台或目标站点 | 和你的客户端直连该平台一致；TokDeck 本地不记录对话内容和密钥 |

补充说明：

- **TokDeck 不会把你的 IP、账号或任何数据发给上表以外的地方**。每个插件必须事先声明能访问哪些域名，内核会拦下声明之外的请求。
- **代理**：TokDeck 自己发的请求走 Windows 的系统代理设置。如果你设置了代理，对方看到的是代理的 IP。Codex 和 agy 按它们自己的网络设置联网。
- **User-Agent**：TokDeck 发出的请求里，只写 `TokDeck/版本号`，不带 Windows、浏览器内核的版本信息。
- **API Key**：只发给它对应的那个服务的官方地址，不会出现在任何日志里。

### 本地数据存在哪里

**TokDeck 的所有数据都放在程序所在文件夹里的 `data` 文件夹**（`TokDeck.exe` 旁边），不会散落在 C 盘的其他位置。用安装包安装时，安装程序可以选择安装位置，数据就跟着放在那里。

| `data` 里的内容 | 说明 |
|---|---|
| `config.json` | 设置、你添加了哪些服务、你选的程序和文件夹位置（不含密钥） |
| `secrets.json` | API Key 和令牌，用 Windows DPAPI 加密：和你的 Windows 账户绑定，拷到别的电脑或别的账户上解不开 |
| `statusline\` | 接收器存下的 Claude Code 限额（只有百分比和重置时间，不含对话内容） |
| `proxy-usage.jsonl` | 开启本地记账转发口后记录的 API Token 数量（只有时间、平台/模型名和数字，不含对话内容和密钥） |
| `bin\` | 状态栏接收器 `statusline-sink.exe` |
| `agy-workspace\` | 给 agy 用的空文件夹 |
| `tmp\` | 读反重力额度时的临时文件，用完自动删除 |
| 其他文件夹（`Cache`、`GPUCache` 等） | 界面用的浏览器内核的缓存 |

因为数据跟着程序文件夹走，**把 TokDeck 复制到两个不同的文件夹，就是两份互不影响的 TokDeck**，可以同时运行、各自设置。

### 清空本地数据

在 TokDeck 的"设置 → 本地数据"里点 **"清空本地数据"**。确认后，TokDeck 会：

1. 如果启用过 Claude Code 命令行状态栏同步或信任过 TokDeck 的专用空文件夹：停用并从 `~/.claude.json` 删掉专用文件夹的信任记录，恢复原设置；
2. 如果信任过 TokDeck 的 agy 专用文件夹：把它从 agy 的信任列表里删掉，其他条目不动；
3. 关闭开机自动启动（如果开启过）；
4. 删除 `data` 文件夹里的全部内容；
5. 自动重启，回到第一次打开时的样子。

Claude Code、Codex、Antigravity 本身的数据和登录状态都不会被动。

### 会修改其他软件设置的地方

TokDeck 只在你点了对应按钮后，才会修改这两处，并且"清空本地数据"时会自动撤销：

- **Claude Code 的状态栏设置**：你点"启用限额同步"后，TokDeck 会修改你选的 Claude Code 数据文件夹里的 `settings.json`。修改前会把原文件备份成 `settings.json.tokdeck-backup`；你原来的状态栏命令会被记下来并照常运行；点"停用限额同步"就恢复原样。
- **agy 的信任列表**：你点"信任这个文件夹"后，agy 会在它自己的设置（`C:\Users\你的用户名\.gemini\antigravity-cli\settings.json`）里记住"信任 TokDeck 的 agy-workspace 文件夹"。

另外，开启"开机自动启动"会在 Windows 的启动项里添加 TokDeck。

### 调试模式

设置环境变量 `TOKDECK_DEBUG_DIR` 后启动，TokDeck 会把当前状态（包括账户邮箱等显示在界面上的内容）、窗口截图和请求记录写到你指定的文件夹，方便排查问题。只有你主动设置了这个变量才会开启，提交 issue 前请先检查里面有没有你不想公开的信息。

---

## 常见问题

**设置页显示"没找到"**
这个服务装在了不常见的位置，或者还没装。点"浏览…"选择它的位置（每个服务通常在哪里，见上文"你需要准备什么"）；用不到就取消勾选。

**某个服务的卡片显示"需要设置"**
之前选的位置找不到了（比如重装、换了位置）。点"去设置"，重新选择位置，或者点"在这台电脑上重新查找"。

**Claude Code 卡片没有限额**
限额同步只支持命令行版 Claude Code，桌面 app 不支持。

**Codex 显示"显示的是日志里最近一次记录的限额"**
没有设置 `codex.exe`，或者 Codex 还没登录。在 Codex 的设置里选择 `codex.exe`（或点"重新查找"），并确认 Codex 已登录。刚开机时 Codex 启动较慢，等下一次刷新通常就好了。

**Antigravity 显示"agy 还没有登录"**
打开终端运行 `agy`，按提示用 Google 账号登录，然后回到 TokDeck 点"刷新"。

**Antigravity 显示"等了 45 秒…没有推送额度数据"**
通常是网络慢或 agy 正在重新登录，点"刷新"再试一次。

**中转站显示的金额和网站上不一样**
有些站点显示的是"点数"而不是美元，TokDeck 显示的单位以站点的接口为准。

**安装时 Windows 提示"未知发布者"**
安装包没有数字签名（签名证书需要付费购买），不代表程序有问题。你可以对照源代码自己打包。

---

## 开发

需要 Node.js 20 或更新。在 PowerShell 里请用 `npm.cmd` 而不是 `npm`（Windows 默认禁止 PowerShell 运行 `npm.ps1` 脚本）。

| 命令 | 作用 |
|---|---|
| `npm.cmd install` | 安装依赖 |
| `npm.cmd run build:sink` | 编译状态栏接收器（用 Windows 自带的 C# 编译器，不需要装 Visual Studio） |
| `npm.cmd run dev` | 开发模式，改界面代码会自动刷新。主窗口按 F12 打开开发者工具 |
| `npm.cmd run typecheck` | 类型检查 |
| `npm.cmd run build` | 构建 |
| `npm.cmd run dist` | 打包安装包，输出到 `release\` |
| `npm.cmd run icons` | 重新生成图标 |

开发模式下，数据放在项目根目录的 `data\` 里（已在 `.gitignore` 中排除）。

项目结构：

```
src/
├── shared/      主进程和界面共用的数据格式（types.ts）
├── main/        后台：调度中心、数据位置、设置存储、窗口和托盘
│   ├── core/    内核：网络请求、启动命令行工具、扫描日志、状态栏接收器
│   └── plugins/ 插件，每个服务一个文件
├── preload/     界面和后台之间的安全桥
└── renderer/    界面（React），包括首次设置向导
helper/          状态栏接收器（C#）
```

**添加一个新服务**：在 `src/main/plugins/` 里新建一个文件，参照 `deepseek.ts` 的写法，用 `definePlugin` 声明名称、需要填写的字段（文字、密钥、文件或文件夹）、能访问的域名，并实现 `fetch()`；然后在 `src/main/plugins/index.ts` 里加进列表。界面不用改。

---

## 安全设计

- **只读**：不发起对话，不消耗额度。
- **中国 IP 自动停刷**：默认每次打开和刷新前检测出口国家代码，检测到中国大陆 IP（`CN`）或网络异常时自动停止刷新并暂停定时刷新，保护海外账号安全。
- **不猜、不偷偷做**：程序和数据的位置由你确认；需要你同意的事（改 Claude 设置、回答 agy 的信任提问）都要你亲手点。
- **密钥加密**：Windows DPAPI 加密保存，永远不发回界面。
- **插件白名单**：插件必须声明能访问的域名和能启动的程序，内核会拦下声明之外的请求。
- **插件全部内置**：不在运行时加载外来代码。新插件通过 Pull Request 提交，审核后随新版本发布。
- **界面隔离**：界面运行在沙箱里，只能通过预加载脚本暴露的固定接口和后台通信。
- **能一键撤销**："清空本地数据"会撤销 TokDeck 对其他软件做过的全部修改。

---

## 路线图

- [x] v0.1：主面板、三个订阅、DeepSeek / OpenRouter / 中转站、悬浮条、托盘、首次设置向导、清空本地数据
- [ ] v0.2：限额快用完时弹通知、历史趋势、悬浮条"贴在桌面"模式
- [ ] v0.3：Anthropic / OpenAI 官方 Admin API（组织用量和花费）、更多 API 服务
- [ ] 声明式"配方"插件：用一段 JSON 描述小众中转站的余额接口，不用写代码

## 声明

TokDeck 是独立的开源项目，与 Anthropic、OpenAI、Google、DeepSeek、OpenRouter 均无关联。文中提到的产品名称归各自所有者所有。

## 协议

[MIT](LICENSE)
