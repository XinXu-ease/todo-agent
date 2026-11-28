import assert from "node:assert/strict";
import test from "node:test";
import { clampWindow, panelAfterAction, positionPanel } from "./window-logic.ts";

test("悬浮图标左右键按当前面板状态切换", () => {
  assert.equal(panelAfterAction(null, "primary"), "chat");
  assert.equal(panelAfterAction(null, "secondary"), "tasks");
  assert.equal(panelAfterAction("chat", "primary"), null);
  assert.equal(panelAfterAction("tasks", "secondary"), null);
});

test("窗口坐标始终限制在当前屏幕工作区", () => {
  const workArea = { x: 100, y: 50, width: 1000, height: 700 };
  assert.deepEqual(clampWindow({ x: -500, y: 900, width: 300, height: 200 }, workArea), {
    x: 100,
    y: 550,
    width: 300,
    height: 200,
  });
});

test("面板优先显示在图标旁且不会超出屏幕", () => {
  const workArea = { x: 0, y: 0, width: 1200, height: 800 };
  assert.deepEqual(
    positionPanel({ x: 30, y: 360, width: 72, height: 72 }, { width: 420, height: 560 }, workArea),
    { x: 114, y: 116, width: 420, height: 560 },
  );
  assert.deepEqual(
    positionPanel(
      { x: 1100, y: 700, width: 72, height: 72 },
      { width: 420, height: 560 },
      workArea,
    ),
    { x: 668, y: 240, width: 420, height: 560 },
  );
});
