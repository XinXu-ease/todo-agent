import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
} from "openai/resources/chat/completions";
import type { ChatMessage } from "../shared/chat.ts";
import type { ChatResponse, CreateTaskConfirmation } from "../shared/chat.ts";
import type {
  AgentEventLogger,
  AgentEventStatus,
  TodoTaskChange,
  TodoTaskSnapshot,
  ToolCallLog,
} from "./agent-event-logger.ts";
import { createSystemPrompt } from "./prompts.ts";
import type { TaskStore } from "./task-store.ts";
import type { TaskConfirmationStore } from "./task-confirmations.ts";
import { createToolExecutor, type ToolExecutionResult } from "./tool-executor.ts";
import { taskTools } from "./tools.ts";

export type { ChatMessage } from "../shared/chat.ts";

const MAX_AGENT_ROUNDS = 4;

interface ModelResponse {
  choices: Array<{
    message: {
      content: string | null;
      tool_calls?: ChatCompletionMessageToolCall[];
    };
  }>;
}

interface AgentDependencies {
  complete(request: ChatCompletionCreateParamsNonStreaming): PromiseLike<ModelResponse>;
  model: string;
  tasks: TaskStore;
  eventLogger?: AgentEventLogger;
  confirmations?: TaskConfirmationStore;
  now?: () => Date;
  timeZone?: string;
}

function toModelMessage(message: ChatMessage): ChatCompletionMessageParam {
  if (message.role === "user") return { role: "user", content: message.content };
  return { role: "assistant", content: message.content };
}

function parseArgumentsForLog(argumentsJson: string): unknown {
  try {
    return JSON.parse(argumentsJson);
  } catch {
    return argumentsJson;
  }
}

function findTaskChanges(before: TodoTaskSnapshot[], after: TodoTaskSnapshot[]): TodoTaskChange[] {
  const beforeById = new Map(before.map((task) => [task.id, task]));
  const afterById = new Map(after.map((task) => [task.id, task]));
  const taskIds = new Set([...beforeById.keys(), ...afterById.keys()]);

  return [...taskIds].flatMap((taskId) => {
    const previous = beforeById.get(taskId) ?? null;
    const current = afterById.get(taskId) ?? null;
    if (JSON.stringify(previous) === JSON.stringify(current)) return [];
    return [{ taskId, before: previous, after: current }];
  });
}

function safelyLog(action: () => void) {
  try {
    action();
  } catch (error) {
    console.error("记录 Agent Event 日志失败：", error);
  }
}

const toolsRequiringPriorList = new Set([
  "createTask",
  "requestCreateConfirmation",
  "updateTask",
  "deleteTask",
]);

export function createAgent({
  complete,
  model,
  tasks,
  eventLogger,
  confirmations,
  now = () => new Date(),
  timeZone = process.env.APP_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
}: AgentDependencies) {
  const executeTool = createToolExecutor(tasks, confirmations);

  return async function reply(chatHistory: ChatMessage[]): Promise<ChatResponse> {
    let eventNumber: number | undefined;
    if (eventLogger) safelyLog(() => (eventNumber = eventLogger.startEvent()));

    function finishEvent(status: Exclude<AgentEventStatus, "running">) {
      if (eventLogger && eventNumber !== undefined) {
        const currentEventNumber = eventNumber;
        safelyLog(() => eventLogger.finishEvent(currentEventNumber, status));
      }
    }

    const messages: ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: createSystemPrompt({ today: dateInTimeZone(now(), timeZone), timeZone }),
      },
      ...chatHistory.map(toModelMessage),
    ];
    let hasListedTasks = false;
    let pendingConfirmation: CreateTaskConfirmation | undefined;

    try {
      for (let round = 0; round < MAX_AGENT_ROUNDS; round += 1) {
        const completion = await complete({
          model,
          messages,
          tools: taskTools,
          tool_choice: "auto",
        });
        const message = completion.choices[0]?.message;
        if (!message) throw new Error("模型没有返回消息。");

        const toolCalls = message.tool_calls ?? [];
        if (toolCalls.length === 0) {
          finishEvent("completed");
          return {
            reply: message.content?.trim() || "抱歉，我暂时无法生成回复。",
            ...(pendingConfirmation && { confirmation: pendingConfirmation }),
          };
        }

        const functionToolCalls = toolCalls.filter(
          (toolCall): toolCall is ChatCompletionMessageFunctionToolCall =>
            toolCall.type === "function",
        );
        if (functionToolCalls.length !== toolCalls.length) {
          throw new Error("模型返回了不支持的工具类型。");
        }

        if (round === MAX_AGENT_ROUNDS - 1) {
          finishEvent("round_limit");
          return { reply: "操作步骤过多，请换一种更明确的说法重试。" };
        }

        messages.push({
          role: "assistant",
          content: message.content,
          tool_calls: toolCalls,
        });

        const toolCallLogs: ToolCallLog[] = [];
        let listedThisRound = false;
        for (const toolCall of functionToolCalls) {
          const before = structuredClone(tasks.list());
          const result: ToolExecutionResult =
            toolsRequiringPriorList.has(toolCall.function.name) && !hasListedTasks
              ? {
                  ok: false,
                  error: "执行此操作前必须在更早一轮调用 listTasks。",
                }
              : executeTool({
                  name: toolCall.function.name,
                  arguments: toolCall.function.arguments,
                });
          const after = structuredClone(tasks.list());

          if (toolCall.function.name === "listTasks" && result.ok) listedThisRound = true;
          if (result.ok && result.confirmation) pendingConfirmation = result.confirmation;

          toolCallLogs.push({
            toolCallId: toolCall.id,
            toolName: toolCall.function.name,
            arguments: parseArgumentsForLog(toolCall.function.arguments),
            ok: result.ok,
            ...(!result.ok && { error: result.error }),
            changes: findTaskChanges(before, after),
          });
          messages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: JSON.stringify(result),
          });
        }
        if (listedThisRound) hasListedTasks = true;

        if (eventLogger && eventNumber !== undefined) {
          const currentEventNumber = eventNumber;
          safelyLog(() =>
            eventLogger.recordRound(currentEventNumber, {
              round: round + 1,
              toolCalls: toolCallLogs,
            }),
          );
        }
      }

      finishEvent("round_limit");
      return { reply: "操作步骤过多，请换一种更明确的说法重试。" };
    } catch (error) {
      finishEvent("failed");
      throw error;
    }
  };
}

function dateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: "year" | "month" | "day") => parts.find((part) => part.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}
