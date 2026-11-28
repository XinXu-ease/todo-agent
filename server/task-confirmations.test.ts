import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createJsonAgentEventLogger, type AgentEventLog } from "./agent-event-logger.ts";
import {
  createInMemoryTaskConfirmationStore,
  resolveTaskConfirmation,
} from "./task-confirmations.ts";
import { createJsonTaskStore } from "./task-store.ts";

test("确认相似任务后只创建一次并记录 UI Event", async () => {
  const directory = await mkdtemp(join(tmpdir(), "todo-confirmation-"));
  try {
    const tasks = createJsonTaskStore(join(directory, "tasks.json"));
    const existing = tasks.create("去超市买牛奶");
    const confirmations = createInMemoryTaskConfirmationStore();
    const pending = confirmations.create({
      proposedTitle: "买牛奶",
      proposedDueDate: "2026-11-27",
      similarTasks: [existing],
      reason: "两个任务都涉及购买牛奶。",
    });
    const logFilename = join(directory, "events.json");
    const eventLogger = createJsonAgentEventLogger(logFilename);

    const resolved = resolveTaskConfirmation({
      id: pending.id,
      action: "confirm",
      confirmations,
      tasks,
      eventLogger,
    });
    assert.deepEqual(resolved, { ok: true, response: { reply: "已添加待办「买牛奶」。" } });
    assert.deepEqual(
      tasks.list().map(({ title, done }) => ({ title, done })),
      [
        { title: "去超市买牛奶", done: false },
        { title: "买牛奶", done: false },
      ],
    );
    assert.equal(tasks.list()[1]?.dueDate, "2026-11-27");

    const repeated = resolveTaskConfirmation({
      id: pending.id,
      action: "confirm",
      confirmations,
      tasks,
      eventLogger,
    });
    assert.deepEqual(repeated, {
      ok: false,
      status: 404,
      error: "这个确认操作不存在或已经处理。",
    });
    assert.equal(tasks.list().length, 2);

    const logs = JSON.parse(await readFile(logFilename, "utf8")) as AgentEventLog[];
    assert.equal(logs[0]?.source, "ui_confirmation");
    assert.equal(logs[0]?.rounds[0]?.toolCalls[0]?.toolName, "createTask");
    assert.equal(logs[0]?.rounds[0]?.toolCalls[0]?.changes.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("取消或过期确认不会创建任务", async () => {
  let now = 1_000;
  const confirmations = createInMemoryTaskConfirmationStore({ ttlMs: 100, now: () => now });
  const directory = await mkdtemp(join(tmpdir(), "todo-confirmation-state-"));
  try {
    const tasks = createJsonTaskStore(join(directory, "tasks.json"));
    const existing = tasks.create("去超市买牛奶");

    const cancelled = confirmations.create({
      proposedTitle: "买牛奶",
      similarTasks: [existing],
      reason: "任务相似。",
    });
    assert.deepEqual(
      resolveTaskConfirmation({
        id: cancelled.id,
        action: "cancel",
        confirmations,
        tasks,
      }),
      { ok: true, response: { reply: "已取消添加「买牛奶」。" } },
    );
    assert.equal(tasks.list().length, 1);

    const expired = confirmations.create({
      proposedTitle: "买面包",
      similarTasks: [existing],
      reason: "任务相似。",
    });
    now += 101;
    assert.deepEqual(
      resolveTaskConfirmation({
        id: expired.id,
        action: "confirm",
        confirmations,
        tasks,
      }),
      { ok: false, status: 410, error: "这个确认操作已经过期，请重新发送任务。" },
    );
    assert.equal(tasks.list().length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
