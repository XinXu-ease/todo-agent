import { randomUUID } from "node:crypto";
import type { ChatResponse, ConfirmationDecision, CreateTaskConfirmation } from "../shared/chat.ts";
import type { AgentEventLogger, TodoTaskChange, TodoTaskSnapshot } from "./agent-event-logger.ts";
import type { TaskStore } from "./task-store.ts";

interface PendingConfirmation extends CreateTaskConfirmation {
  expiresAt: number;
}

interface CreateConfirmationInput {
  proposedTitle: string;
  proposedDueDate?: string;
  similarTasks: CreateTaskConfirmation["similarTasks"];
  reason: string;
}

export interface TaskConfirmationStore {
  create(input: CreateConfirmationInput): CreateTaskConfirmation;
  consume(
    id: string,
  ):
    | { status: "found"; confirmation: CreateTaskConfirmation }
    | { status: "missing" }
    | { status: "expired" };
}

export function createInMemoryTaskConfirmationStore({
  ttlMs = 10 * 60 * 1000,
  now = Date.now,
}: {
  ttlMs?: number;
  now?: () => number;
} = {}): TaskConfirmationStore {
  const pending = new Map<string, PendingConfirmation>();

  return {
    create(input) {
      for (const [id, confirmation] of pending) {
        if (confirmation.expiresAt <= now()) pending.delete(id);
      }
      const confirmation: PendingConfirmation = {
        id: randomUUID(),
        ...input,
        expiresAt: now() + ttlMs,
      };
      pending.set(confirmation.id, confirmation);
      const { expiresAt: _expiresAt, ...publicConfirmation } = confirmation;
      return publicConfirmation;
    },

    consume(id) {
      const confirmation = pending.get(id);
      if (!confirmation) return { status: "missing" };
      pending.delete(id);
      if (confirmation.expiresAt <= now()) return { status: "expired" };

      const { expiresAt: _expiresAt, ...publicConfirmation } = confirmation;
      return { status: "found", confirmation: publicConfirmation };
    },
  };
}

export type ConfirmationResolution =
  | { ok: true; response: ChatResponse }
  | { ok: false; status: number; error: string };

interface ResolveConfirmationDependencies {
  id: string;
  action: ConfirmationDecision;
  confirmations: TaskConfirmationStore;
  tasks: TaskStore;
  eventLogger?: AgentEventLogger;
}

export function resolveTaskConfirmation({
  id,
  action,
  confirmations,
  tasks,
  eventLogger,
}: ResolveConfirmationDependencies): ConfirmationResolution {
  const consumed = confirmations.consume(id);
  if (consumed.status === "missing") {
    return { ok: false, status: 404, error: "这个确认操作不存在或已经处理。" };
  }
  if (consumed.status === "expired") {
    return { ok: false, status: 410, error: "这个确认操作已经过期，请重新发送任务。" };
  }

  const eventNumber = safelyStartEvent(eventLogger);
  const before = structuredClone(tasks.list());
  let response: ChatResponse;
  let toolName: string;

  if (action === "confirm") {
    tasks.create(consumed.confirmation.proposedTitle, consumed.confirmation.proposedDueDate);
    toolName = "createTask";
    response = { reply: `已添加待办「${consumed.confirmation.proposedTitle}」。` };
  } else {
    toolName = "cancelCreateTask";
    response = { reply: `已取消添加「${consumed.confirmation.proposedTitle}」。` };
  }

  const after = structuredClone(tasks.list());
  safelyRecordConfirmationEvent({
    eventLogger,
    eventNumber,
    toolName,
    arguments: {
      confirmationId: id,
      title: consumed.confirmation.proposedTitle,
      dueDate: consumed.confirmation.proposedDueDate,
    },
    changes: findTaskChanges(before, after),
  });
  return { ok: true, response };
}

function findTaskChanges(before: TodoTaskSnapshot[], after: TodoTaskSnapshot[]): TodoTaskChange[] {
  const beforeById = new Map(before.map((task) => [task.id, task]));
  const afterById = new Map(after.map((task) => [task.id, task]));
  return [...new Set([...beforeById.keys(), ...afterById.keys()])].flatMap((taskId) => {
    const previous = beforeById.get(taskId) ?? null;
    const current = afterById.get(taskId) ?? null;
    return JSON.stringify(previous) === JSON.stringify(current)
      ? []
      : [{ taskId, before: previous, after: current }];
  });
}

function safelyStartEvent(eventLogger?: AgentEventLogger): number | undefined {
  if (!eventLogger) return undefined;
  try {
    return eventLogger.startEvent("ui_confirmation");
  } catch (error) {
    console.error("记录确认 Event 失败：", error);
    return undefined;
  }
}

function safelyRecordConfirmationEvent({
  eventLogger,
  eventNumber,
  toolName,
  arguments: toolArguments,
  changes,
}: {
  eventLogger?: AgentEventLogger;
  eventNumber?: number;
  toolName: string;
  arguments: unknown;
  changes: TodoTaskChange[];
}) {
  if (!eventLogger || eventNumber === undefined) return;
  try {
    eventLogger.recordRound(eventNumber, {
      round: 1,
      toolCalls: [
        {
          toolCallId: `confirmation:${eventNumber}`,
          toolName,
          arguments: toolArguments,
          ok: true,
          changes,
        },
      ],
    });
    eventLogger.finishEvent(eventNumber, "completed");
  } catch (error) {
    console.error("记录确认 Event 失败：", error);
  }
}
