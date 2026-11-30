# 本地开发指南

## 环境要求

- Node.js 24.12 或更高版本（含 npm）
- DeepSeek API Key

当前服务在启动时会创建 DeepSeek 客户端，因此运行前必须配置 `DEEPSEEK_API_KEY`。

## 安装与启动

```sh
git clone https://github.com/XinXu-ease/todo-agent.git
cd todo-agent
npm ci
cp .env.example .env
```

打开 `.env` 并填写：

```dotenv
DEEPSEEK_API_KEY=你的API-Key
DEEPSEEK_MODEL=deepseek-flash
```

如需让“今天”“明天”等日期表达使用指定时区，还可以增加一个 IANA 时区：

```dotenv
APP_TIME_ZONE=America/New_York
```

然后启动开发服务：

```sh
npm run dev
```

浏览器打开 <http://127.0.0.1:3000>：

```sh
PORT=3001 npm run dev
```

前后端共用同一个地址。服务端代码变更后会自动重启；修改前端 TSX 或 CSS 后，需要运行 `npm run build` 并刷新页面。

## Electron 悬浮窗

启动桌面悬浮版本：

```sh
npm run electron:dev
```

Electron 会优先连接 `127.0.0.1:3000` 上已经运行的 Todo Agent；如果没有现有服务，它会在应用进程内启动同一个 Express、Agent 和 TaskStore。Electron 运行期间仍可在浏览器打开 <http://127.0.0.1:3000>，两端会实时显示同一份任务数据。

悬浮图标使用网页现有 Logo，并提供以下操作：

- 无面板时左键单击：打开聊天窗口。
- 无面板时右键单击：打开任务列表。
- 任一面板显示时再次左键或右键单击：收起全部。
- 点击聊天窗口或任务列表之外的区域：自动收起当前面板。
- 拖动：移动悬浮图标并记住位置，拖动不会触发打开操作。
- 系统托盘：打开聊天、打开任务、隐藏全部或退出。

当前 Electron 版本用于本地开发运行，尚未制作安装包或配置代码签名。

### 语音输入

Electron 运行时，可按 `Command + Shift + Space`（Windows/Linux 为 `Ctrl + Shift + Space`）开始语音输入；再次按下即可停止。也可按 `Command/Ctrl + Shift + Enter` 仅停止录音。聊天窗已聚焦时，录音期间按任意普通按键也会停止录音，且该按键不会写入输入框。也可以点击聊天输入框旁的圆点按钮。识别文字会填入输入框，确认无误后再发送。

第一次使用时 macOS 会请求麦克风权限。若曾拒绝，请到“系统设置 → 隐私与安全性 → 麦克风”重新允许终端或 Electron，再重启应用。语音录音最长 60 秒，音频只在内存中发送至 DeepSeek ASR，不保存到本地任务数据或日志中。

## 使用方式

可以通过中文对话创建、查看、修改和删除任务，例如：

```text
帮我记一下明天交电费
我还有哪些任务没完成？
电费交好了
把取快递删掉
```

创建任务前，Agent 会先读取最新任务列表。发现语义相似的任务时，对话中会出现二次确认卡片，用户可以选择取消或仍然添加。

右侧 Task List 会显示任务标题、完成状态和可选截止日期。点击完成框会调用任务 API 更新后端 TaskStore，并持久化到本地 JSON 文件。窄屏下 Task List 会移动到聊天区域上方。

## 数据与日志

运行时文件均位于 `data/`，并已被 Git 忽略：

| 文件                                  | 用途                                           |
| ------------------------------------- | ---------------------------------------------- |
| `data/tasks.json`                     | 正常运行时的持久化任务列表                     |
| `data/agent-event-log.json`           | 网页对话产生的 Agent Event 和 Tool Call 日志   |
| `data/live-test-agent-event-log.json` | 真实 DeepSeek Live Test 产生的独立调用链路日志 |

浏览器刷新后聊天记录会清空，但 `data/tasks.json` 中的任务会保留。相似任务确认暂存在服务端内存中，服务重启后会失效。

## 代码入口

| 文件                                                         | 用途                                            |
| ------------------------------------------------------------ | ----------------------------------------------- |
| [src/App.tsx](src/App.tsx)                                   | 管理聊天状态、任务列表状态和前端操作            |
| [src/TaskList.tsx](src/TaskList.tsx)                         | 展示可交互的 Task List                          |
| [src/task-client.ts](src/task-client.ts)                     | 调用任务 API 并校验前端收到的数据               |
| [server/index.ts](server/index.ts)                           | 组装 Agent、TaskStore、日志和确认服务并启动应用 |
| [server/agent.ts](server/agent.ts)                           | 最多四轮的 Agent Loop，返回回复和可选确认数据   |
| [server/tools.ts](server/tools.ts)                           | Tool Schema 和 Tool 参数校验                    |
| [server/tool-executor.ts](server/tool-executor.ts)           | 将 Tool Call 映射为 TaskStore 操作              |
| [server/prompts.ts](server/prompts.ts)                       | System Prompt、工具选择规则和日期规则           |
| [server/task-confirmations.ts](server/task-confirmations.ts) | 相似任务的一次性确认状态与执行逻辑              |
| [server/agent-event-logger.ts](server/agent-event-logger.ts) | 记录调用轮次、工具结果和任务变更                |
| [server/tasks.ts](server/tasks.ts)                           | 任务 HTTP API 的输入校验和响应                  |
| [server/task-store.ts](server/task-store.ts)                 | 读写本地 JSON 任务清单                          |
| [server/openapi.yaml](server/openapi.yaml)                   | 任务 API 的完整请求和响应定义                   |
| [electron/main.ts](electron/main.ts)                         | Electron 窗口、手势、定位、托盘和服务生命周期   |
| [electron/preload.ts](electron/preload.ts)                   | 向隔离 renderer 暴露最小化桌面 IPC              |

任务 HTTP API 和 Agent Tool Executor 共用同一个 TaskStore，不会在同一个 Node.js 进程内重复发送内部 HTTP 请求。

## 手动验证接口

启动服务后，可以在另一个终端发送聊天消息：

```sh
curl -sS http://127.0.0.1:3000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"你好，请介绍一下自己"}]}'
```

回复由当前 DeepSeek 模型生成，因此具体文字可能不同。后续请求需要在 `messages` 中依次传入之前的用户消息和 Agent 回复，再追加最新用户消息。

也可以绕过 Agent，直接创建并读取任务：

```sh
curl -sS http://127.0.0.1:3000/api/tasks \
  -H 'Content-Type: application/json' \
  -d '{"title":"交电费","dueDate":"2026-11-28"}'

curl -sS http://127.0.0.1:3000/api/tasks
```

任务 API 的其他请求见 [OpenAPI 说明](server/openapi.yaml)。

## 本地检查

以下检查不会请求真实模型，也不会产生 DeepSeek 费用：

```sh
npm test
npm run typecheck
npm run lint
npm run build
```

`npm test` 使用独立的临时任务目录；真实 DeepSeek 测试默认跳过。

## Live Test

运行下面的命令会调用真实 DeepSeek，并产生少量 API 费用：

```sh
npm run test:live
```

Live Test 位于 [server/agent.live.test.ts](server/agent.live.test.ts)，覆盖 README 中的六条验收对话，以及相似任务确认、截止日期、模糊查询、歧义删除和普通聊天等场景。任务数据写入系统临时目录，不会修改正式的 `data/tasks.json`；调用链路追加到 `data/live-test-agent-event-log.json`。

## 运行构建版本

```sh
npm run build
npm start
```

然后打开 <http://127.0.0.1:3000>。
