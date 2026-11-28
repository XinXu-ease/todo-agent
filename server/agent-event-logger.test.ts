import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import { createAgent } from "./agent.ts";
import { createJsonAgentEventLogger, type AgentEventLog } from "./agent-event-logger.ts";
import { createJsonTaskStore } from "./task-store.ts";

type ModelResponse = Awaited<ReturnType<Parameters<typeof createAgent>[0]["complete"]>>;

test("按 Event 和调用轮次记录工具及待办状态变化", async () => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-event-log-"));
  try {
    const logFilename = join(directory, "agent-event-log.json");
    const tasks = createJsonTaskStore(join(directory, "tasks.json"));
    const task = tasks.create("买牛奶");
    const responses: ModelResponse[] = [
      {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "list-1",
                  type: "function",
                  function: { name: "listTasks", arguments: "{}" },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "update-1",
                  type: "function",
                  function: {
                    name: "updateTask",
                    arguments: JSON.stringify({ id: task.id, done: true }),
                  },
                },
              ],
            },
          },
        ],
      },
      { choices: [{ message: { content: "已完成。" } }] },
    ];
    const requests: ChatCompletionCreateParamsNonStreaming[] = [];
    const reply = createAgent({
      complete(request) {
        requests.push(request);
        const response = responses.shift();
        if (!response) throw new Error("测试没有准备足够的模型响应。");
        return Promise.resolve(response);
      },
      model: "test-model",
      tasks,
      eventLogger: createJsonAgentEventLogger(logFilename),
    });

    assert.deepEqual(await reply([{ role: "user", content: "牛奶买好了" }]), {
      reply: "已完成。",
    });
    assert.equal(requests.length, 3);

    const logs = JSON.parse(await readFile(logFilename, "utf8")) as AgentEventLog[];
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.eventNumber, 1);
    assert.equal(logs[0]?.source, "agent");
    assert.equal(logs[0]?.status, "completed");
    assert.equal(logs[0]?.rounds[0]?.round, 1);
    assert.equal(logs[0]?.rounds[0]?.toolCalls[0]?.toolName, "listTasks");
    assert.equal(logs[0]?.rounds[0]?.toolCalls[0]?.ok, true);
    assert.deepEqual(logs[0]?.rounds[0]?.toolCalls[0]?.changes, []);

    const updateCall = logs[0]?.rounds[1]?.toolCalls[0];
    assert.equal(updateCall?.toolName, "updateTask");
    assert.equal(updateCall?.ok, true);
    assert.deepEqual(updateCall?.changes, [
      {
        taskId: task.id,
        before: { ...task, done: false },
        after: { ...task, done: true },
      },
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
