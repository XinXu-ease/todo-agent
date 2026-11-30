import { join } from "node:path";
import { createAgent } from "./agent.ts";
import { createJsonAgentEventLogger } from "./agent-event-logger.ts";
import { createApp } from "./app.ts";
import { getModelClient, model } from "./model.ts";
import {
  createInMemoryTaskConfirmationStore,
  resolveTaskConfirmation,
} from "./task-confirmations.ts";
import { createJsonTaskStore } from "./task-store.ts";
import { createDeepSeekTranscriber } from "./transcription.ts";

interface RuntimeOptions {
  dataDirectory?: string;
}

export function createTodoRuntime({ dataDirectory = "data" }: RuntimeOptions = {}) {
  const tasks = createJsonTaskStore(join(dataDirectory, "tasks.json"));
  const eventLogger = createJsonAgentEventLogger(join(dataDirectory, "agent-event-log.json"));
  const confirmations = createInMemoryTaskConfirmationStore();
  const client = getModelClient();
  const transcriber = createDeepSeekTranscriber();
  const reply = createAgent({
    complete: (request) => client.chat.completions.create(request),
    model,
    tasks,
    eventLogger,
    confirmations,
  });
  const app = createApp({
    reply,
    tasks,
    transcriber,
    resolveConfirmation: (id, action) =>
      resolveTaskConfirmation({ id, action, confirmations, tasks, eventLogger }),
  });

  return { app, tasks };
}
