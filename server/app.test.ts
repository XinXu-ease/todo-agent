import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import { createApp } from "./app.ts";
import {
  createInMemoryTaskConfirmationStore,
  resolveTaskConfirmation,
} from "./task-confirmations.ts";
import { createJsonTaskStore } from "./task-store.ts";

async function startTestApp(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "tasks.json");
  const conversations: ChatMessage[][] = [];
  const tasks = createJsonTaskStore(filename);
  const confirmations = createInMemoryTaskConfirmationStore();
  const app = createApp({
    tasks,
    resolveConfirmation: (id, action) =>
      resolveTaskConfirmation({ id, action, confirmations, tasks }),
    async reply(messages) {
      conversations.push(messages);
      return { reply: "收到" };
    },
    transcriber: {
      async transcribe(audio) {
        assert.ok(audio.byteLength > 0);
        return { text: "添加买牛奶", durationMs: 800 };
      },
    },
  });

  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.closeAllConnections();
    await server[Symbol.asyncDispose]();
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(method: string, path: string, body?: unknown) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
    };
  }

  return { request, conversations, confirmations, filename, tasks, baseUrl };
}

test("语音转写 API 将 WAV 音频交给转写服务", async (t) => {
  const { baseUrl } = await startTestApp(t);
  const response = await fetch(`${baseUrl}/api/transcriptions`, {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: new Uint8Array([82, 73, 70, 70]),
  });
  assert.deepEqual(await response.json(), { text: "添加买牛奶", durationMs: 800 });
});

test("语音转写 API 拒绝空或错误格式音频", async (t) => {
  const { baseUrl } = await startTestApp(t);
  const empty = await fetch(`${baseUrl}/api/transcriptions`, {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
  });
  assert.equal(empty.status, 400);
  const unsupported = await fetch(`${baseUrl}/api/transcriptions`, {
    method: "POST",
    headers: { "Content-Type": "audio/webm" },
    body: new Uint8Array([1]),
  });
  assert.equal(unsupported.status, 400);
});

test("健康检查可以识别 Todo Agent 服务", async (t) => {
  const { request } = await startTestApp(t);
  assert.deepEqual(await request("GET", "/api/health"), {
    status: 200,
    body: { app: "todo-agent", version: 1 },
  });
});

test("任务事件流在连接和修改后发送最新列表", async (t) => {
  const { request, baseUrl } = await startTestApp(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${baseUrl}/api/tasks/events`, { signal: controller.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  assert.ok(response.body);

  const reader = response.body.getReader();
  const nextEvent = createEventReader(reader);
  assert.deepEqual(await nextEvent(), []);

  const created = await request("POST", "/api/tasks", { title: "买牛奶" });
  assert.equal(created.status, 201);
  assert.deepEqual(await nextEvent(), [created.body]);
  await reader.cancel();
});

test("任务 API 可以创建、列出、修改和删除任务", async (t) => {
  const { request } = await startTestApp(t);
  const collection = "/api/tasks";
  assert.deepEqual(await request("GET", collection), { status: 200, body: [] });

  const created = await request("POST", collection, { title: " 买牛奶 " });
  assert.equal(created.status, 201);
  const task = created.body;
  assert.equal(typeof task.id, "string");
  assert.deepEqual(task, { id: task.id, title: "买牛奶", done: false });

  const item = collection + "/" + task.id;
  const completed = await request("PATCH", item, { done: true });
  assert.deepEqual(completed, { status: 200, body: { ...task, done: true } });
  const renamed = await request("PATCH", item, { title: "买面包" });
  assert.deepEqual(renamed, { status: 200, body: { ...task, title: "买面包", done: true } });
  assert.deepEqual((await request("GET", collection)).body, [renamed.body]);

  assert.deepEqual(await request("DELETE", item), { status: 204, body: null });
  assert.deepEqual((await request("GET", collection)).body, []);
});

test("任务 API 拒绝无效输入并区分不存在的任务", async (t) => {
  const { request } = await startTestApp(t);
  assert.equal((await request("POST", "/api/tasks", { title: " " })).status, 400);
  assert.equal((await request("PATCH", "/api/tasks/missing", {})).status, 400);
  assert.equal((await request("PATCH", "/api/tasks/missing", { done: true })).status, 404);
  assert.equal((await request("DELETE", "/api/tasks/missing")).status, 404);
});

test("任务 API 可以创建、修改和清除可选到期日期", async (t) => {
  const { request } = await startTestApp(t);
  const created = await request("POST", "/api/tasks", {
    title: "交电费",
    dueDate: "2026-11-27",
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.dueDate, "2026-11-27");

  const item = `/api/tasks/${created.body.id}`;
  assert.equal(
    (await request("PATCH", item, { dueDate: "2026-11-28" })).body.dueDate,
    "2026-11-28",
  );
  const cleared = await request("PATCH", item, { dueDate: null });
  assert.equal("dueDate" in cleared.body, false);
  assert.equal(
    (await request("POST", "/api/tasks", { title: "无效", dueDate: "明天" })).status,
    400,
  );
});

test("更新已有 JSON 清单时保留其他任务和扩展字段", async (t) => {
  const { request, filename } = await startTestApp(t);
  const first = { id: "a", title: "买牛奶", done: false, priority: 1 };
  const second = { id: "b", title: "取快递", done: false };
  await writeFile(filename, JSON.stringify([first, second]));

  assert.equal((await request("PATCH", "/api/tasks/a", { done: true })).status, 200);
  assert.deepEqual(createJsonTaskStore(filename).list(), [{ ...first, done: true }, second]);
});

test("聊天 API 只将有效的完整对话传给智能体，并返回其回复", async (t) => {
  const { request, conversations } = await startTestApp(t);
  const messages = [
    { role: "user", content: "你好" },
    { role: "assistant", content: "你好！" },
    { role: "user", content: "今天有哪些待办？" },
  ];
  const valid = await request("POST", "/api/chat", { messages });
  assert.deepEqual(valid, { status: 200, body: { reply: "收到" } });

  const invalid = await request("POST", "/api/chat", { messages: messages.slice(0, 2) });
  assert.equal(invalid.status, 400);
  assert.deepEqual(conversations, [messages]);
});

test("确认 API 可以执行或取消一次性创建操作", async (t) => {
  const { request, confirmations, tasks } = await startTestApp(t);
  const existing = tasks.create("去超市买牛奶");
  const confirmed = confirmations.create({
    proposedTitle: "买牛奶",
    similarTasks: [existing],
    reason: "任务相似。",
  });

  assert.deepEqual(
    await request("POST", `/api/chat/confirmations/${confirmed.id}`, { action: "confirm" }),
    { status: 200, body: { reply: "已添加待办「买牛奶」。" } },
  );
  assert.equal(tasks.list().length, 2);
  assert.equal(
    (await request("POST", `/api/chat/confirmations/${confirmed.id}`, { action: "confirm" }))
      .status,
    404,
  );

  const cancelled = confirmations.create({
    proposedTitle: "买面包",
    similarTasks: [existing],
    reason: "任务相似。",
  });
  assert.equal(
    (await request("POST", `/api/chat/confirmations/${cancelled.id}`, { action: "cancel" })).status,
    200,
  );
  assert.equal(tasks.list().length, 2);
});

function createEventReader(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = "";

  return async function nextEvent(): Promise<unknown> {
    while (true) {
      const boundary = buffer.indexOf("\n\n");
      if (boundary >= 0) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = event
          .split("\n")
          .find((line) => line.startsWith("data: "))
          ?.slice(6);
        if (data !== undefined) return JSON.parse(data) as unknown;
      }

      const { value, done } = await reader.read();
      if (done) throw new Error("任务事件流意外结束。");
      buffer += decoder.decode(value, { stream: true });
    }
  };
}
