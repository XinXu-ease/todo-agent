import type { z } from "zod";
import type { TaskStore } from "./task-store.ts";
import { toolArgumentSchemas } from "./tools.ts";

export interface ToolCallRequest {
  name: string;
  arguments: string;
}

interface ToolSuccess {
  ok: true;
  data: unknown;
}

interface ToolFailure {
  ok: false;
  error: string;
  details?: string[];
}

export type ToolExecutionResult = ToolSuccess | ToolFailure;

type ParsedArguments<T> = { valid: true; value: T } | { valid: false; result: ToolFailure };

function parseArguments<T>(rawArguments: string, schema: z.ZodType<T>): ParsedArguments<T> {
  let input: unknown;
  try {
    input = JSON.parse(rawArguments);
  } catch {
    return {
      valid: false,
      result: { ok: false, error: "工具参数不是有效的 JSON。" },
    };
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return {
      valid: false,
      result: {
        ok: false,
        error: "工具参数无效。",
        details: parsed.error.issues.map((issue) => {
          const path = issue.path.length > 0 ? issue.path.join(".") : "参数";
          return `${path}: ${issue.message}`;
        }),
      },
    };
  }

  return { valid: true, value: parsed.data };
}

export function createToolExecutor(tasks: TaskStore) {
  return function executeTool(call: ToolCallRequest): ToolExecutionResult {
    switch (call.name) {
      case "listTasks": {
        const input = parseArguments(call.arguments, toolArgumentSchemas.listTasks);
        if (!input.valid) return input.result;
        return { ok: true, data: { tasks: tasks.list() } };
      }

      case "createTask": {
        const input = parseArguments(call.arguments, toolArgumentSchemas.createTask);
        if (!input.valid) return input.result;
        return { ok: true, data: { task: tasks.create(input.value.title) } };
      }

      case "updateTask": {
        const input = parseArguments(call.arguments, toolArgumentSchemas.updateTask);
        if (!input.valid) return input.result;

        const { id, ...changes } = input.value;
        const task = tasks.update(id, changes);
        if (!task) return { ok: false, error: "找不到这条任务。" };
        return { ok: true, data: { task } };
      }

      case "deleteTask": {
        const input = parseArguments(call.arguments, toolArgumentSchemas.deleteTask);
        if (!input.valid) return input.result;

        if (!tasks.remove(input.value.id)) {
          return { ok: false, error: "找不到这条任务。" };
        }
        return { ok: true, data: { deletedTaskId: input.value.id } };
      }

      default:
        return { ok: false, error: `未知工具：${call.name}` };
    }
  };
}
