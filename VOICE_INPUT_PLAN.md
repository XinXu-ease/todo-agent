# 语音输入第一版计划

## 目标

在 Electron 悬浮窗中按下全局快捷键开始录音，再次按下停止。应用把录音发送到 DeepSeek ASR，识别结果填入聊天输入框，由用户检查后手动发送给现有 Todo Agent。

默认快捷键：`CommandOrControl+Shift+Space` 开始/切换，`CommandOrControl+Shift+Enter` 只停止。

## 范围

- 使用 DeepSeek `POST /v1/tools/asr`，不改 Agent Loop、Tool Executor 或 TaskStore。
- 浏览器版保持原有文本聊天；语音入口仅暴露给 Electron。
- 录音在 renderer 内存中生成 16-bit PCM WAV，最长 60 秒，识别完成后释放，不写入磁盘或 Agent 日志。
- 识别结果只填入输入框，不自动发送，避免误识别触发任务写操作。

## 架构

```text
全局快捷键 / 麦克风按钮
        ↓ IPC
Electron 主进程打开聊天窗并通知 renderer
        ↓
Web Audio 采集单声道 PCM，编码为 WAV
        ↓
POST /api/transcriptions (audio/wav)
        ↓
Express 转发 multipart/form-data 到 DeepSeek ASR
        ↓
识别文字填入聊天输入框
        ↓
用户发送 → 既有 Agent Loop
```

## 新增模块

- `server/transcription.ts`：DeepSeek ASR 客户端、响应校验与错误映射。
- `src/voice-recorder.ts`：浏览器录音和 WAV 编码。
- `src/transcription-client.ts`：调用本地转写 API。
- `server/transcription.test.ts`：ASR 客户端测试。

## 修改模块

- `server/app.ts`：增加有 8 MiB 限制的 `POST /api/transcriptions`。
- `server/runtime.ts`：创建并注入 DeepSeek 转写服务。
- `electron/main.ts`：注册/注销全局快捷键；只允许本地页面申请麦克风权限；向聊天窗口发送语音切换事件。
- `electron/preload.ts`、`src/electron-api.d.ts`：仅暴露语音切换订阅 API。
- `src/App.tsx`、`public/style.css`：录音/识别状态和麦克风按钮。
- `server/openapi.yaml`、`GETTING_STARTED.md`：接口和使用说明。

## 状态与异常

`idle → requesting-permission → recording → transcribing → idle`。

- 再次触发开始快捷键、停止快捷键或在已聚焦聊天窗中按任意普通按键，都会停止录音。
- 60 秒后自动停止。
- 关闭或失焦聊天窗时停止并丢弃录音。
- 拒绝麦克风、无音频、网络错误、API Key 缺失、DeepSeek 限流/服务忙或空转写都会显示可读错误。
- 快捷键被别的应用占用时写入启动日志，托盘菜单仍可作为备用入口。

## 验收

1. 应用未聚焦时按快捷键可打开聊天窗并开始录音。
2. 停止后中文语音被填入输入框而不会自动发送。
3. 用户发送文字后，既有 Agent 能照常调用任务工具。
4. 点击窗口外会停止并丢弃录音。
5. 真实 API 不记录原始音频或 API Key。
