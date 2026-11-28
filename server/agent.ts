import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
} from "openai/resources/chat/completions";
import type { ChatMessage } from "../shared/chat.ts";
import { systemPrompt } from "./prompts.ts";
import type { TaskStore } from "./task-store.ts";
import { createToolExecutor } from "./tool-executor.ts";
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
}

function toModelMessage(message: ChatMessage): ChatCompletionMessageParam {
  if (message.role === "user") return { role: "user", content: message.content };
  return { role: "assistant", content: message.content };
}

export function createAgent({ complete, model, tasks }: AgentDependencies) {
  const executeTool = createToolExecutor(tasks);

  return async function reply(chatHistory: ChatMessage[]): Promise<string> {
    const messages: ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt },
      ...chatHistory.map(toModelMessage),
    ];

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
        return message.content?.trim() || "抱歉，我暂时无法生成回复。";
      }

      const functionToolCalls = toolCalls.filter(
        (toolCall): toolCall is ChatCompletionMessageFunctionToolCall =>
          toolCall.type === "function",
      );
      if (functionToolCalls.length !== toolCalls.length) {
        throw new Error("模型返回了不支持的工具类型。");
      }

      if (round === MAX_AGENT_ROUNDS - 1) {
        return "操作步骤过多，请换一种更明确的说法重试。";
      }

      messages.push({
        role: "assistant",
        content: message.content,
        tool_calls: toolCalls,
      });

      for (const toolCall of functionToolCalls) {
        const result = executeTool({
          name: toolCall.function.name,
          arguments: toolCall.function.arguments,
        });
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(result),
        });
      }
    }

    return "操作步骤过多，请换一种更明确的说法重试。";
  };
}
