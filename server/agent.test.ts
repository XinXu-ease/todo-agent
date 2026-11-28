import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import { createAgent } from "./agent.ts";
import { createJsonTaskStore } from "./task-store.ts";

type ModelResponse = Awaited<ReturnType<Parameters<typeof createAgent>[0]["complete"]>>;

async function createTestAgent(t: TestContext, responses: ModelResponse[]) {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-loop-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tasks = createJsonTaskStore(join(directory, "tasks.json"));
  const requests: ChatCompletionCreateParamsNonStreaming[] = [];
  const reply = createAgent({
    complete(request) {
      requests.push(structuredClone(request));
      const response = responses.shift();
      if (!response) throw new Error("测试没有准备足够的模型响应。");
      return Promise.resolve(response);
    },
    model: "test-model",
    tasks,
  });
  return { reply, requests, tasks };
}

test("Agent 执行工具并将结果交回模型生成最终回复", async (t) => {
  const { reply, requests, tasks } = await createTestAgent(t, [
    {
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: "create-1",
                type: "function",
                function: { name: "createTask", arguments: '{"title":"买牛奶"}' },
              },
            ],
          },
        },
      ],
    },
    { choices: [{ message: { content: "已添加待办「买牛奶」。" } }] },
  ]);

  assert.equal(
    await reply([{ role: "user", content: "帮我记一下买牛奶" }]),
    "已添加待办「买牛奶」。",
  );
  assert.equal(requests.length, 2);
  assert.deepEqual(
    tasks.list().map(({ title, done }) => ({ title, done })),
    [{ title: "买牛奶", done: false }],
  );

  const toolResult = requests[1]?.messages.at(-1);
  assert.equal(toolResult?.role, "tool");
  if (toolResult?.role !== "tool" || typeof toolResult.content !== "string") {
    assert.fail("第二轮请求缺少工具结果。");
  }
  assert.equal(JSON.parse(toolResult.content).ok, true);
});

test("Agent 可以连续查询任务再更新完成状态", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-loop-update-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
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
    { choices: [{ message: { content: "已将「买牛奶」标记为完成。" } }] },
  ];
  const requests: ChatCompletionCreateParamsNonStreaming[] = [];
  const reply = createAgent({
    complete(request) {
      requests.push(structuredClone(request));
      const response = responses.shift();
      if (!response) throw new Error("测试没有准备足够的模型响应。");
      return Promise.resolve(response);
    },
    model: "test-model",
    tasks,
  });

  assert.equal(
    await reply([{ role: "user", content: "牛奶买好了" }]),
    "已将「买牛奶」标记为完成。",
  );
  assert.equal(requests.length, 3);
  assert.equal(tasks.list()[0]?.done, true);
});

test("Agent 最多调用模型四轮", async (t) => {
  const repeatedToolCall = (index: number): ModelResponse => ({
    choices: [
      {
        message: {
          content: null,
          tool_calls: [
            {
              id: `list-${index}`,
              type: "function",
              function: { name: "listTasks", arguments: "{}" },
            },
          ],
        },
      },
    ],
  });
  const { reply, requests } = await createTestAgent(t, [1, 2, 3, 4].map(repeatedToolCall));

  assert.equal(
    await reply([{ role: "user", content: "一直查看任务" }]),
    "操作步骤过多，请换一种更明确的说法重试。",
  );
  assert.equal(requests.length, 4);
});
