import { z } from "zod";

const transcriptionResponseSchema = z.object({
  text: z.string(),
  duration_ms: z.number().int().nonnegative(),
});

export class TranscriptionError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "TranscriptionError";
    this.status = status;
  }
}

export interface Transcriber {
  transcribe(audio: Uint8Array): Promise<{ text: string; durationMs: number }>;
}

interface DeepSeekTranscriberOptions {
  apiKey?: string;
  fetch?: typeof globalThis.fetch;
}

export function createDeepSeekTranscriber({
  apiKey = process.env.DEEPSEEK_API_KEY,
  fetch = globalThis.fetch,
}: DeepSeekTranscriberOptions = {}): Transcriber {
  return {
    async transcribe(audio) {
      if (!apiKey) {
        throw new TranscriptionError("请在 .env 中设置 DEEPSEEK_API_KEY 后重启服务。", 503);
      }
      if (audio.byteLength === 0) throw new TranscriptionError("没有录到可识别的音频。", 400);

      const form = new FormData();
      const copy = new Uint8Array(audio).buffer;
      form.append("file", new Blob([copy], { type: "audio/wav" }), "voice.wav");

      let response: Response;
      try {
        response = await fetch("https://api.deepseek.com/v1/tools/asr", {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(70_000),
        });
      } catch {
        throw new TranscriptionError("语音识别请求超时或网络不可用，请重试。", 502);
      }

      if (!response.ok) throw new TranscriptionError(errorForStatus(response.status), 502);

      const parsed = transcriptionResponseSchema.safeParse(await response.json());
      if (!parsed.success || !parsed.data.text.trim()) {
        throw new TranscriptionError("没有识别到可用文字，请靠近麦克风后重试。", 422);
      }
      return { text: parsed.data.text.trim(), durationMs: parsed.data.duration_ms };
    },
  };
}

function errorForStatus(status: number) {
  if (status === 401 || status === 403) return "DeepSeek API Key 无效，请检查 .env 配置。";
  if (status === 402) return "DeepSeek 账户余额不足，暂时无法识别语音。";
  if (status === 413) return "录音文件过大，请缩短录音后重试。";
  if (status === 429) return "语音识别请求过于频繁，请稍后再试。";
  if (status === 503 || status === 504) return "DeepSeek 语音服务暂时不可用，请稍后重试。";
  return "语音识别失败，请稍后重试。";
}
