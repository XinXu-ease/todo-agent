import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createInMemoryTaskConfirmationStore } from "./task-confirmations.ts";
import { createJsonTaskStore } from "./task-store.ts";
import { createToolExecutor } from "./tool-executor.ts";

async function createTestExecutor(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "todo-tool-executor-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tasks = createJsonTaskStore(join(directory, "tasks.json"));
  const confirmations = createInMemoryTaskConfirmationStore();
  return { confirmations, tasks, executeTool: createToolExecutor(tasks, confirmations) };
}

test("工具执行器可以直接创建、列出、更新和删除任务", async (t) => {
  const { tasks, executeTool } = await createTestExecutor(t);

  const created = executeTool({
    name: "createTask",
    arguments: JSON.stringify({ title: " 买牛奶 " }),
  });
  assert.equal(created.ok, true);
  const [task] = tasks.list();
  assert.deepEqual(task, { id: task.id, title: "买牛奶", done: false });

  assert.deepEqual(executeTool({ name: "listTasks", arguments: "{}" }), {
    ok: true,
    data: { tasks: [task] },
  });

  assert.deepEqual(
    executeTool({
      name: "updateTask",
      arguments: JSON.stringify({ id: task.id, done: true }),
    }),
    { ok: true, data: { task: { ...task, done: true } } },
  );

  assert.deepEqual(
    executeTool({ name: "deleteTask", arguments: JSON.stringify({ id: task.id }) }),
    { ok: true, data: { deletedTaskId: task.id } },
  );
  assert.deepEqual(tasks.list(), []);
});

test("工具执行器拒绝同名任务并可以创建相似任务确认", async (t) => {
  const { tasks, executeTool } = await createTestExecutor(t);
  const existing = tasks.create("买牛奶");

  const duplicate = executeTool({
    name: "createTask",
    arguments: JSON.stringify({ title: "买牛奶" }),
  });
  assert.equal(duplicate.ok, false);
  assert.equal(tasks.list().length, 1);

  const requested = executeTool({
    name: "requestCreateConfirmation",
    arguments: JSON.stringify({
      title: "去超市购买牛奶",
      similarTaskIds: [existing.id],
      reason: "两个任务都涉及购买牛奶。",
    }),
  });
  assert.equal(requested.ok, true);
  if (!requested.ok) assert.fail("应该成功创建确认操作。");
  assert.equal(requested.confirmation?.proposedTitle, "去超市购买牛奶");
  assert.deepEqual(requested.confirmation?.similarTasks, [existing]);
  assert.equal(tasks.list().length, 1);
});

test("工具执行器保留用户明确提供的到期日期", async (t) => {
  const { tasks, executeTool } = await createTestExecutor(t);
  assert.equal(
    executeTool({
      name: "createTask",
      arguments: JSON.stringify({ title: "交电费", dueDate: "2026-11-27" }),
    }).ok,
    true,
  );
  const task = tasks.list()[0];
  assert.equal(task?.dueDate, "2026-11-27");
  assert.equal(
    executeTool({
      name: "updateTask",
      arguments: JSON.stringify({ id: task.id, dueDate: null }),
    }).ok,
    true,
  );
  assert.equal("dueDate" in tasks.list()[0], false);
});

test("工具执行器将错误作为结果返回且不会错误修改任务", async (t) => {
  const { tasks, executeTool } = await createTestExecutor(t);

  assert.deepEqual(executeTool({ name: "unknownTool", arguments: "{}" }), {
    ok: false,
    error: "未知工具：unknownTool",
  });
  assert.deepEqual(executeTool({ name: "createTask", arguments: "not-json" }), {
    ok: false,
    error: "工具参数不是有效的 JSON。",
  });

  const invalidUpdate = executeTool({
    name: "updateTask",
    arguments: JSON.stringify({ id: "task-1" }),
  });
  assert.equal(invalidUpdate.ok, false);
  assert.deepEqual(tasks.list(), []);

  assert.deepEqual(
    executeTool({
      name: "updateTask",
      arguments: JSON.stringify({ id: "missing", done: true }),
    }),
    { ok: false, error: "找不到这条任务。" },
  );
  assert.deepEqual(
    executeTool({ name: "deleteTask", arguments: JSON.stringify({ id: "missing" }) }),
    { ok: false, error: "找不到这条任务。" },
  );
});
