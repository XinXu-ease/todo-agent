import assert from "node:assert/strict";
import { test } from "node:test";
import { taskTools, toolArgumentSchemas } from "./tools.ts";

test("定义四个任务工具且名称唯一", () => {
  assert.deepEqual(
    taskTools.map((tool) => tool.function.name),
    ["listTasks", "createTask", "updateTask", "deleteTask"],
  );
});

test("工具参数校验拒绝无效输入", () => {
  assert.deepEqual(toolArgumentSchemas.createTask.parse({ title: " 买牛奶 " }), {
    title: "买牛奶",
  });
  assert.equal(toolArgumentSchemas.createTask.safeParse({ title: " " }).success, false);
  assert.equal(toolArgumentSchemas.updateTask.safeParse({ id: "task-1" }).success, false);
  assert.equal(
    toolArgumentSchemas.updateTask.safeParse({ id: "task-1", done: true }).success,
    true,
  );
  assert.equal(
    toolArgumentSchemas.deleteTask.safeParse({ id: "task-1", force: true }).success,
    false,
  );
});
