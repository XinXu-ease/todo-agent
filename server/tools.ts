import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { z } from "zod";

const titleSchema = z.string().trim().min(1).max(200);
const taskIdSchema = z.string().trim().min(1);

export const toolArgumentSchemas = {
  listTasks: z.strictObject({}),
  createTask: z.strictObject({ title: titleSchema }),
  updateTask: z
    .strictObject({
      id: taskIdSchema,
      title: titleSchema.optional(),
      done: z.boolean().optional(),
    })
    .refine(({ title, done }) => title !== undefined || done !== undefined, {
      message: "updateTask 至少需要提供 title 或 done 中的一项。",
    }),
  deleteTask: z.strictObject({ id: taskIdSchema }),
} as const;

export type ToolName = keyof typeof toolArgumentSchemas;

export const taskTools = [
  {
    type: "function",
    function: {
      name: "listTasks",
      description:
        "获取当前全部待办任务，包括已完成和未完成任务。需要查看清单，或在更新、删除任务前查找真实任务 ID 时使用。",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "createTask",
      description: "创建一条新的未完成待办任务。当用户明确要求记录、添加或创建任务时使用。",
      parameters: {
        type: "object",
        properties: {
          title: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            description: "待办任务标题，应只包含任务本身，例如：买牛奶。",
          },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "updateTask",
      description:
        "使用真实任务 ID 修改已有任务的标题或完成状态。调用前应先使用 listTasks 查找目标任务；至少提供 title 或 done 中的一项。",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            minLength: 1,
            description: "由 listTasks 返回的任务 ID，不要猜测或编造。",
          },
          title: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            description: "新的任务标题。仅修改标题时提供。",
          },
          done: {
            type: "boolean",
            description: "新的完成状态；true 表示已完成，false 表示未完成。",
          },
        },
        required: ["id"],
        minProperties: 2,
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "deleteTask",
      description:
        "使用真实任务 ID 删除已有任务。仅在用户明确要求删除时使用，调用前应先使用 listTasks 查找目标任务。",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            minLength: 1,
            description: "由 listTasks 返回的任务 ID，不要猜测或编造。",
          },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
] satisfies ChatCompletionTool[];
