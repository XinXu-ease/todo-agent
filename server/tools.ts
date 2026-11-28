import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { z } from "zod";

const titleSchema = z.string().trim().min(1).max(200);
const taskIdSchema = z.string().trim().min(1);
const dueDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const toolArgumentSchemas = {
  listTasks: z.strictObject({}),
  createTask: z.strictObject({ title: titleSchema, dueDate: dueDateSchema.optional() }),
  requestCreateConfirmation: z.strictObject({
    title: titleSchema,
    dueDate: dueDateSchema.optional(),
    similarTaskIds: z.array(taskIdSchema).min(1),
    reason: z.string().trim().min(1).max(500),
  }),
  updateTask: z
    .strictObject({
      id: taskIdSchema,
      title: titleSchema.optional(),
      done: z.boolean().optional(),
      dueDate: dueDateSchema.nullable().optional(),
    })
    .refine(
      ({ title, done, dueDate }) =>
        title !== undefined || done !== undefined || dueDate !== undefined,
      {
        message: "updateTask 至少需要提供 title、done 或 dueDate 中的一项。",
      },
    ),
  deleteTask: z.strictObject({ id: taskIdSchema }),
} as const;

export type ToolName = keyof typeof toolArgumentSchemas;

export const taskTools = [
  {
    type: "function",
    function: {
      name: "listTasks",
      description:
        "获取当前全部待办任务，包括已完成和未完成任务。创建、更新或删除任务前必须先调用，用于判断重复任务并获取真实任务 ID。",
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
      description:
        "创建一条新的未完成待办任务。仅能在此前更早一轮调用 listTasks 且确认没有相似任务后使用；如有相似任务，应改用 requestCreateConfirmation。",
      parameters: {
        type: "object",
        properties: {
          title: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            description: "待办任务标题，应只包含任务本身，例如：买牛奶。",
          },
          dueDate: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description:
              "可选到期日期，格式 YYYY-MM-DD。只有用户明确说出日期、今天、明天等时间信息时才提供。",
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
      name: "requestCreateConfirmation",
      description:
        "发现一个或多个语义相似的已有任务时，请求用户确认是否仍要创建。调用前必须先使用 listTasks，并传入真实的相似任务 ID。此工具不会创建任务。",
      parameters: {
        type: "object",
        properties: {
          title: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            description: "用户准备创建的新任务标题。",
          },
          dueDate: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description: "用户明确要求的可选到期日期，格式 YYYY-MM-DD。",
          },
          similarTaskIds: {
            type: "array",
            minItems: 1,
            items: { type: "string", minLength: 1 },
            description: "由 listTasks 返回、与新任务语义相似的已有任务 ID。",
          },
          reason: {
            type: "string",
            minLength: 1,
            maxLength: 500,
            description: "向用户解释为什么这些任务可能重复。",
          },
        },
        required: ["title", "similarTaskIds", "reason"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "updateTask",
      description:
        "使用真实任务 ID 修改已有任务的标题、完成状态或到期日期。调用前应先使用 listTasks 查找目标任务；至少提供 title、done 或 dueDate 中的一项。",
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
          dueDate: {
            type: ["string", "null"],
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description: "新的到期日期，格式 YYYY-MM-DD；使用 null 清除到期日期。",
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
