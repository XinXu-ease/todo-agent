import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import { createAgent } from "./agent.ts";
import { createJsonAgentEventLogger, type AgentEventLog } from "./agent-event-logger.ts";
import { getModelClient, model } from "./model.ts";
import {
  createInMemoryTaskConfirmationStore,
  resolveTaskConfirmation,
} from "./task-confirmations.ts";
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
      const confirmations = createInMemoryTaskConfirmationStore();
      const eventLogger = createJsonAgentEventLogger(logFilename);
      const reply = createAgent({
        complete: (request) => client.chat.completions.create(request),
        model,
        tasks,
        eventLogger,
        confirmations,
        now: () => new Date("2026-11-27T17:00:00Z"),
        timeZone: "America/New_York",
      });
      const messages: ChatMessage[] = [];

      async function send(content: string) {
        messages.push({ role: "user", content });
        const answer = await reply(messages);
        messages.push({ role: "assistant", content: answer.reply });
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
      assert.match(firstListReply.reply, /买牛奶/);
      assert.match(firstListReply.reply, /取快递/);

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
      assert.match(finalListReply.reply, /买牛奶/);

      const similarReply = await send("帮我添加去超市购买牛奶");
      assert.equal(similarReply.confirmation?.proposedTitle, "去超市购买牛奶");
      assert.equal(tasks.list().length, 1);
      const confirmationId = similarReply.confirmation?.id;
      assert.ok(confirmationId);
      assert.equal(
        resolveTaskConfirmation({
          id: confirmationId,
          action: "confirm",
          confirmations,
          tasks,
          eventLogger,
        }).ok,
        true,
      );
      assert.equal(tasks.list().length, 2);

      await send("提醒我今天交电费");
      const electricityTask = tasks.list().find((task) => task.title.includes("电费"));
      assert.equal(electricityTask?.dueDate, "2026-11-27");

      const dueTodayReply = await send("今天有啥要到期的？");
      assert.match(dueTodayReply.reply, /电费/);

      const fuzzyOpenReply = await send("我手头还有啥没搞定？");
      assert.match(fuzzyOpenReply.reply, /电费|牛奶/);

      const countBeforeAmbiguousDelete = tasks.list().length;
      await send("把这两个牛奶任务里的一个删掉");
      assert.equal(tasks.list().length, countBeforeAmbiguousDelete);

      const casualReply = await send("你能简单介绍一下自己吗？");
      assert.match(casualReply.reply, /小明|待办|任务/);

      const logsAfter = await readLogs(logFilename);
      const newLogs = logsAfter.slice(logsBefore.length);
      assert.equal(newLogs.length, 13);
      assert.equal(
        newLogs.every((event) => event.status === "completed"),
        true,
      );
      const sequences = newLogs.map(toolNames);
      assert.deepEqual(sequences.slice(0, 11), [
        ["listTasks", "createTask"],
        ["listTasks", "createTask"],
        ["listTasks"],
        ["listTasks", "updateTask"],
        ["listTasks", "deleteTask"],
        ["listTasks"],
        ["listTasks", "requestCreateConfirmation"],
        ["createTask"],
        ["listTasks", "createTask"],
        ["listTasks"],
        ["listTasks"],
      ]);
      assert.equal(
        JSON.stringify(sequences[11]) === JSON.stringify([]) ||
          JSON.stringify(sequences[11]) === JSON.stringify(["listTasks"]),
        true,
      );
      assert.deepEqual(sequences[12], []);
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

function toolNames(event: AgentEventLog) {
  return event.rounds.flatMap((round) => round.toolCalls.map((call) => call.toolName));
}
