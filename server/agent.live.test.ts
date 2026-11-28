import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import { createAgent } from "./agent.ts";
import { createJsonAgentEventLogger, type AgentEventLog } from "./agent-event-logger.ts";
import { getModelClient, model } from "./model.ts";
import { createJsonTaskStore } from "./task-store.ts";

const runLiveTest = process.env.RUN_DEEPSEEK_LIVE === "1";

test(
  "使用真实 DeepSeek 完成 README 验收对话",
  { skip: !runLiveTest, timeout: 120_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "todo-agent-live-"));
    const logFilename = join("data", "live-test-agent-event-log.json");
    const logsBefore = await readLogs(logFilename);
    try {
      const tasks = createJsonTaskStore(join(directory, "tasks.json"));
      const client = getModelClient();
      const reply = createAgent({
        complete: (request) => client.chat.completions.create(request),
        model,
        tasks,
        eventLogger: createJsonAgentEventLogger(logFilename),
      });
      const messages: ChatMessage[] = [];

      async function send(content: string) {
        messages.push({ role: "user", content });
        const answer = await reply(messages);
        messages.push({ role: "assistant", content: answer });
        return answer;
      }

      await send("帮我记一下买牛奶");
      assert.deepEqual(
        tasks.list().map(({ title, done }) => ({ title, done })),
        [{ title: "买牛奶", done: false }],
      );

      await send("再记一条取快递");
      assert.deepEqual(
        tasks.list().map(({ title, done }) => ({ title, done })),
        [
          { title: "买牛奶", done: false },
          { title: "取快递", done: false },
        ],
      );

      const firstListReply = await send("我有哪些任务？");
      assert.match(firstListReply, /买牛奶/);
      assert.match(firstListReply, /取快递/);

      await send("牛奶买好了");
      assert.deepEqual(
        tasks.list().map(({ title, done }) => ({ title, done })),
        [
          { title: "买牛奶", done: true },
          { title: "取快递", done: false },
        ],
      );

      await send("取快递这条删掉吧");
      assert.deepEqual(
        tasks.list().map(({ title, done }) => ({ title, done })),
        [{ title: "买牛奶", done: true }],
      );

      const finalListReply = await send("再给我看看清单");
      assert.match(finalListReply, /买牛奶/);
      assert.doesNotMatch(finalListReply, /取快递/);

      const logsAfter = await readLogs(logFilename);
      const newLogs = logsAfter.slice(logsBefore.length);
      assert.equal(newLogs.length, 6);
      assert.equal(
        newLogs.every((event) => event.status === "completed"),
        true,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

async function readLogs(filename: string): Promise<AgentEventLog[]> {
  try {
    return JSON.parse(await readFile(filename, "utf8")) as AgentEventLog[];
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}
