import type {
  ChatMessage,
  ChatResponse,
  ConfirmationDecision,
  CreateTaskConfirmation,
} from "../shared/chat.ts";

export async function requestReply(messages: ChatMessage[]): Promise<ChatResponse> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  const body: unknown = await response.json();
  if (response.ok) {
    const parsed = parseChatResponse(body);
    if (parsed) return parsed;
  }
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
  )
    throw new Error(body.error);
  throw new Error("服务暂时不可用。");
}

export async function resolveConfirmation(
  id: string,
  action: ConfirmationDecision,
): Promise<ChatResponse> {
  const response = await fetch(`/api/chat/confirmations/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
  const body: unknown = await response.json();
  if (response.ok) {
    const parsed = parseChatResponse(body);
    if (parsed) return parsed;
  }
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
  )
    throw new Error(body.error);
  throw new Error("服务暂时不可用。");
}

function parseChatResponse(body: unknown): ChatResponse | undefined {
  if (typeof body !== "object" || body === null || !("reply" in body)) return undefined;
  if (typeof body.reply !== "string") return undefined;
  if (!("confirmation" in body) || body.confirmation === undefined) return { reply: body.reply };
  if (!isCreateTaskConfirmation(body.confirmation)) return undefined;
  return { reply: body.reply, confirmation: body.confirmation };
}

function isCreateTaskConfirmation(value: unknown): value is CreateTaskConfirmation {
  if (typeof value !== "object" || value === null) return false;
  if (!("id" in value) || typeof value.id !== "string") return false;
  if (!("proposedTitle" in value) || typeof value.proposedTitle !== "string") return false;
  if (!("reason" in value) || typeof value.reason !== "string") return false;
  if (
    "proposedDueDate" in value &&
    value.proposedDueDate !== undefined &&
    typeof value.proposedDueDate !== "string"
  )
    return false;
  if (!("similarTasks" in value) || !Array.isArray(value.similarTasks)) return false;
  return value.similarTasks.every(
    (task) =>
      typeof task === "object" &&
      task !== null &&
      "id" in task &&
      typeof task.id === "string" &&
      "title" in task &&
      typeof task.title === "string" &&
      "done" in task &&
      typeof task.done === "boolean" &&
      (!("dueDate" in task) || task.dueDate === undefined || typeof task.dueDate === "string"),
  );
}
