import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface TodoTaskSnapshot {
  id: string;
  title: string;
  done: boolean;
  dueDate?: string;
}

export interface TodoTaskChange {
  taskId: string;
  before: TodoTaskSnapshot | null;
  after: TodoTaskSnapshot | null;
}

export interface ToolCallLog {
  toolCallId: string;
  toolName: string;
  arguments: unknown;
  ok: boolean;
  error?: string;
  changes: TodoTaskChange[];
}

export interface AgentEventRoundLog {
  round: number;
  toolCalls: ToolCallLog[];
}

export type AgentEventStatus = "running" | "completed" | "failed" | "round_limit";

export interface AgentEventLog {
  eventNumber: number;
  source: "agent" | "ui_confirmation";
  startedAt: string;
  finishedAt?: string;
  status: AgentEventStatus;
  rounds: AgentEventRoundLog[];
}

export interface AgentEventLogger {
  startEvent(source?: AgentEventLog["source"]): number;
  recordRound(eventNumber: number, round: AgentEventRoundLog): void;
  finishEvent(eventNumber: number, status: Exclude<AgentEventStatus, "running">): void;
}

export function createJsonAgentEventLogger(filename: string): AgentEventLogger {
  function read(): AgentEventLog[] {
    if (!existsSync(filename)) return [];
    const value: unknown = JSON.parse(readFileSync(filename, "utf8"));
    if (!Array.isArray(value)) throw new Error("Agent Event 日志必须是一个数组。");
    return value.map((event) => {
      if (typeof event === "object" && event !== null && !("source" in event)) {
        return { ...event, source: "agent" } as AgentEventLog;
      }
      return event as AgentEventLog;
    });
  }

  function save(logs: AgentEventLog[]) {
    mkdirSync(dirname(filename), { recursive: true });
    const temporary = filename + ".tmp";
    writeFileSync(temporary, JSON.stringify(logs, null, 2) + "\n");
    renameSync(temporary, filename);
  }

  return {
    startEvent(source = "agent") {
      const logs = read();
      const eventNumber =
        logs.reduce((maximum, event) => Math.max(maximum, event.eventNumber), 0) + 1;
      logs.push({
        eventNumber,
        source,
        startedAt: new Date().toISOString(),
        status: "running",
        rounds: [],
      });
      save(logs);
      return eventNumber;
    },

    recordRound(eventNumber, round) {
      const logs = read();
      const event = logs.find((item) => item.eventNumber === eventNumber);
      if (!event) throw new Error(`找不到 Agent Event ${eventNumber} 的日志。`);
      event.rounds.push(round);
      save(logs);
    },

    finishEvent(eventNumber, status) {
      const logs = read();
      const event = logs.find((item) => item.eventNumber === eventNumber);
      if (!event) throw new Error(`找不到 Agent Event ${eventNumber} 的日志。`);
      event.status = status;
      event.finishedAt = new Date().toISOString();
      save(logs);
    },
  };
}
