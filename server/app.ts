import { resolve } from "node:path";
import express, { type ErrorRequestHandler } from "express";
import {
  chatRequestSchema,
  confirmationDecisionSchema,
  type ChatMessage,
  type ChatResponse,
  type ConfirmationDecision,
} from "../shared/chat.ts";
import type { ConfirmationResolution } from "./task-confirmations.ts";
import type { TaskStore } from "./task-store.ts";
import { taskRouter } from "./tasks.ts";
import { TranscriptionError, type Transcriber } from "./transcription.ts";

interface AppDependencies {
  reply(messages: ChatMessage[]): Promise<ChatResponse>;
  resolveConfirmation?(id: string, action: ConfirmationDecision): ConfirmationResolution;
  tasks: TaskStore;
  transcriber?: Transcriber;
}

export function createApp({ reply, resolveConfirmation, tasks, transcriber }: AppDependencies) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ app: "todo-agent", version: 1 });
  });

  app.post("/api/chat", async (req, res) => {
    const input = chatRequestSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "请提供对话记录，并以用户消息结尾。" });
    }
    res.json(await reply(input.data.messages));
  });

  app.post("/api/chat/confirmations/:id", (req, res) => {
    const input = confirmationDecisionSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "请提供 confirm 或 cancel 操作。" });
    }
    if (!resolveConfirmation) {
      return res.status(503).json({ error: "确认服务暂时不可用。" });
    }

    const result = resolveConfirmation(req.params.id, input.data.action);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json(result.response);
  });

  app.post(
    "/api/transcriptions",
    express.raw({ type: ["audio/wav", "audio/x-wav"], limit: "8mb" }),
    async (req, res) => {
      if (!transcriber) return res.status(503).json({ error: "语音识别服务暂时不可用。" });
      if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
        return res.status(400).json({ error: "请上传有效的 WAV 音频。" });
      }
      try {
        const result = await transcriber.transcribe(req.body);
        res.json(result);
      } catch (error) {
        if (error instanceof TranscriptionError) {
          return res.status(error.status).json({ error: error.message });
        }
        throw error;
      }
    },
  );

  app.use("/api/tasks", taskRouter(tasks));
  app.use("/api", (_req, res) => res.status(404).json({ error: "接口不存在。" }));
  app.use(handleApiError);

  app.use(express.static(resolve("public")));
  app.get("/assets/chat.js", (_req, res) => res.sendFile(resolve("dist/chat.js")));
  return app;
}

const handleApiError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "请求需要使用有效的 JSON。" });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ error: "对话太长，请刷新后开始新的对话。" });
  }
  console.error(error);
  res.status(500).json({ error: "服务暂时无法处理请求，请稍后重试。" });
};
