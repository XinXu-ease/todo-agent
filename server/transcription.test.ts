import assert from "node:assert/strict";
import test from "node:test";
import { createDeepSeekTranscriber, TranscriptionError } from "./transcription.ts";

test("DeepSeek 转写服务返回整理后的文字", async () => {
  const transcriber = createDeepSeekTranscriber({
    apiKey: "test-key",
    fetch: async () =>
      new Response(JSON.stringify({ text: "  添加买牛奶  ", duration_ms: 1200 }), { status: 200 }),
  });
  assert.deepEqual(await transcriber.transcribe(new Uint8Array([1, 2])), {
    text: "添加买牛奶",
    durationMs: 1200,
  });
});

test("DeepSeek 转写服务拒绝空音频和缺少 Key", async () => {
  const empty = createDeepSeekTranscriber({ apiKey: "test-key" });
  await assert.rejects(empty.transcribe(new Uint8Array()), (error: unknown) => {
    return error instanceof TranscriptionError && error.status === 400;
  });

  const withoutKey = createDeepSeekTranscriber({ apiKey: undefined });
  await assert.rejects(withoutKey.transcribe(new Uint8Array([1])), (error: unknown) => {
    return error instanceof TranscriptionError && error.status === 503;
  });
});

test("DeepSeek 转写服务映射服务端错误", async () => {
  const transcriber = createDeepSeekTranscriber({
    apiKey: "test-key",
    fetch: async () => new Response("busy", { status: 503 }),
  });
  await assert.rejects(transcriber.transcribe(new Uint8Array([1])), (error: unknown) => {
    return error instanceof TranscriptionError && error.message.includes("暂时不可用");
  });
});
